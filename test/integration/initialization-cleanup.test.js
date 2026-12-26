const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
describe("bib-finder recovery bootstrap", () => {
  it("unloads after external initialization before activation", async () => {
    if (lumine.packages.isPackageLoaded("bib-finder"))
      await lumine.packages.unloadPackage("bib-finder", { serialize: false });
    const pack = lumine.packages.loadPackage("bib-finder");
    pack.requireMainModule();
    pack.initializeForExternalUse("workspace restoration");
    assert.equal(pack.mainInitialized, true);
    assert.equal(pack.mainActivated, false);
    await assert.doesNotReject(lumine.packages.unloadPackage("bib-finder", { serialize: false }));
  });
});
