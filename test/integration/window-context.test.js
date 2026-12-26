const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("bibliography pickers in editor windows", () => {
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("bib-finder");
  });
  afterEach(async () => {
    await lumine.packages.deactivatePackage("bib-finder");
    await lumine.workspace.discardEditorWindows();
  });
  it("keeps a slow window from overwriting the cache of a newer source", async (t) => {
    const main = lumine.packages.getActivePackage("bib-finder").mainModule;
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    const slow = Promise.withResolvers();
    const result = (key) => ({ items: [{ key }], errors: [], fileDiagnosticReports: [] });
    const build = t.mock.method(main, "buildEntries", async ({ sourceId }) =>
      sourceId === 1 ? slow.promise : result("second"),
    );
    const pending = main.loadEntries(1);
    const newer = await main.loadEntries(2, { window: extra });
    slow.resolve(result("first"));
    assert.equal((await pending).items[0].key, "first");
    const cached = await main.loadEntries(2, { window: extra });
    assert.equal(cached.items, newer.items);
    assert.equal(cached.items[0].key, "second");
    assert.equal(build.mock.callCount(), 2);
  });

  it("keeps source requests and citation targets independent between native windows", async (t) => {
    const workspace = lumine.workspace;
    const first = await workspace.open();
    const extra = await workspace.openEditorWindow({ show: false });
    const second = workspace.buildTextEditor();
    extra.getEditorContainer().getActivePane().activateItem(second, { activatePane: true });
    const main = lumine.packages.getActivePackage("bib-finder").mainModule;
    const item = {
      id: "citation",
      key: "citation",
      text: "citation",
      description: "",
      type: "article",
      diagnostics: [],
    };
    const entryResult = {
      items: [item],
      errors: [],
      fileDiagnosticReports: [],
    };
    t.mock.method(main, "buildEntries", async () => entryResult);
    await lumine.commands.dispatch(first.getElement(), "bib-finder:cite");
    await lumine.commands.dispatch(second.getElement(), "bib-finder:cite");
    const local = main.windowLists.get(workspace.getMainWindow());
    const remote = main.windowLists.get(extra);
    assert.equal(local.host.isVisible(), true);
    assert.equal(remote.model.getElement().ownerDocument, extra.getDocument());
    await remote.model.selectItem(item);
    await remote.model.runAction("bib-finder:insert-key");
    assert.equal(second.getText(), "citation");
    assert.equal(first.getText(), "");
    assert.deepEqual(local.model.getRecentItemIds(), remote.model.getRecentItemIds());
    await workspace.attachWindow(extra);
    assert.equal(main.windowLists.has(extra), false);
  });
});
