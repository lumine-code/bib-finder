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

    it("does not publish or restore cache after a delayed update outlives deactivation", async (t) => {
      const response = deferred();
      const sourcePath = delaySource(1);
      const reads = interceptReads(t, new Map([[sourcePath, response]]));
      const list = mainModule.selectList;
      const setItems = t.mock.method(list, "setItems");
      const pending = mainModule.update(1);
      await conditionPromise(() =>
        reads.mock.calls.map((call) => call.arguments).some(([file]) => file === sourcePath),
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
      await conditionPromise(() =>
        reads.mock.calls.map((call) => call.arguments).some(([file]) => file === firstPath),
      );
      const second = mainModule.update(2);
      await conditionPromise(() =>
        reads.mock.calls.map((call) => call.arguments).some(([file]) => file === secondPath),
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
        reads.mock.calls.map((call) => call.arguments).some(([file]) => file === sourcePath),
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
        reads.mock.calls.map((call) => call.arguments).some(([file]) => file === sourcePath),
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
