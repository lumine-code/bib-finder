const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
describe("bib-finder item actions", () => {
  let main;

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.views.getView(lumine.workspace));
    // Activation also loads the package keymap that the actions list reads.
    main = (await lumine.packages.activatePackage("bib-finder")).mainModule;
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("bib-finder");
  });

  it("keeps cache rebuilding local to the citation list", async (t) => {
    const workspace = lumine.views.getView(lumine.workspace);
    const workspaceCommands = lumine.commands.findCommands({ target: workspace });
    assert.ok(!workspaceCommands.map(({ name }) => name).includes("bib-finder:cache"));
    assert.ok(!workspaceCommands.map(({ name }) => name).includes("bib-finder:rebuild-cache"));

    const refresh = t.mock.method(main, "refresh", () => {});
    const list = main.selectList.getElement();
    let finishedSubscription;
    const finished = new Promise((resolve) => {
      finishedSubscription = main.selectList.onDidFinishAction(resolve);
    });
    lumine.commands.dispatch(list, "bib-finder:rebuild-cache");
    await finished;
    finishedSubscription.dispose();

    assert.deepEqual(
      refresh.mock.calls.map((call) => call.arguments),
      [[main.nextId, lumine.workspace.getMainWindow()]],
    );
  });

  it("derives its actions from the command registrations and the keymap", async () => {
    main.selectListHost.getPanel();
    const item = {
      id: "plain\u0000source.bib\u00000",
      key: "plain",
      description: "Plain entry",
      type: "book",
      text: "plain Plain entry @book",
      fPath: "source.bib",
    };
    await main.selectList.setItems([item]);
    const actions = main.selectList.getAvailableActions();
    const byCommand = new Map(actions.map((action) => [action.command, action]));

    const insertCite = byCommand.get("bib-finder:insert-cite");
    assert.equal(insertCite.name, "Insert Cite");
    assert.equal(insertCite.description, "Insert the key wrapped in a LaTeX \\cite{…} command.");
    assert.deepEqual(insertCite.keystrokes, ["alt-enter"]);

    assert.deepEqual(byCommand.get("bib-finder:insert-cite-square").keystrokes, [
      process.platform === "darwin" ? "cmd-enter" : "ctrl-enter",
    ]);
    assert.deepEqual(byCommand.get("bib-finder:rebuild-cache").keystrokes, ["f5"]);
    assert.equal(byCommand.get("bib-finder:insert-key").primary, true);

    // Every action explains itself with more than a restated title.
    for (const action of actions) {
      assert.ok(action.description);
    }

    // Chrome and global commands stay out.
    assert.equal(byCommand.has("core:confirm"), false);
    assert.equal(byCommand.has("select-list:actions"), false);
    assert.equal(byCommand.has("bib-finder:cite"), false);
    assert.equal(byCommand.has("bib-finder:clear-recent"), false);
  });

  it("wraps summaries while keeping source paths on one line", async () => {
    main.showSource = true;
    const item = {
      id: "plain\u0000source.bib\u00000",
      key: "plain",
      description: "Plain entry",
      type: "book",
      text: "plain Plain entry @book variant=american",
      fPath: "a/very/long/path/to/source.bib",
    };

    await main.selectListHost.show();
    await main.selectList.setItems([item]);

    const row = main.selectList.getElement().querySelector("li");
    assert.equal(row.classList.contains("two-lines"), true);
    assert.equal(row.querySelector(".entry-summary").textContent, "Plain entry");
    assert.equal(row.querySelector(".source-line").textContent, item.fPath);
    const summaryStyle = getComputedStyle(row.querySelector(".entry-summary"));
    assert.equal(summaryStyle.whiteSpace, "normal");
    assert.equal(summaryStyle.overflowWrap, "anywhere");
    assert.equal(getComputedStyle(row.querySelector(".source-line")).whiteSpace, "nowrap");

    await main.selectList.setQuery("variant=american");
    assert.deepEqual(main.selectList.getFilteredItems(), [item]);
    assert.ok(
      !main.selectList.getElement().querySelector("li").textContent.includes("variant=american"),
    );
    assert.equal(main.selectList.getElement().querySelector(".character-match"), null);
  });

  it("renders entry diagnostics in a right-hand badge", async (t) => {
    const addTooltip = t.mock.method(lumine.tooltips, "add");
    const diagnostic = {
      severity: "warning",
      code: "missing-parent",
      message: "Entry child references missing crossref entry parent",
      location: { start: { line: 4, column: 3 } },
    };
    const item = {
      id: "child\u0000source.bib\u00000",
      key: "child",
      description: "Child entry",
      type: "book",
      text: "child Child entry @book",
      fPath: "source.bib",
      diagnostics: [diagnostic],
    };

    await main.selectListHost.show();
    await main.selectList.setItems([item]);

    const row = main.selectList.getElement().querySelector("li");
    const badge = row.querySelector(".trailing-block .parse-issues-badge");
    assert.equal(row.classList.contains("has-parsing-issues"), true);
    assert.equal(badge.textContent, "1 issue");
    assert.equal(badge.classList.contains("badge-warning"), true);
    assert.equal(badge.classList.contains("badge-flexible"), false);
    assert.equal(badge.title, "");
    const [, tooltipOptions] = addTooltip.mock.calls
      .map((call) => call.arguments)
      .find(([element]) => element === badge);
    assert.ok(tooltipOptions.title.includes("source.bib"));
    assert.ok(
      tooltipOptions.title.includes("Entry child references missing crossref entry parent"),
    );
    assert.equal(badge.getAttribute("aria-label"), tooltipOptions.title);
  });

  it("keeps list actions available without a match and hides clear when history is empty", async () => {
    await main.selectList.selectNone();

    let actions = main.selectList.getAvailableActions();
    assert.deepEqual(
      actions.map((action) => action.command),
      ["bib-finder:rebuild-cache", "select-list:toggle-keep-open"],
    );
    assert.equal(actions[0].context, "dialog");
    assert.equal(actions[0].enabled, true);

    await main.selectList.setRecentItemIds(["recent"]);
    actions = main.selectList.getAvailableActions();
    const clear = actions.find((action) => action.command === "select-list:clear-recents");
    assert.equal(clear.context, "dialog");
    assert.deepEqual(
      actions.map((action) => action.command),
      ["bib-finder:rebuild-cache", "select-list:toggle-keep-open", "select-list:clear-recents"],
    );
  });

  it("shows the actions as a flow step and runs one against the citation list", async (t) => {
    await main.selectListHost.show();

    await main.selectListHost.showActions();

    assert.deepEqual(lumine.workspace.getModalTrail(), ["Bibliography", "Actions"]);

    const spy = t.mock.method(main, "refresh", () => {});
    lumine.workspace.popModal();
    await main.selectList.runAction("bib-finder:rebuild-cache");

    assert.ok(
      spy.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, [main.nextId, lumine.workspace.getMainWindow()]),
      ),
    );
    assert.ok(main.selectListHost.isVisible());
  });
});
