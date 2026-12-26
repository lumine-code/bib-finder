const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fsp = require("node:fs/promises");

describe("bib-finder parser loading", () => {
  let main, loader, directory;

  beforeEach(async () => {
    main = (await lumine.packages.activatePackage("bib-finder")).mainModule;
    loader = require("../../lib/parser-loader");
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "bib-finder-parser-"));
    const filePath = path.join(directory, "source.bib");
    fs.writeFileSync(filePath, "@book{key, title={A book}}\n");
    main.bibLocal = false;
    main.bibPath1 = filePath;
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("bib-finder");
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  it("shares concurrent first imports and uses the CommonJS default export", async (t) => {
    const parse = () => ({ entries: [] });
    const parserModule = { default: { parse } };
    const imports = t.mock.fn(async () => parserModule);
    const load = loader.createParserLoader(imports);
    const first = load();
    const second = load();
    assert.equal(first, second);
    assert.equal(imports.mock.callCount(), 0);
    assert.deepEqual(await first, parse);
    assert.equal(imports.mock.callCount(), 1);
  });

  it("can retry a parser that was unavailable during the first import", async (t) => {
    const failure = new Error("parser unavailable");
    const imports = t.mock.fn(async () => {
      throw failure;
    });
    const load = loader.createParserLoader(imports);
    await assert.rejects(load(), (caught) => isDeepStrictEqual(caught, failure));
    const parse = () => ({ entries: [] });
    const parserModule = { default: { parse } };
    imports.mock.mockImplementation(async () => parserModule);
    assert.deepEqual(await load(), parse);
    assert.equal(imports.mock.callCount(), 2);
  });

  it("does not read bibliography files after cancellation during the import", async (t) => {
    let release;
    const imported = new Promise((resolve) => {
      release = resolve;
    });
    t.mock.method(loader, "loadParser", () => imported);
    t.mock.method(fsp, "readFile");
    const parse = t.mock.fn();
    const controller = new AbortController();
    const pending = main.loadEntries(1, { force: true, signal: controller.signal });
    await conditionPromise(() => loader.loadParser.mock.callCount() > 0);
    controller.abort();
    release(parse);

    assert.deepEqual(await pending, undefined);
    // Other editor services may read their own files while the import is pending.
    assert.ok(!fsp.readFile.mock.calls.some((call) => call.arguments[0] === main.bibPath1));
    assert.equal(parse.mock.callCount(), 0);
  });

  it("reports a loading error and succeeds on a later indexing request", async (t) => {
    const loadParser = loader.loadParser;
    const failure = new Error("parser unavailable");
    t.mock.method(loader, "loadParser", async () => {
      throw failure;
    });
    const failed = await main.loadEntries(1, { force: true });
    assert.ok(failed.status.message.includes(failure.message));

    loader.loadParser.mock.mockImplementation(loadParser);
    const result = await main.loadEntries(1, { force: true });
    assert.deepEqual(
      result.items.map((item) => item.key),
      ["key"],
    );
    assert.equal(result.status, null);
  });

  it("does not load the parser when no sources are configured", async (t) => {
    main.bibPath1 = "";
    t.mock.method(loader, "loadParser");
    const result = await main.loadEntries(1, { force: true });
    assert.deepEqual(result.items, []);
    assert.equal(loader.loadParser.mock.callCount(), 0);
  });
});
