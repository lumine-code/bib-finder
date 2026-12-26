const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
describe("configured bibliography source availability", () => {
  it("uses configuration without reading source files and invalidates when it changes", async (t) => {
    await lumine.packages.activatePackage("bib-finder");
    const changed = t.mock.method(lumine.commands, "invalidateAvailability");
    const target = lumine.workspace.getElement();
    try {
      for (let n = 1; n <= 5; n++) {
        const key = "bib-finder.path-" + n,
          command = "bib-finder:open-source-" + n;
        lumine.config.set(key, "");
        assert.equal(lumine.commands.canDispatch(target, command), false);
        lumine.config.set(key, "unopened-source.bib");
        assert.equal(lumine.commands.canDispatch(target, command), true);
        lumine.config.unset(key);
      }
      assert.ok(changed.mock.callCount() > 0);
    } finally {
      await lumine.packages.deactivatePackage("bib-finder");
    }
  });
});
