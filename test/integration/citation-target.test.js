const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("bib-finder citation command target", () => {
  let main, workspaceElement, documentEditor, embeddedEditors;
  const item = {
    id: "reference\u0000source.bib\u00000",
    key: "reference",
    description: "A reference",
    type: "book",
    text: "reference A reference @book",
    fPath: "source.bib",
  };

  beforeEach(async (t) => {
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);
    embeddedEditors = [];
    documentEditor = await lumine.workspace.open();
    documentEditor.setText("Document: ");
    documentEditor.setCursorBufferPosition(documentEditor.getEofBufferPosition());
    documentEditor.getBuffer().clearUndoStack();
    lumine.config.set("bib-finder.bibLocal", false);
    lumine.config.set("bib-finder.paths", []);
    main = (await lumine.packages.activatePackage("bib-finder")).mainModule;
    t.mock.method(main, "toggle");
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("bib-finder");
    for (const editor of embeddedEditors) editor.destroy();
    documentEditor.destroy();
  });

  function embeddedEditor(mini = false) {
    const editor = lumine.workspace.buildTextEditor({ mini });
    embeddedEditors.push(editor);
    const element = lumine.views.getView(editor);
    workspaceElement.appendChild(element);
    element.focus();
    return { editor, element };
  }

  async function cite(target, command = "bib-finder:cite") {
    lumine.commands.dispatch(target, command);
    await main.toggle.mock.calls.at(-1).result;
    await main.selectList.setItems([item]);
    await main.selectList.runAction("bib-finder:insert-cite");
  }

  it("does not insert into the document from an unrelated mini editor", async () => {
    const { editor: mini, element } = embeddedEditor(true);
    mini.setText("Prompt");
    assert.equal(lumine.workspace.getFocusedTextEditor(), mini);

    assert.equal(lumine.commands.canDispatch(element, "bib-finder:cite"), false);
    await lumine.commands.dispatch(element, "bib-finder:cite");

    assert.equal(main.toggle.mock.callCount(), 0);
    assert.equal(documentEditor.getText(), "Document: ");
    assert.equal(mini.getText(), "Prompt");
  });

  it("does not open a citation list while an unrelated workspace panel has focus", async () => {
    const button = document.createElement("button");
    workspaceElement.appendChild(button);
    button.focus();
    assert.equal(lumine.workspace.getFocusedTextEditor(), null);

    assert.equal(lumine.commands.canDispatch(button, "bib-finder:cite-from-local"), false);
    await lumine.commands.dispatch(button, "bib-finder:cite-from-local");

    assert.equal(main.toggle.mock.callCount(), 0);
    assert.equal(documentEditor.getText(), "Document: ");
    button.remove();
  });

  it("keeps a non-mini command origin ahead of the active pane editor", async () => {
    const { editor: origin, element } = embeddedEditor();
    origin.setText("Origin: ");
    origin.setCursorBufferPosition(origin.getEofBufferPosition());
    lumine.views.getView(documentEditor).focus();
    assert.equal(lumine.workspace.getActiveTextEditor(), documentEditor);

    await cite(element, "bib-finder:cite-from-source-1");

    assert.equal(origin.getText(), "Origin: \\cite{reference}");
    assert.equal(documentEditor.getText(), "Document: ");
  });

  it("can close its own list without replacing the captured citation target", async () => {
    await lumine.commands.dispatch(documentEditor.getElement(), "bib-finder:cite");
    const query = main.selectList.getQueryEditor().getElement();
    assert.equal(main.selectListHost.isVisible(), true);
    assert.equal(lumine.commands.canDispatch(query, "bib-finder:cite"), true);
    await lumine.commands.dispatch(query, "bib-finder:cite");
    assert.equal(main.selectListHost.isVisible(), false);
    assert.equal(main.targetEditor, documentEditor);
  });
});
