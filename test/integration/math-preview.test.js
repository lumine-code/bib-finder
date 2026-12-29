const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

describe("selected bibliography title preview", () => {
  let main, list, editor, source;

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    editor = await lumine.workspace.open();
    source = path.join(globalThis.createTempDirectory("bib-title-"), "titles.bib");
    lumine.config.set("bib-finder.path-1", source);
    lumine.config.set("bib-finder.recentCount", 0);
    main = (await lumine.packages.activatePackage("bib-finder")).mainModule;
    list = main.selectList;
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("bib-finder");
    await lumine.workspace.discardEditorWindows();
    editor.destroy();
  });

  async function show(entries) {
    fs.writeFileSync(source, entries.join("\n"));
    await lumine.commands.dispatch(editor.getElement(), "bib-finder:cite-from-source-1");
    return list.getElement().querySelector(".bib-title-preview");
  }

  it("typesets only the selected title indexed in a worker and keeps search offsets intact", async (t) => {
    const render = t.mock.method(lumine.tools.math, "renderLatexRuns");
    const raw = 'M\\"{u}ller <b>field</b> $\\frac{\\alpha}{1+x^2}$';
    const preview = await show([
      "@book{plain,title={Ordinary writing}}",
      "@book{field,title={" + raw + "}}",
      '@book{other,title="A particle $y$"}',
      "% " + "x".repeat(65536),
    ]);
    const [plain, field, other] = list.getItems();
    assert.equal(list.getSelectedItem(), plain);
    assert.equal(preview.hidden, true);
    assert.equal(render.mock.callCount(), 0);
    assert.equal(field.mathTitle, raw);
    assert.equal(other.mathTitle, "A particle $y$");
    assert.equal(field.description, "Müller <b>field</b> α/1+x^2");
    assert.equal(field.text, "field " + field.description + " @book");
    await list.setQuery("Muller");
    await globalThis.conditionPromise(
      () => preview.querySelector(".lumine-math svg path"),
      "typeset the selected bibliography title",
      30000,
    );
    assert.equal(preview.hidden, false);
    assert.equal(preview.closest("li"), null);
    assert.equal(preview.querySelector("b, [data-mjx-error]"), null);
    assert.ok(preview.textContent.includes("Müller <b>field</b>"));
    assert.equal(preview.querySelector(".lumine-math").dataset.tex, "\\frac{\\alpha}{1+x^2}");
    const summary = list.getElement().querySelector("li .entry-summary");
    assert.equal(summary.textContent, field.description);
    assert.equal(summary.querySelector(".character-match").textContent, "Müller");
    assert.equal(render.mock.callCount(), 1);
    await list.runAction("bib-finder:insert-key");
    assert.equal(editor.getText(), "field");
  });

  it("keeps ordinary, escaped, oversized and indirect titles on the plain path", async () => {
    await show([
      "@book{plain,title={Ordinary writing}}",
      "@book{cost,title={Cost \\$3 or \\$5}}",
      "@book{long,title={" + "x".repeat(4096) + " $z$}}",
      '@string{terms="Basic $x$"}',
      "@book{macro,title=terms}",
      "@xdata{parent,title={Inherited $y$}}",
      "@book{child,xdata={parent}}",
    ]);
    assert.equal(list.getItems().length, 5);
    for (const item of list.getItems()) assert.equal(item.mathTitle, undefined, item.key);
  });

  it("keeps previews local to the picker window", async () => {
    const preview = await show(["@book{a,title={First $x$}}", "@book{b,title={Plain}}"]);
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    const second = lumine.workspace.buildTextEditor();
    extra.getEditorContainer().getActivePane().activateItem(second, { activatePane: true });
    await lumine.commands.dispatch(second.getElement(), "bib-finder:cite-from-source-1");
    const remote = main.windowLists.get(extra).model;
    const other = remote.getElement().querySelector(".bib-title-preview");
    await globalThis.conditionPromise(
      () => preview.querySelector("svg") && other.querySelector("svg"),
      "typeset both citation previews",
      30000,
    );
    assert.equal(other.querySelector("svg").ownerDocument, extra.getDocument());
    await remote.selectItem(remote.getItems()[1]);
    assert.equal(other.hidden, true);
    assert.ok(preview.querySelector("svg"));
  });

  it("retires stale previews on source replacement, selection changes and close", async (t) => {
    const calls = [];
    t.mock.method(lumine.tools.math, "renderLatexRuns", (text, { signal }) => {
      const request = Promise.withResolvers();
      calls.push({ text, signal, resolve: request.resolve });
      return request.promise;
    });
    const preview = await show(["@book{a,title={First $x$}}", "@book{b,title={Plain}}"]);
    await globalThis.conditionPromise(() => calls.length === 1, "start the first title");
    assert.equal(preview.hidden, true);
    const [first, plain] = list.getItems();
    const next = { ...first, mathTitle: "Revised $y$" };
    await list.setItems([next, plain]);
    await globalThis.conditionPromise(() => calls.length === 2, "refresh a title with the same ID");
    assert.equal(calls[0].signal.aborted, true);
    assert.equal(calls[1].text, next.mathTitle);
    const formula = await lumine.tools.math.render("y");
    calls[1].resolve([{ kind: "text", text: "Revised " }, formula]);
    await globalThis.waitForFrames(() => preview.querySelector("svg"));
    calls[0].resolve([{ kind: "text", text: "Stale " }, formula]);
    await globalThis.flushMicrotasks(5);
    assert.ok(preview.textContent.includes("Revised"));
    await list.selectItem(plain);
    assert.equal(preview.hidden, true);
    assert.equal(preview.querySelector("svg"), null);
    await list.selectItem(next);
    await globalThis.conditionPromise(() => calls.length === 3, "start a new title request");
    await main.selectListHost.hide();
    assert.equal(calls[2].signal.aborted, true);
    calls[2].resolve([formula]);
    await globalThis.flushMicrotasks(5);
    assert.equal(preview.querySelector("svg"), null);
  });
});
