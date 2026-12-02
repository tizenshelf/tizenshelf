import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { moduleDir, run, tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { zip, configXml } = require("@tizenshelf/core");
const fixtures = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../core/test/fixtures"
);

function names(file) {
  return zip.readZip(readFileSync(file)).map((entry) => entry.name);
}

test("packs a module folder into an unsigned app", async () => {
  const out = path.join(tempDir(), "demo.bin");
  const { code, text } = await run(["pack", moduleDir(), "--out", out]);
  assert.equal(code, 0);
  assert.match(text, /packed demo-app \(tizenbrew-app\).*unsigned/);
  const files = names(out);
  for (const name of ["config.xml", "index.html", "tizenshelf/shim.js", "module/package.json"]) {
    assert.ok(files.includes(name), name);
  }
  assert.ok(!files.some((name) => name.startsWith("author-signature")));
  const config = zip.readZip(readFileSync(out)).find((entry) => entry.name === "config.xml");
  assert.equal(configXml.readConfigXml(zip.inflateEntry(config).toString("utf8")).appName, "Demo");
});

/** A TizenBrew Installer config holding the forge test identities. */
function installerConfig(dir) {
  const read = (name) => readFileSync(path.join(fixtures, name)).toString("base64");
  const config = path.join(dir, "tizenbrewInstallerConfig.json");
  writeFileSync(
    config,
    JSON.stringify({
      password: JSON.parse(readFileSync(path.join(fixtures, "identities.json"), "utf8")).password,
      authorCert: read("author-forge.p12"),
      distributorCert: read("distributor-forge.p12")
    })
  );
  return config;
}

test("--sign adds both signatures from an installer config", async () => {
  const dir = tempDir();
  const out = path.join(dir, "signed.bin");
  const { code, text } = await run([
    "pack",
    moduleDir(),
    "--out",
    out,
    "--sign",
    installerConfig(dir)
  ]);
  assert.equal(code, 0);
  assert.match(text, /signed/);
  const files = names(out);
  assert.ok(files.includes("author-signature.xml"));
  assert.ok(files.includes("signature1.xml"));
});

test("scripts/sign-wgt.mjs signs a built widget as it is, for a release", async () => {
  const dir = tempDir();
  const unsigned = path.join(dir, "unsigned.bin");
  const signed = path.join(dir, "signed.bin");
  assert.equal((await run(["pack", moduleDir(), "--out", unsigned])).code, 0);
  const script = fileURLToPath(new URL("../../../scripts/sign-wgt.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, installerConfig(dir), unsigned, signed]);
  assert.equal(result.status, 0, String(result.stderr));
  const files = names(signed);
  assert.deepEqual(
    files.filter((name) => !/signature/.test(name)),
    names(unsigned)
  );
  assert.ok(files.includes("author-signature.xml"));
  assert.ok(files.includes("signature1.xml"));
});

test("a module without a start page, and a missing --out, fail with a reason", async () => {
  const dir = moduleDir();
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      name: "demo-app",
      appName: "Demo",
      version: "1.0.0",
      packageType: "app",
      appPath: "nope.html"
    })
  );
  const out = path.join(tempDir(), "x.bin");
  const bad = await run(["pack", dir, "--out", out]);
  assert.equal(bad.code, 1);
  assert.match(bad.errors, /nope\.html/);
  const none = await run(["pack", dir]);
  assert.equal(none.code, 1);
  assert.match(none.errors, /--out/);
});
