import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import test from "node:test";
import zlib from "node:zlib";

const require = createRequire(import.meta.url);
const { zip } = require("../dist/index.js");

function deflated(name, data, overrides = {}) {
  return {
    name,
    method: 8,
    raw: zlib.deflateRawSync(data),
    size: data.length,
    crc32: zip.crc32(data),
    ...overrides
  };
}

function stored(name, data, overrides = {}) {
  return {
    name,
    method: 0,
    raw: data,
    size: data.length,
    crc32: zip.crc32(data),
    ...overrides
  };
}

// An archive like the ones other tools write: deflated and stored entries and
// a directory entry with its own attributes.
function sampleArchive() {
  return zip.writeZip([
    deflated("config.xml", Buffer.from("<widget/>".repeat(40))),
    stored("icon.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3])),
    stored("a/", Buffer.alloc(0), { externalAttributes: 0x10 }),
    deflated("a/b.txt", Buffer.from("nested file"))
  ]);
}

function contents(buffer) {
  const result = {};
  for (const entry of zip.readZip(buffer)) {
    if (!entry.directory) result[entry.name] = zip.inflateEntry(entry);
  }
  return result;
}

test("round-trips an archive without recompressing", () => {
  const source = sampleArchive();
  const entries = zip.readZip(source);
  assert.deepEqual(
    entries.map((entry) => entry.name),
    ["config.xml", "icon.png", "a/", "a/b.txt"]
  );
  assert.deepEqual(
    entries.map((entry) => entry.directory),
    [false, false, true, false]
  );
  const rewritten = zip.writeZip(entries);
  assert.deepEqual(contents(rewritten), contents(source));
  const again = zip.readZip(rewritten);
  entries.forEach((entry, index) => {
    assert.equal(again[index].method, entry.method);
    assert.equal(again[index].externalAttributes, entry.externalAttributes);
    assert.ok(again[index].raw.equals(entry.raw), `${entry.name} raw bytes changed`);
  });
});

test("inflates deflated and stored entries", () => {
  const entries = zip.readZip(sampleArchive());
  assert.equal(zip.inflateEntry(entries[0]).toString("utf8"), "<widget/>".repeat(40));
  assert.deepEqual([...zip.inflateEntry(entries[1])], [0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);
});

test("adds stored entries", () => {
  const entries = zip.readZip(sampleArchive());
  entries.push({ name: "author-signature.xml", data: Buffer.from("<Signature/>") });
  const files = contents(zip.writeZip(entries));
  assert.equal(files["author-signature.xml"].toString("utf8"), "<Signature/>");
  assert.equal(files["a/b.txt"].toString("utf8"), "nested file");
});

test("nested and non-ascii names keep their names and bytes", () => {
  const input = [
    { name: "a/b/c.js", data: Buffer.from("console.log(1)") },
    { name: "res/ïcon.png", data: Buffer.from([1, 2, 3, 4]) }
  ];
  const entries = zip.readZip(zip.writeZip(input));
  assert.deepEqual(
    entries.map((entry) => entry.name),
    ["a/b/c.js", "res/ïcon.png"]
  );
  entries.forEach((entry, index) => {
    assert.ok(zip.inflateEntry(entry).equals(input[index].data));
  });
});

test("rejects zip64 and encrypted entries", () => {
  const source = sampleArchive();
  const encrypted = Buffer.from(source);
  // General purpose flag bit 0 of the first local header marks encryption.
  encrypted.writeUInt16LE(encrypted.readUInt16LE(6) | 1, 6);
  const centralStart = encrypted.readUInt32LE(encrypted.length - 22 + 16);
  encrypted.writeUInt16LE(encrypted.readUInt16LE(centralStart + 8) | 1, centralStart + 8);
  assert.throws(
    () => zip.readZip(encrypted),
    (error) => error.code === "UNSUPPORTED_ZIP"
  );

  const zip64 = Buffer.from(source);
  zip64.writeUInt32LE(0xffffffff, zip64.length - 22 + 16);
  assert.throws(
    () => zip.readZip(zip64),
    (error) => error.code === "UNSUPPORTED_ZIP"
  );
});

test("rejects data that is not a zip archive", () => {
  assert.throws(
    () => zip.readZip(Buffer.from("not a zip archive at all")),
    (error) => error.code === "UNSUPPORTED_ZIP"
  );
});

test("crc32 matches zlib", () => {
  const sample = Buffer.from("The quick brown fox jumps over the lazy dog");
  assert.equal(zip.crc32(sample), 0x414fa339);
  if (typeof zlib.crc32 === "function") {
    const data = Buffer.from("TizenShelf".repeat(1000));
    assert.equal(zip.crc32(data), zlib.crc32(data));
    // Eight bytes at a time, then the tail: every length and split point agrees.
    for (let n = 0; n <= 19; n += 1) {
      const part = data.subarray(3, 3 + n);
      assert.equal(zip.crc32(part), zlib.crc32(part), "length " + n);
      assert.equal(
        zip.crc32(data.subarray(n, 40), zip.crc32(data.subarray(0, n))),
        zlib.crc32(data.subarray(0, 40))
      );
    }
  }
});

test("checkArchive accepts an archive whose entries unpack as declared", async () => {
  await zip.checkArchive(sampleArchive());
});

test("crc32 continues over a stream", () => {
  const data = Buffer.from("x".repeat(5000));
  assert.equal(zip.crc32(data.subarray(1000), zip.crc32(data.subarray(0, 1000))), zip.crc32(data));
});

test("an entry that unpacks to more than it declares is refused after a bounded amount of output", async (t) => {
  const bomb = Buffer.alloc(32 * 1024 * 1024);
  const archive = zip.writeZip([deflated("config.xml", bomb, { size: 10 })]);
  // Count what the inflate stream hands out: the check must stop near the
  // declared size instead of unpacking all 32 MiB.
  let streamed = 0;
  const create = zlib.createInflateRaw;
  t.mock.method(zlib, "createInflateRaw", (...args) => {
    const stream = create(...args);
    stream.on("data", (chunk) => {
      streamed += chunk.length;
    });
    return stream;
  });
  await assert.rejects(zip.checkArchive(archive), /more than it declares/);
  assert.ok(streamed > 10, "the stream was used");
  assert.ok(streamed < 1024 * 1024, `streamed ${streamed} bytes`);
});

test("a stored entry whose size differs from its bytes is damaged", async () => {
  const raw = Buffer.from("abc");
  const archive = zip.writeZip([{ name: "a.txt", method: 0, raw, size: 5, crc32: zip.crc32(raw) }]);
  await assert.rejects(zip.checkArchive(archive), /damaged/);
});

test("an entry with a wrong CRC or size is damaged", async () => {
  const data = Buffer.from("<widget/>".repeat(20));
  const badCrc = zip.writeZip([deflated("config.xml", data, { crc32: 1 })]);
  await assert.rejects(zip.checkArchive(badCrc), /damaged/);
  const short = zip.writeZip([deflated("config.xml", data, { size: data.length + 1 })]);
  await assert.rejects(zip.checkArchive(short), /damaged/);
  const changed = zip.writeZip([{ name: "a.txt", data }]);
  changed[changed.indexOf("<widget/>")] = 0x20;
  await assert.rejects(zip.checkArchive(changed), /damaged/);
});

test("checkArchive rejects with the zip error code for a broken archive", async () => {
  await assert.rejects(zip.checkArchive(Buffer.from("not a zip archive at all")), {
    code: "UNSUPPORTED_ZIP"
  });
});

test("duplicate, escaping and oversized entries are refused", () => {
  const data = Buffer.from("a");
  for (const names of [["config.xml", "config.xml"], ["../x"], ["/x"], ["a\\b"], ["a/../../b"]]) {
    const archive = zip.writeZip(names.map((name) => ({ name, data })));
    assert.throws(() => zip.readZip(archive), /unsafe/, names.join(","));
  }
  const huge = zip.writeZip([deflated("big.bin", data, { size: 65 * 1024 * 1024 })]);
  assert.throws(() => zip.readZip(huge), /too large/);
});

test("names that mean something else on another extractor are refused", () => {
  const data = Buffer.from("a");
  const unsafe = [
    ["a\0b"],
    ["C:x"],
    ["a//b"],
    ["./x"],
    ["a/./b"],
    ["a/"].concat(["a//"]),
    ["Config.xml", "config.xml"]
  ];
  for (const names of unsafe) {
    const archive = zip.writeZip(names.map((name) => ({ name, data })));
    assert.throws(() => zip.readZip(archive), /unsafe/, names.join(","));
  }
  // A directory entry with a trailing slash is fine.
  zip.readZip(zip.writeZip([{ name: "a/", data: Buffer.alloc(0) }]));
});

function centralDirectoryStart(archive) {
  return archive.readUInt32LE(archive.length - 22 + 16);
}

test("a damaged directory is reported as UNSUPPORTED_ZIP, never as a range error", async () => {
  const source = sampleArchive();
  const more = Buffer.from(source);
  more.writeUInt16LE(40, more.length - 22 + 10); // more entries than the directory holds
  const badOffset = Buffer.from(source);
  badOffset.writeUInt32LE(0x00ffff00, centralDirectoryStart(source) + 42);
  const longName = Buffer.from(source);
  longName.writeUInt16LE(0xffff, centralDirectoryStart(source) + 28);
  for (const [label, archive] of [
    ["entry count", more],
    ["local offset", badOffset],
    ["name length", longName]
  ]) {
    assert.throws(
      () => zip.readZip(archive),
      (error) => error.code === "UNSUPPORTED_ZIP",
      label
    );
    await assert.rejects(zip.checkArchive(archive), { code: "UNSUPPORTED_ZIP" }, label);
  }
});

test("an entry that does not inflate is a coded error", () => {
  const entries = zip.readZip(
    zip.writeZip([deflated("a.txt", Buffer.from("hello"), { raw: Buffer.from("not deflate") })])
  );
  assert.throws(() => zip.inflateEntry(entries[0]), { code: "UNSUPPORTED_ZIP" });
});

test("writeZip refuses more entries than a ZIP archive can count", () => {
  const empty = Buffer.alloc(0);
  const entries = Array.from({ length: 0xffff }, (_, index) => ({
    name: `f${index}`,
    data: empty
  }));
  assert.throws(() => zip.writeZip(entries), { code: "UNSUPPORTED_ZIP" });
  assert.equal(zip.readZip(zip.writeZip(entries.slice(0, 100))).length, 100);
});

test("a local header whose name differs from the central directory is refused", () => {
  const archive = zip.writeZip([{ name: "config.xml", data: Buffer.from("a") }]);
  archive.write("x", 30); // the local header's copy of the name
  assert.throws(() => zip.readZip(archive), /two names/);
});

test("a too short buffer, another method, ZIP64 sizes or a bad local offset are refused", () => {
  assert.throws(() => zip.readZip(Buffer.from("PK")), { message: /not a ZIP archive/ });
  const source = zip.writeZip([deflated("config.xml", Buffer.from("<widget/>".repeat(40)))]);
  const central = centralDirectoryStart(source);
  const changed = (offset, write) => {
    const copy = Buffer.from(source);
    write(copy, central + offset);
    return copy;
  };
  for (const [archive, message] of [
    [changed(10, (b, at) => b.writeUInt16LE(12, at)), /compression method 12/],
    [changed(20, (b, at) => b.writeUInt32LE(0xffffffff, at)), /ZIP64/],
    [changed(24, (b, at) => b.writeUInt32LE(0xffffffff, at)), /ZIP64/],
    [changed(42, (b, at) => b.writeUInt32LE(0xffffffff, at)), /ZIP64/],
    [changed(42, (b, at) => b.writeUInt32LE(1, at)), /local header is damaged/],
    [changed(20, (b, at) => b.writeUInt32LE(0x100000, at)), /cut short/]
  ]) {
    assert.throws(
      () => zip.readZip(archive),
      { code: "UNSUPPORTED_ZIP", message },
      String(message)
    );
  }
});

test("an entry that unpacks to less than it declares is damaged", () => {
  const data = Buffer.from("short");
  const [entry] = zip.readZip(zip.writeZip([deflated("a.txt", data, { size: data.length + 5 })]));
  assert.throws(() => zip.inflateEntry(entry), { code: "UNSUPPORTED_ZIP", message: /damaged/ });
});

test("checkArchive refuses an entry that does not inflate", async () => {
  const archive = zip.writeZip([
    deflated("a.txt", Buffer.from("hello"), { raw: Buffer.from("not deflate") })
  ]);
  await assert.rejects(zip.checkArchive(archive), { code: "UNSUPPORTED_ZIP", message: /damaged/ });
});

test("a stream that cannot be destroyed (Node 4) and fails after the refusal is refused once", async (t) => {
  t.mock.method(zlib, "createInflateRaw", () => {
    const inflater = new EventEmitter();
    inflater.pause = () => {};
    inflater.end = () => {
      inflater.emit("data", Buffer.alloc(64));
      inflater.emit("error", new Error("invalid distance"));
    };
    return inflater;
  });
  const archive = zip.writeZip([deflated("a.txt", Buffer.from("hello"))]);
  await assert.rejects(zip.checkArchive(archive), /more than it declares/);
});

test("writeZip refuses an entry whose size needs ZIP64", () => {
  assert.throws(() => zip.writeZip([stored("big.bin", Buffer.from("x"), { size: 0xffffffff })]), {
    code: "UNSUPPORTED_ZIP",
    message: /without ZIP64/
  });
});
