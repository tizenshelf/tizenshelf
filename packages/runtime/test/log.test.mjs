import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import { tempDir } from "../../core/test/temp-dir.mjs";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createLogSink } = require("../build/service/log.js");
const files = require("../build/service/files.js");

const logDir = () => tempDir("os-log-");

test("lines wait for the private folder, then go to tizenshelf.log, one JSON object each", () => {
  const dir = logDir();
  const sink = createLogSink(() => 42);
  sink.log("early", { n: 1 });
  assert.equal(existsSync(path.join(dir, "tizenshelf.log")), false);
  sink.attach(dir);
  sink.log("late");
  const lines = readFileSync(path.join(dir, "tizenshelf.log"), "utf8").trim().split("\n");
  assert.deepEqual(
    lines.map((line) => JSON.parse(line)),
    [
      { t: 42, e: "early", x: { n: 1 } },
      { t: 42, e: "late", x: null }
    ]
  );
  assert.equal(statMode(path.join(dir, "tizenshelf.log")), 0o600);
});

function statMode(file) {
  return require("node:fs").statSync(file).mode & 0o777;
}

test("a log that was never given a folder keeps at most 200 lines in memory and writes nothing", () => {
  const sink = createLogSink(() => 1);
  for (let i = 0; i < 500; i += 1) sink.log("x");
  const dir = logDir();
  sink.attach(dir);
  assert.equal(
    readFileSync(path.join(dir, "tizenshelf.log"), "utf8").trim().split("\n").length,
    200
  );
});

test("a big log is moved aside and a new one begins", () => {
  const dir = logDir();
  writeFileSync(path.join(dir, "tizenshelf.log"), "x".repeat(300 * 1024));
  const sink = createLogSink(() => 1);
  sink.attach(dir);
  sink.log("fresh");
  assert.equal(
    readFileSync(path.join(dir, "tizenshelf.log"), "utf8").trim(),
    '{"t":1,"e":"fresh","x":null}'
  );
  assert.equal(readFileSync(path.join(dir, "tizenshelf.log.1"), "utf8").length, 300 * 1024);
});

test("a link planted where the log goes is never followed, and logging never throws", () => {
  const dir = logDir();
  const victim = path.join(logDir(), "victim.txt");
  writeFileSync(victim, "keep");
  symlinkSync(victim, path.join(dir, "tizenshelf.log"));
  const sink = createLogSink(() => 1);
  sink.attach(dir);
  assert.doesNotThrow(() => sink.log("x"));
  assert.equal(readFileSync(victim, "utf8"), "keep");
  const gone = createLogSink(() => 1);
  gone.attach("/proc/nope/never");
  assert.doesNotThrow(() => gone.log("x"));
});

test("safe writes and reads refuse links, big files and missing folders", () => {
  const dir = logDir();
  const target = path.join(dir, "target.txt");
  writeFileSync(target, "original");
  symlinkSync(target, path.join(dir, "link.txt"));
  assert.equal(files.writeSafely(path.join(dir, "link.txt"), "evil"), false);
  assert.equal(files.appendSafely(path.join(dir, "link.txt"), "evil"), false);
  assert.equal(readFileSync(target, "utf8"), "original");
  assert.equal(files.readSmallFile(path.join(dir, "link.txt")), null);
  assert.equal(files.readSmallFile(path.join(dir, "missing")), null);
  writeFileSync(path.join(dir, "big"), "x".repeat(70 * 1024));
  assert.equal(files.readSmallFile(path.join(dir, "big")), null);
  // A FIFO with no writer would block a plain read for ever: it is opened without waiting, refused.
  execFileSync("mkfifo", [path.join(dir, "fifo")]);
  assert.equal(files.readSmallFile(path.join(dir, "fifo")), null);
  writeFileSync(path.join(dir, "small"), "héllo");
  assert.equal(files.readSmallFile(path.join(dir, "small")), "héllo");
  assert.equal(files.writeSafely(path.join(dir, "ok.txt"), "fine"), true);
  assert.equal(files.readSmallFile(path.join(dir, "ok.txt")), "fine");
  assert.equal(files.writeSafely(path.join(dir, "no", "such", "ok.txt"), "x"), false);
  const nested = path.join(dir, "a", "b", "c");
  files.makeFolders(nested);
  mkdirSync(path.join(nested, "d"));
  assert.equal(existsSync(path.join(nested, "d")), true);
  assert.doesNotThrow(() => files.makeFolders("/proc/nope/never"));
});

test("a big log that cannot be moved aside keeps growing instead of failing", (t) => {
  if (process.getuid?.() === 0) return t.skip("root can rename in a read-only folder");
  const dir = logDir();
  const file = path.join(dir, "tizenshelf.log");
  writeFileSync(file, "x".repeat(300 * 1024));
  chmodSync(dir, 0o500);
  t.after(() => chmodSync(dir, 0o700));
  const sink = createLogSink(() => 1);
  sink.attach(dir);
  sink.log("after");
  assert.equal(existsSync(file + ".1"), false);
  assert.match(readFileSync(file, "utf8"), /"e":"after"/);
});
