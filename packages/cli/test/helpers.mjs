import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { main } from "../dist/cli.js";
import { tempDir as madeDir } from "../../core/test/temp-dir.mjs";

export function tempDir() {
  return madeDir("tizenshelf-cli-");
}

/** A small app module; `extra` adds files (name to text). */
export function moduleDir(extra = {}) {
  const dir = path.join(tempDir(), "demo-app");
  mkdirSync(dir);
  const files = {
    "package.json": JSON.stringify({
      name: "demo-app",
      appName: "Demo",
      version: "1.0.0",
      packageType: "app",
      appPath: "index.html"
    }),
    "index.html": '<!doctype html><link rel="stylesheet" href="a.css"><p>hi</p>',
    "a.css": "p { color: red }",
    ...extra
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
}

/** The module as an npm tarball (files under package/). */
export function tarball(dir) {
  const out = path.join(tempDir(), "m.tgz");
  execFileSync("tar", ["-czf", out, "--transform", "s,^\\.,package,", "-C", dir, "."]);
  return out;
}

export async function run(args, deps = {}) {
  const lines = [];
  const errors = [];
  const original = console.error;
  console.error = (line) => errors.push(line);
  try {
    const code = await main(args, (line) => lines.push(line), deps);
    return { code, text: lines.join("\n"), errors: errors.join("\n") };
  } finally {
    console.error = original;
  }
}
