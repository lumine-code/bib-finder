const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const fsp = require("fs/promises");

const BOOK_A = `@book{fhck07,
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

const BOOK_B = `@article{fhck07,
  author = "Someone Else",
  title = "A duplicate key on purpose",
  year = "2020",
}
`;

const BOOK_GIT = `@book{gitc01,
  author = "Should never show up",
  title = "Lives inside .git",
  year = "1999",
}
`;

const MULTILINE_ENTRY = `@incollection{westfahl:space,
  author = {Westfahl, Gary},
  title = {The True Frontier},
  subtitle = {Confronting and Avoiding the Realities of Space in {American}
              Science Fiction Films},
  pages = {55--65},
  crossref = {westfahl:frontier},
  langidopts = {variant=american},
  annotation = {A cross-referenced article from a \\texttt{collection}. This is
                deliberately long metadata that should remain searchable},
}
`;

const UNICODE_ENTRY = String.raw`@article{muller2026,
  author = {M\"{u}ller, Anna},
  title = {Repeated \alpha{} and \alpha},
  year = 2026,
}
`;

const PARTIALLY_BROKEN_LIBRARY = `@article{before,
  title = {Before},
}

@article{broken,
  title {Missing equals},
}

@book{after,
  title = {After},
}
`;

const INHERITED_ENTRY = `@xdata{shared,
  author = {Inherited Author},
  publisher = {Inherited Press},
}

@incollection{child,
  title = {A Chapter},
  xdata = {shared},
}
`;

describe("bib-finder", () => {
  let mainModule, tempDir;

  beforeEach(async () => {
    tempDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bib-finder-")));
    fs.writeFileSync(path.join(tempDir, "a.bib"), BOOK_A);
    fs.mkdirSync(path.join(tempDir, "sub"));
    fs.writeFileSync(path.join(tempDir, "sub", "b.bib"), BOOK_B);
    fs.mkdirSync(path.join(tempDir, ".git"));
    fs.writeFileSync(path.join(tempDir, ".git", "c.bib"), BOOK_GIT);
    fs.mkdirSync(path.join(tempDir, "ignored"));
    fs.writeFileSync(path.join(tempDir, "ignored", "c.bib"), BOOK_GIT);
    fs.writeFileSync(path.join(tempDir, ".gitignore"), "ignored/\n");
    fs.writeFileSync(path.join(tempDir, "notes.txt"), "not a bibliography");
    lumine.project.setPaths([tempDir]);
    lumine.config.set("core.excludeVcsIgnoredPaths", true);

    // The package defers activation until one of its commands is dispatched.
    const workspaceElement = lumine.views.getView(lumine.workspace);
    const activation = lumine.packages.activatePackage("bib-finder");
    lumine.commands.dispatch(workspaceElement, "bib-finder:open-source-1");
    mainModule = (await activation).mainModule;
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("bib-finder");
    lumine.project.setPaths([]);
    try {
      // Retries because Windows keeps a directory non-empty until the last handle on a
      // child closes, and `force` swallows only ENOENT.
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {
      // Windows can refuse to delete freshly watched directories.
    }
  });

  describe("crawlBibFiles", () => {
    it("appends large batches of paths in crawl order", async (t) => {
      const batch = new Array(150_000).fill("middle.bib");
      batch[0] = "first.bib";
      t.mock.method(lumine.project, "crawl", async ({ didFindPaths }) => {
        didFindPaths(batch);
        didFindPaths(["last.bib"]);
      });
      const paths = await mainModule.crawlBibFiles();
      assert.equal(paths.length, batch.length + 1);
      assert.equal(paths[0], "first.bib");
      assert.equal(paths.at(-2), "middle.bib");
      assert.equal(paths.at(-1), "last.bib");
    });

    it("finds .bib files recursively with ripgrep, excluding .git", async () => {
      const files = await mainModule.crawlBibFiles(tempDir);
      const normalized = files.map((fPath) => path.normalize(fPath)).sort();
      assert.deepEqual(normalized, [
        path.join(tempDir, "a.bib"),
        path.join(tempDir, "sub", "b.bib"),
      ]);
    });

    it("adds package ignored names to the editor's crawl policy", async () => {
      lumine.config.set("bib-finder.ignoredNames", ["sub"]);
      const files = await mainModule.crawlBibFiles();
      assert.deepEqual(
        files.map((filePath) => path.normalize(filePath)),
        [path.join(tempDir, "a.bib")],
      );
    });

    it("follows the editor's VCS discovery policy", async () => {
      lumine.config.set("core.excludeVcsIgnoredPaths", false);
      const files = await mainModule.crawlBibFiles();
      assert.ok(
        files
          .map((filePath) => path.normalize(filePath))
          .includes(path.join(tempDir, "ignored", "c.bib")),
      );
    });
  });

  describe("cache", () => {
    it("indexes complete documents in a worker and publishes one ordered snapshot", async (t) => {
      const source = path.join(tempDir, "large.bib");
      const other = path.join(tempDir, "sub", "b.bib");
      const missing = path.join(tempDir, "missing.bib");
      const rows = Array.from(
        { length: 2100 },
        (_, i) => `@book{key${i}, title={Some title ${i}}}`,
      );
      fs.writeFileSync(
        source,
        [
          '@string{prefix = "Citation "}',
          '@book{fhck07, title=prefix # "title", xdata={shared}}',
          ...rows,
          "@xdata{shared, author={Inherited}, publisher={Press}, note={100%}}",
          "@book{issue, title={Issue}, crossref={absent}}",
          "@book{title={Missing key}}",
        ].join("\n"),
      );
      mainModule.bibLocal = false;
      mainModule.bibPathArray = [source, missing, other, other];
      mainModule.allowDuplicate = true;
      const warn = t.mock.method(lumine.notifications, "addWarning", () => {});
      const error = t.mock.method(lumine.notifications, "addError", () => {});
      const publish = t.mock.method(mainModule.selectList, "setItems");
      await mainModule.update();

      assert.equal(publish.mock.callCount(), 1);
      const items = mainModule.selectList.getItems();
      assert.equal(items.length, rows.length + 4);
      assert.equal(items[0].description, "Inherited • Citation title");
      assert.match(items[0].text, /Press/);
      assert.equal(items[1024].key, "key1023");
      assert.equal(items.at(-4).key, "key2099");
      assert.equal(items.at(-3).diagnostics[0].code, "missing-parent");
      assert.equal(items.at(-2).id, ["fhck07", other, 0].join("\0"));
      assert.equal(items.at(-1).id, ["fhck07", other, 1].join("\0"));
      assert.equal(error.mock.callCount(), 1);
      assert.ok(error.mock.calls[0].arguments[1].detail.includes(missing));
      assert.equal(warn.mock.callCount(), 1);
      assert.match(warn.mock.calls[0].arguments[1].detail, /1 file-level issue/);

      await mainModule.selectList.setItems([]);
      const prepare = t.mock.method(mainModule.selectList, "prepareItems");
      await mainModule.update();
      assert.equal(prepare.mock.calls[0].arguments[0], mainModule.items);
      assert.equal(mainModule.selectList.getItems().at(-1), items.at(-1));
      assert.equal(error.mock.callCount(), 1);
      assert.equal(warn.mock.callCount(), 1);

      mainModule.allowDuplicate = false;
      await mainModule.cache();
      assert.deepEqual(mainModule.items, items.slice(0, -2));
    });

    it("parses entries from every local .bib file in the project", async () => {
      await mainModule.cache("local");
      const keys = mainModule.items.map((item) => item.key).sort();
      assert.deepEqual(keys, ["fhck07", "fhck07", "stng51"]);
      assert.ok(!keys.includes("gitc01"));

      const entry = mainModule.items.find((item) => item.key === "stng51");
      assert.equal(entry.type, "book");
      assert.ok(entry.description.includes("Theory of elasticity"));
      assert.ok(entry.text.includes("stng51"));
      assert.ok(entry.text.includes("@book"));
      assert.equal(path.normalize(entry.fPath), path.join(tempDir, "a.bib"));
    });

    it("drops duplicate keys when allowDuplicate is disabled", async () => {
      lumine.config.set("bib-finder.allowDuplicate", false);
      await mainModule.cache("local");
      const keys = mainModule.items.map((item) => item.key).sort();
      assert.deepEqual(keys, ["fhck07", "stng51"]);
    });

    it("reads a configured global source only", async () => {
      lumine.config.set("bib-finder.path-1", path.join(tempDir, "sub", "b.bib"));
      await mainModule.cache(1);
      assert.deepEqual(
        mainModule.items.map((item) => item.key),
        ["fhck07"],
      );
      assert.equal(mainModule.items[0].type, "article");
    });

    it("reads every source from the configured paths array", async () => {
      lumine.config.set("bib-finder.bibLocal", false);
      lumine.config.set("bib-finder.paths", [
        path.join(tempDir, "a.bib"),
        path.join(tempDir, "sub", "b.bib"),
      ]);
      await mainModule.cache();
      assert.deepEqual(mainModule.items.map((item) => item.key).sort(), [
        "fhck07",
        "fhck07",
        "stng51",
      ]);
    });

    it("builds a compact summary while retaining non-summary fields for search", async () => {
      fs.writeFileSync(path.join(tempDir, "multiline.bib"), MULTILINE_ENTRY);

      await mainModule.cache("local");

      const entry = mainModule.items.find((item) => item.key === "westfahl:space");
      assert.equal(
        entry.description,
        "Westfahl, Gary • The True Frontier: " +
          "Confronting and Avoiding the Realities of Space in American Science Fiction Films",
      );
      assert.ok(!entry.description.includes("cross-referenced"));
      assert.ok(!entry.description.includes("variant=american"));
      assert.ok(!entry.description.includes("55–65"));
      assert.ok(entry.text.includes("cross-referenced"));
      assert.ok(entry.text.includes("variant=american"));
      assert.doesNotMatch(entry.text, /[\r\n]|\s{2,}/);

      await mainModule.selectList.setItems(mainModule.items);
      await mainModule.selectListHost.show();
      await mainModule.selectList.setQuery("deliberately long metadata");
      assert.deepEqual(
        mainModule.selectList.getFilteredItems().map((item) => item.key),
        ["westfahl:space"],
      );
    });

    it("uses decoded Unicode values from the maintained parser", async () => {
      fs.writeFileSync(path.join(tempDir, "unicode.bib"), UNICODE_ENTRY);

      await mainModule.cache("local");

      const entry = mainModule.items.find((item) => item.key === "muller2026");
      assert.equal(entry.description, "Müller, Anna • Repeated α and α • 2026");
      assert.ok(!entry.text.includes("\\alpha"));
    });

    it("indexes inherited values without exposing xdata records as citations", async () => {
      fs.writeFileSync(path.join(tempDir, "inherited.bib"), INHERITED_ENTRY);

      await mainModule.cache("local");

      assert.equal(
        mainModule.items.some((item) => item.key === "shared"),
        false,
      );
      const entry = mainModule.items.find((item) => item.key === "child");
      assert.equal(entry.description, "Inherited Author • A Chapter");
      assert.ok(entry.text.includes("Inherited Press"));
    });

    it("uses BibLaTeX aliases without flagging arbitrary TeX commands", async (t) => {
      const sourcePath = path.join(tempDir, "aliases.bib");
      fs.writeFileSync(
        sourcePath,
        String.raw`@mvbook{parent,ids={parent-alias},title={Collected \custom{Works}}}
@book{child,crossref={parent-alias},title={Volume One}}`,
      );
      lumine.config.set("bib-finder.path-1", sourcePath);
      const addWarning = t.mock.method(lumine.notifications, "addWarning", () => {});

      await mainModule.cache(1);

      assert.equal(addWarning.mock.callCount(), 0);
      assert.ok(
        mainModule.items
          .find((item) => item.key === "child")
          .text.includes(String.raw`Collected \custom{Works}`),
      );
      assert.equal(
        mainModule.items.every((item) => item.diagnostics.length === 0),
        true,
      );
    });

    it("attaches entry diagnostics to a right-hand badge instead of a notification", async (t) => {
      const sourcePath = path.join(tempDir, "entry-issue.bib");
      fs.writeFileSync(sourcePath, "@book{child, title={Child}, crossref={missing-parent}}");
      lumine.config.set("bib-finder.path-1", sourcePath);
      const addWarning = t.mock.method(lumine.notifications, "addWarning", () => {});

      await mainModule.cache(1);

      assert.equal(addWarning.mock.callCount(), 0);
      assert.equal(mainModule.items.length, 1);
      assert.deepEqual(
        mainModule.items[0].diagnostics.map(({ code }) => code),
        ["missing-parent"],
      );
    });

    it("aggregates file-level diagnostics into one notification", async (t) => {
      fs.writeFileSync(path.join(tempDir, "keyless-a.bib"), "@book{title={Missing key}}");
      fs.writeFileSync(path.join(tempDir, "keyless-b.bib"), "@article{year=2026}");
      const addWarning = t.mock.method(lumine.notifications, "addWarning", () => {});

      await mainModule.cache("local");

      assert.equal(addWarning.mock.callCount(), 1);
      const [message, options] = addWarning.mock.calls.at(-1).arguments;
      assert.equal(message, "Bibliography sources contain file-level parsing issues");
      assert.ok(options.detail.includes("2 bibliography sources have 2 file-level issues"));
      assert.ok(options.detail.includes("Bibliography entry is missing a key"));
      assert.equal(options.dismissable, true);
    });

    it("keeps valid entries around malformed input and reports one warning", async (t) => {
      const sourcePath = path.join(tempDir, "broken.bib");
      fs.writeFileSync(sourcePath, PARTIALLY_BROKEN_LIBRARY);
      lumine.config.set("bib-finder.path-1", sourcePath);
      const addWarning = t.mock.method(lumine.notifications, "addWarning", () => {});

      await mainModule.cache(1);

      assert.deepEqual(
        mainModule.items.map((item) => item.key),
        ["before", "after"],
      );
      assert.equal(addWarning.mock.callCount(), 1);
      const [message, options] = addWarning.mock.calls.at(-1).arguments;
      assert.equal(message, "Bibliography source contains file-level parsing issues");
      assert.ok(options.detail.includes("broken.bib has 1 file-level issue"));
      assert.ok(options.detail.includes("line 6"));
      assert.equal(options.dismissable, true);
    });
  });

  describe("asynchronous load ownership", () => {
    function deferred() {
      let resolve, reject;
      const promise = new Promise((finish, fail) => {
        resolve = finish;
        reject = fail;
      });
      return { promise, resolve, reject };
    }

    function delaySource(sourceId) {
      const sourcePath = path.join(tempDir, `delayed-${sourceId}.bib`);
      lumine.config.set(`bib-finder.path-${sourceId}`, sourcePath);
      return sourcePath;
    }

    function interceptReads(t, responses) {
      const original = fsp.readFile;
      return t.mock.method(fsp, "readFile", (filePath, ...options) => {
        const response = responses.get(filePath);
        return response ? response.promise : original.call(fsp, filePath, ...options);
      });
    }

    it("switches the open list in place even when the query has no matches in the new source", async () => {
      globalThis.attachToDOM(lumine.workspace.getElement());
      const editor = await lumine.workspace.open();
      mainModule.bibPath1 = path.join(tempDir, "a.bib");
      mainModule.bibPath2 = path.join(tempDir, "sub", "b.bib");
      const list = mainModule.selectList;
      await lumine.commands.dispatch(editor.getElement(), "bib-finder:cite-from-source-1");
      const query = list.getQueryEditor().getElement();
      await list.setQuery("stng51");
      assert.equal(list.getSelectedItem().key, "stng51");
      await lumine.commands.dispatch(query, "bib-finder:cite-from-source-2");
      assert.equal(mainModule.selectListHost.isVisible(), true);
      assert.equal(list.getQuery(), "stng51");
      assert.equal(mainModule.targetEditor, editor);
      assert.deepEqual(list.getFilteredItems(), []);
      assert.equal(list.getSelectedItem(), null);
      await list.runAction("bib-finder:insert-key");
      assert.equal(editor.getText(), "");
      assert.deepEqual(list.getRecentItemIds(), []);
      await lumine.commands.dispatch(query, "bib-finder:cite-from-source-2");
      assert.equal(mainModule.selectListHost.isVisible(), false);
    });

    it("reloads an open bibliography once after a burst of source changes", async (t) => {
      globalThis.attachToDOM(lumine.workspace.getElement());
      mainModule.nextId = 1;
      lumine.config.set("bib-finder.path-1", path.join(tempDir, "a.bib"));
      await mainModule.selectListHost.show();
      const list = mainModule.selectList;
      assert.equal(list.getItems().length, 2);
      const build = t.mock.method(mainModule, "buildEntries");
      lumine.config.set("bib-finder.path-1", "");
      lumine.config.set("bib-finder.path-1", path.join(tempDir, "sub", "b.bib"));
      assert.equal(list.isLoading(), true);
      await conditionPromise(() => !list.isLoading());
      assert.equal(build.mock.callCount(), 1);
      assert.equal(list.getItems().length, 1);
      assert.equal(list.getSelectedItem().type, "article");
    });

    it("retires a large load and keeps prior rows inert until a replacement is ready", async (t) => {
      globalThis.attachToDOM(lumine.workspace.getElement());
      const editor = await lumine.workspace.open();
      const large = path.join(tempDir, "large.bib");
      fs.writeFileSync(large, " ".repeat(70_000) + BOOK_B);
      mainModule.targetEditor = editor;
      mainModule.bibPath1 = path.join(tempDir, "a.bib");
      mainModule.bibPath2 = large;
      mainModule.bibPath3 = path.join(tempDir, "sub", "b.bib");
      mainModule.nextId = 1;
      await mainModule.selectListHost.show();
      const list = mainModule.selectList;
      const old = list.getSelectedItem();
      assert.equal(old.type, "book");
      const publish = t.mock.method(list, "applySourcePublication");
      const started = deferred();
      // eslint-disable-next-line n/no-unsupported-features/node-builtins -- Chromium Worker in Electron.
      const prototype = window.Worker.prototype;
      const post = prototype.postMessage;
      t.mock.method(prototype, "postMessage", function (message, ...args) {
        if (message?.paths?.[0] === large) started.resolve(t.mock.method(this, "terminate"));
        return post.call(this, message, ...args);
      });
      const pending = mainModule.toggle(2);
      const terminate = await Promise.race([started.promise, pending]);
      assert.ok(terminate, "the background read started");
      assert.equal(list.getSelectedItem(), old);
      const blocked = await list.runAction("bib-finder:insert-key");
      assert.equal(blocked.status, "disabled");
      assert.equal(editor.getText(), "");
      assert.deepEqual(list.getRecentItemIds(), []);
      assert.equal(mainModule.selectListHost.isVisible(), true);
      await Promise.all([pending, mainModule.toggle(3)]);
      assert.equal(terminate.mock.callCount(), 1);
      assert.equal(publish.mock.callCount(), 1);
      assert.equal(list.getSelectedItem().type, "article");
      mainModule.performAction(old, "name");
      assert.equal(editor.getText(), "");
      await list.runAction("bib-finder:insert-key");
      assert.equal(editor.getText(), "fhck07");
    });

    it("does not publish or restore cache after a delayed update outlives deactivation", async (t) => {
      const response = deferred();
      const sourcePath = delaySource(1);
      const reads = interceptReads(t, new Map([[sourcePath, response]]));
      const list = mainModule.selectList;
      const setItems = t.mock.method(list, "setItems");
      const pending = mainModule.update(1);
      await conditionPromise(() =>
        globalThis.callArgs(reads).some(([file]) => file === sourcePath),
      );
      await lumine.packages.deactivatePackage("bib-finder");
      response.resolve(BOOK_A);

      await assert.doesNotReject(pending);

      assert.equal(setItems.mock.callCount(), 0);
      assert.equal(mainModule.items, null);
    });

    it("keeps the newest source when two updates finish in reverse order", async (t) => {
      const older = deferred();
      const newer = deferred();
      const firstPath = delaySource(1);
      const secondPath = delaySource(2);
      const reads = interceptReads(
        t,
        new Map([
          [firstPath, older],
          [secondPath, newer],
        ]),
      );
      const first = mainModule.update(1);
      await conditionPromise(() => globalThis.callArgs(reads).some(([file]) => file === firstPath));
      const second = mainModule.update(2);
      await conditionPromise(() =>
        globalThis.callArgs(reads).some(([file]) => file === secondPath),
      );
      newer.resolve("@book{newest, title={Newest}}");
      await second;
      older.resolve(BOOK_A);
      await first;

      assert.equal(mainModule.id, 2);
      assert.deepEqual(
        mainModule.items.map((item) => item.key),
        ["newest"],
      );
      assert.deepEqual(
        mainModule.selectList.getItems().map((item) => item.key),
        ["newest"],
      );
    });

    it("discards a pending load after its configured source changes", async (t) => {
      const response = deferred();
      const sourcePath = delaySource(1);
      const reads = interceptReads(t, new Map([[sourcePath, response]]));
      const pending = mainModule.loadEntries(1);
      await conditionPromise(() =>
        globalThis.callArgs(reads).some(([file]) => file === sourcePath),
      );
      const replacementPath = path.join(tempDir, "replacement.bib");
      fs.writeFileSync(replacementPath, "@book{replacement, title={Replacement}}");
      lumine.config.set("bib-finder.path-1", replacementPath);
      response.resolve(BOOK_A);

      assert.equal(await pending, undefined);
      assert.equal(mainModule.items, null);
      const current = await mainModule.loadEntries(1);
      assert.deepEqual(
        current.items.map((item) => item.key),
        ["replacement"],
      );
    });

    it("does not emit a delayed missing-file warning after deactivation", async (t) => {
      const response = deferred();
      const sourcePath = delaySource(1);
      const reads = interceptReads(t, new Map([[sourcePath, response]]));
      const error = t.mock.method(lumine.notifications, "addError", () => {});
      const pending = mainModule.cache(1);
      // Parser loading yields before readFile. Retire an actual in-flight read,
      // not an operation that never consumed this deferred fixture promise.
      await conditionPromise(() =>
        globalThis.callArgs(reads).some(([file]) => file === sourcePath),
      );
      await lumine.packages.deactivatePackage("bib-finder");
      response.reject(Object.assign(new Error("Missing source"), { code: "ENOENT" }));
      await pending;

      assert.equal(error.mock.callCount(), 0);
      assert.equal(mainModule.items, null);
    });

    it("honors the list source's abort signal before publishing cache", async (t) => {
      const response = deferred();
      const sourcePath = delaySource(1);
      interceptReads(t, new Map([[sourcePath, response]]));
      const controller = new AbortController();
      mainModule.nextId = 1;
      const pending = mainModule.selectList.getSource().load({ signal: controller.signal });
      controller.abort();
      response.resolve(BOOK_A);

      assert.equal(await pending, undefined);
      assert.equal(mainModule.items, null);
    });

    it("discards a delayed crawl when the project roots change", async (t) => {
      const response = deferred();
      t.mock.method(mainModule, "crawlBibFiles", () => response.promise);
      const pending = mainModule.loadEntries("local");
      await conditionPromise(() => mainModule.crawlBibFiles.mock.callCount() > 0);
      lumine.project.setPaths([]);
      response.resolve([path.join(tempDir, "a.bib")]);

      assert.equal(await pending, undefined);
      assert.equal(mainModule.items, null);
    });

    it("does not update status when setItems outlives deactivation", async (t) => {
      const sourcePath = path.join(tempDir, "a.bib");
      lumine.config.set("bib-finder.path-1", sourcePath);
      const list = mainModule.selectList;
      const response = deferred();
      t.mock.method(list, "setItems", () => response.promise);
      const status = t.mock.method(list, "setStatus");
      const pending = mainModule.update(1);
      await conditionPromise(() => list.setItems.mock.callCount() > 0);
      await lumine.packages.deactivatePackage("bib-finder");
      response.resolve();

      await assert.doesNotReject(pending);
      assert.equal(status.mock.callCount(), 0);
    });
  });
});
