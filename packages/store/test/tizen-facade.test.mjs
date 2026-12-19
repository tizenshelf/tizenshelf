import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createTizenFacade } = require("../build/service/tizen-facade.js");

test("a site mod gets the launch screen only on a TV that takes it away (not Tizen 3.0 or 8)", () => {
  const on = (version) =>
    createTizenFacade({
      systeminfo: {
        getCapability: (key) => {
          assert.equal(key, "http://tizen.org/feature/platform.version");
          if (version instanceof Error) throw version;
          return version;
        }
      }
    }).launchScreen();
  assert.deepEqual(["3.0", "4.0", "6.5", "8.0", "9.0", new Error("NotSupportedError")].map(on), [
    false,
    true,
    true,
    false,
    true,
    false
  ]);
  assert.equal(createTizenFacade(undefined).launchScreen(), false);
});
