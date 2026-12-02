import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const modern = Number(process.versions.node.split(".")[0]) >= 22;

test(
  "the single file starts from a folder with spaces and accents and finds everything it carries",
  { skip: modern ? false : "building the single file needs Node 22", timeout: 300000 },
  async () => {
    const { buildSea } = await import(
      pathToFileURL(path.join(root, "scripts", "build-sea.mjs")).href
    );
    const out = tempDir("tizenshelf out è ");
    const file = await buildSea(path.join(out, "dossier à espaces"));
    assert.ok(fs.statSync(file).size > 1_000_000);
    const temp = tempDir("tizenshelf run è ");
    const result = spawnSync(file, ["--self-check"], {
      encoding: "utf8",
      env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp },
      timeout: 60000
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /self-check ok/);
    // The progress folder was made in the temp folder it was given.
    assert.ok(fs.readdirSync(temp).some((name) => name.startsWith("tizenshelf-installer")));
    fs.rmSync(path.join(out, "dossier à espaces"), { recursive: true, force: true });
  }
);
