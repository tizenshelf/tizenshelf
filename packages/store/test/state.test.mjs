import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { readJson, readUntrusted, writeJsonAtomic } = require("../build/service/state.js");

test("files from the shared folder are read only when they are small plain files", () => {
  const dir = tempDir("os-state-");
  const plain = path.join(dir, "plain");
  writeFileSync(plain, "hello");
  assert.equal(readUntrusted(plain, 10).toString(), "hello");
  assert.equal(readUntrusted(plain, 4), null);
  assert.equal(readUntrusted(path.join(dir, "missing"), 10), null);
  symlinkSync(plain, path.join(dir, "link"));
  assert.equal(readUntrusted(path.join(dir, "link"), 10), null);
  const fifo = path.join(dir, "fifo");
  execFileSync("mkfifo", [fifo]);
  assert.equal(readUntrusted(fifo, 10), null);
  assert.equal(readUntrusted(dir, 10), null);
});

test("json state is written whole or not at all, and a damaged file reads as the fallback", () => {
  const dir = tempDir("os-state-");
  const file = path.join(dir, "deep", "a.json");
  writeJsonAtomic(file, { a: 1 });
  assert.deepEqual(readJson(file, null), { a: 1 });
  writeFileSync(file, "{broken");
  assert.deepEqual(readJson(file, { b: 2 }), { b: 2 });
});

test("a state file is flushed to disk before it replaces the old one", () => {
  const fs = require("node:fs");
  const file = path.join(tempDir("os-state-"), "apps.json");
  const calls = [];
  const { fsyncSync, renameSync } = fs;
  fs.fsyncSync = (fd) => {
    calls.push("fsync");
    return fsyncSync(fd);
  };
  fs.renameSync = (from, to) => {
    calls.push("rename");
    return renameSync(from, to);
  };
  try {
    writeJsonAtomic(file, { a: 1 });
  } finally {
    fs.fsyncSync = fsyncSync;
    fs.renameSync = renameSync;
  }
  assert.deepEqual(calls, ["fsync", "rename"]);
  assert.deepEqual(readJson(file, null), { a: 1 });
});
