const { CompositeDisposable, Disposable } = require("lumine");

// Each picker owns one preview outside its virtualized, highlighted rows.
module.exports = function createTitlePreview(document) {
  const element = document.createElement("div");
  element.className = "bib-title-preview";
  element.hidden = true;
  let host, current;

  function clear() {
    if (!current) return;
    const previous = current;
    current = null;
    clearTimeout(previous.timer);
    element.hidden = true;
    element.replaceChildren();
    previous.controller.abort();
  }

  function select(item) {
    if (current?.item === item) return;
    clear();
    if (!item?.mathTitle || !host?.isVisible()) return;
    const request = { item, controller: new AbortController() };
    current = request;
    // Let keyboard navigation settle before starting a compilation.
    request.timer = setTimeout(() => render(request), 100);
  }

  function owns(request) {
    return (
      current === request && host.isVisible() && host.getModel().getSelectedItem() === request.item
    );
  }

  async function render(request) {
    if (!owns(request)) return;
    try {
      const runs = await lumine.tools.math.renderLatexRuns(request.item.mathTitle, {
        signal: request.controller.signal,
      });
      if (!owns(request) || !runs.some((run) => run.kind === "math")) return;
      // Avoid mounting unusually large expansions in a small picker.
      if (runs.reduce((sum, run) => sum + (run.svg?.length ?? 0), 0) > 128 * 1024) return;
      const { decodeTeX } = require("@lumine-code/bibtex-parse");
      const fragment = document.createDocumentFragment();
      for (const run of runs) {
        if (run.kind === "text") {
          // FindTeX has already unescaped dollar signs in literal text.
          fragment.append(decodeTeX(run.text.replaceAll("$", "\\$")));
        } else {
          if (!run.svg || run.svg.includes("data-mjx-error")) return;
          fragment.append(lumine.tools.math.createElement(run, { document }));
        }
      }
      if (!owns(request)) return;
      element.replaceChildren(fragment);
      element.hidden = false;
    } catch (error) {
      if (owns(request)) console.warn("Unable to preview a bibliography title", error);
    }
  }

  function observe(owner) {
    host = owner;
    const list = host.getModel();
    return new CompositeDisposable(
      host.onDidChangeVisible(({ visible }) => select(visible ? list.getSelectedItem() : null)),
      list.onDidChangeSelection(({ item }) => select(item)),
      new Disposable(() => {
        host = null;
        clear();
      }),
    );
  }

  return { element, clear, select, observe };
};
