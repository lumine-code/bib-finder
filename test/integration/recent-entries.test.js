const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const SOURCE = `@book{fhck07,
  author = "Hartmann, Friedel and Katz, Casimir",
  title = "Structural Analysis with Finite Elements",
  year = "2007",
}

@book{stng51,
  author = "S. Timoshenko and J. N. Goodier",
  title = "Theory of elasticity",
  year = "1951",
}
`;

describe("bib-finder recent entries", () => {
  let main, tempDir, workspaceElement;

  beforeEach(async () => {
    tempDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bib-finder-recent-")));
    fs.writeFileSync(path.join(tempDir, "a.bib"), SOURCE);
    lumine.project.setPaths([tempDir]);
    lumine.config.set("bib-finder.recentCount", 10);

    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);

    // The package activates on its commands, so dispatch one to trigger it —
    // `clear-recent` because it is the only one that starts no caching of its
    // own to race the seeding below.
    const activation = lumine.packages.activatePackage("bib-finder");
    lumine.commands.dispatch(workspaceElement, "bib-finder:clear-recent");
    main = (await activation).mainModule;
    await main.selectList.clearRecentItems();

    // The entries come from the user's own sources, so the specs seed the
    // cache directly. `nextId` matches what was cached, so the snapshot source finds
    // the list current and leaves these rows alone.
    await main.cache("local");
    main.nextId = "local";
    await main.selectList.setItems(main.items);
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("bib-finder");
    lumine.project.setPaths([]);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {
      // Windows can refuse to delete freshly watched directories.
    }
  });

  function entry(key) {
    return main.items.find((item) => item.key === key);
  }

  async function showList() {
    await main.selectListHost.show();
    return main.selectList;
  }

  it("keeps the query and selected row without loading again when recent history changes", async (testContext) => {
    const list = await showList();
    list.setQuery("t");
    await lumine.views.getNextUpdatePromise();
    const item = entry("stng51");
    await list.selectItem(item);
    const reload = testContext.mock.method(list, "reload");
    const load = testContext.mock.method(main, "loadEntries");
    const loading = testContext.mock.method(list, "setLoadingState");

    await main.workspaceState.update("recentlyUsed", [entry("fhck07").id]);
    await list.recordRecentItem(item);
    await lumine.views.getNextUpdatePromise();

    assert.equal(list.getQuery(), "t");
    assert.equal(list.getSelectedItem(), item);
    assert.equal(reload.mock.callCount(), 0);
    assert.equal(load.mock.callCount(), 0);
    assert.equal(loading.mock.callCount(), 0);
  });

  it("keeps the entries it inserted at the top, ruled off from the rest", async () => {
    await main.selectList.recordRecentItem(entry("stng51"));

    const selectList = await showList();

    assert.equal(selectList.getFilteredItems()[0].key, "stng51");
    const separator = selectList.getElement().querySelector(".select-list-separator");
    assert.ok(separator.previousElementSibling.textContent.includes("stng51"));
    assert.ok(!separator.nextElementSibling.textContent.includes("stng51"));
  });

  it("records the entry for every action over it, not only the bare insert", async () => {
    const editor = await lumine.workspace.open();
    main.targetEditor = editor;
    const selectList = await showList();
    await selectList.selectItem(entry("stng51"));

    await selectList.runAction("bib-finder:insert-cite-square");

    assert.equal(editor.getText(), "\\cite[]{stng51}");
    assert.deepEqual(selectList.getRecentItemIds(), [entry("stng51").id]);
    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), [entry("stng51").id]);
  });

  it("records nothing when there is no editor to insert into", async () => {
    main.targetEditor = null;
    const selectList = await showList();
    await selectList.selectItem(entry("stng51"));

    const result = await selectList.runAction("bib-finder:insert-key");

    assert.equal(result.status, "disabled");
    assert.deepEqual(selectList.getRecentItemIds(), []);
  });

  it("stands the section down under a query", async () => {
    await main.selectList.recordRecentItem(entry("stng51"));
    const selectList = await showList();

    await selectList.setQuery("Hartmann");

    assert.equal(selectList.getElement().querySelector(".select-list-separator"), null);
  });

  it("drops one entry from the section without closing the list", async () => {
    await main.selectList.recordRecentItem(entry("fhck07"));
    await main.selectList.recordRecentItem(entry("stng51"));
    const selectList = await showList();
    await selectList.selectItem(entry("stng51"));

    await selectList.runAction("select-list:remove-recent");

    assert.deepEqual(selectList.getRecentItemIds(), [entry("fhck07").id]);
    assert.equal(main.selectListHost.isVisible(), true);
    assert.equal(selectList.getSelectedItem().key, "stng51");
  });

  it("offers the action only while a recent entry is selected", async () => {
    await main.selectList.recordRecentItem(entry("stng51"));
    const selectList = await showList();

    await selectList.selectItem(entry("stng51"));
    let actions = selectList.getAvailableActions().map((action) => action.command);
    assert.ok(actions.includes("select-list:remove-recent"));

    await selectList.selectItem(entry("fhck07"));
    actions = selectList.getAvailableActions().map((action) => action.command);
    assert.ok(!actions.includes("select-list:remove-recent"));
    // The rest of the package's actions are unaffected by the filter.
    assert.ok(actions.includes("bib-finder:insert-cite"));
  });

  it("caps the list at the configured count", async () => {
    lumine.config.set("bib-finder.recentCount", 1);
    await main.selectList.recordRecentItem(entry("fhck07"));
    await main.selectList.recordRecentItem(entry("stng51"));

    assert.deepEqual(main.selectList.getRecentItemIds(), [entry("stng51").id]);
  });

  it("forgets everything on clear-recent", async () => {
    await main.selectList.recordRecentItem(entry("stng51"));
    const selectList = await showList();

    await lumine.commands.dispatch(workspaceElement, "bib-finder:clear-recent");

    assert.deepEqual(selectList.getRecentItemIds(), []);
    assert.equal(selectList.getElement().querySelector(".select-list-separator"), null);
  });

  it("loads persisted project recents after package reactivation", async () => {
    await main.selectList.recordRecentItem(entry("stng51"));
    const saved = main.workspaceState.get("recentlyUsed", []);
    await lumine.packages.deactivatePackage("bib-finder");
    main = (await lumine.packages.activatePackage("bib-finder")).mainModule;

    assert.deepEqual(main.selectList.getRecentItemIds(), saved);
  });
  it("projects stored history changes into the existing list and persists the next use", async () => {
    const list = main.selectList;
    const restored = entry("stng51").id;
    await main.workspaceState.update("recentlyUsed", [restored]);
    assert.equal(main.selectList, list);
    assert.deepEqual(list.getRecentItemIds(), [restored]);
    await list.recordRecentItem(entry("fhck07"));
    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), [
      list.getItemId(entry("fhck07")),
      restored,
    ]);
  });
  it("keeps concurrent records from two window lists and honours removal and clear", async () => {
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    try {
      const local = main.selectList;
      const remote = main._ensureSelectList(extra);
      const first = entry("fhck07");
      const second = entry("stng51");
      const ids = [local.getItemId(second), local.getItemId(first)];
      await Promise.all([local.recordRecentItem(first), remote.recordRecentItem(second)]);
      assert.deepEqual(main.workspaceState.get("recentlyUsed"), ids);
      assert.deepEqual(local.getRecentItemIds(), ids);
      assert.deepEqual(remote.getRecentItemIds(), ids);
      await local.removeRecentItem(ids[1]);
      assert.deepEqual(main.workspaceState.get("recentlyUsed"), [ids[0]]);
      await remote.clearRecentItems();
      assert.deepEqual(main.workspaceState.get("recentlyUsed"), []);
    } finally {
      await lumine.workspace.closeEditorWindow(extra);
    }
  });
});
