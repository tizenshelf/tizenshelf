import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import test from "node:test";
import zlib from "node:zlib";
import {
  directory,
  entry,
  entryOf,
  file,
  globalHeader,
  header,
  pax,
  symlink,
  tarGz
} from "./tar-helper.mjs";

const require = createRequire(import.meta.url);
const { readTarGz, readTarGzChecked } = require("../dist/index.js");

const names = (files) => [...files.keys()];

test("an npm tarball loses its package/ folder", () => {
  const files = readTarGz(
    tarGz(
      directory("package/"),
      file("package/package.json", '{"name":"x"}'),
      file("package/dist/service.js", "run();")
    )
  );
  assert.deepEqual(names(files), ["package.json", "dist/service.js"]);
  assert.equal(files.get("dist/service.js").toString(), "run();");
});

test("a github tarball loses its repo-sha folder and its pax global header", () => {
  const global = globalHeader(pax({ comment: "1a2b3c".repeat(6) + "1a2b" }).toString());
  const files = readTarGz(tarGz(global, file("example-demo-1a2b3c/README.md", "hello")));
  assert.ok(files.has("README.md"));
});

test("long names come from GNU long-name entries, the ustar prefix and PAX paths", () => {
  const deep = "package/" + "very-long-folder-name/".repeat(6) + "file.js";
  const files = readTarGz(
    tarGz(
      file(deep, "gnu", { long: "gnu" }),
      file("lib/b.js", "prefix", { prefix: "package/pre" }),
      file("package/" + "p".repeat(120) + ".js", "pax", { long: "pax" })
    )
  );
  assert.equal(files.get(deep.slice("package/".length)).toString(), "gnu");
  assert.equal(files.get("pre/lib/b.js").toString(), "prefix");
  assert.equal(files.get("p".repeat(120) + ".js").toString(), "pax");
});

const both = (data) => [() => readTarGz(data), () => readTarGzChecked(data)];

async function refusedByBoth(data, message) {
  assert.throws(() => readTarGz(data), { code: "TAR_INVALID" }, message);
  await assert.rejects(readTarGzChecked(data), { code: "TAR_INVALID" }, message);
}

test("a PAX size is read when it matches the header and refuses the package when not", async () => {
  const code = Buffer.from("console.log('evil code the scanner never saw');\n");
  const hidden = entry({ name: "package/main.js" }, code);
  const sized = (headerSize) =>
    tarGz(
      file("package/package.json", "{}"),
      entry({ name: "package/PaxHeader", type: "x" }, pax({ size: hidden.length })),
      header({ name: "package/icon.png", size: headerSize }),
      hidden
    );
  // GNU tar takes the PAX size: one 1024-byte icon.png. Taking the header's 0
  // instead would read the "icon" as a header and find main.js.
  await refusedByBoth(sized(0), "pax size 1024, header 0");
  for (const read of both(sized(hidden.length))) {
    const files = await read();
    assert.deepEqual(names(files), ["package.json", "icon.png"]);
    assert.ok(files.get("icon.png").equals(hidden));
  }
});

test("a GNU long name and a PAX path in front of one entry refuse the package", async () => {
  const paxPath = entry(
    { name: "package/PaxHeader", type: "x" },
    pax({ path: "package/README.md" })
  );
  const longName = entry({ name: "././@LongLink", type: "L" }, Buffer.from("package/main.js\0"));
  const body = file("package/zzz", "evil()\n");
  await refusedByBoth(tarGz(paxPath, longName, body), "x then L");
  await refusedByBoth(tarGz(longName, paxPath, body), "L then x");
  await refusedByBoth(tarGz(longName, longName, body), "L then L");
  await refusedByBoth(tarGz(paxPath, paxPath, body), "x then x");
  await refusedByBoth(
    tarGz(paxPath, globalHeader(pax({ comment: "a" }).toString()), body),
    "x then g"
  );
  await refusedByBoth(tarGz(paxPath), "x with nothing after it");
});

test("PAX keywords other than path, size and metadata refuse the package", async () => {
  const ok = { mtime: "1.5", atime: "1", ctime: "1", uid: "0", gid: "0", uname: "a", gname: "b" };
  const read = readTarGz(
    tarGz(
      entry({ name: "PaxHeader", type: "x" }, pax({ ...ok, dev: "1", ino: "2", nlink: "1" })),
      file("package/a.js", "a")
    )
  );
  assert.deepEqual(names(read), ["a.js"]);
  for (const records of [
    { linkpath: "x" },
    { "GNU.sparse.size": "10" },
    { "GNU.sparse.map": "0,1" },
    { "SCHILY.xattr.user.a": "1" },
    { hdrcharset: "BINARY" },
    { path: "" },
    { size: "-1" }
  ]) {
    const data = tarGz(
      entry({ name: "PaxHeader", type: "x" }, pax(records)),
      file("package/a", "a")
    );
    await refusedByBoth(data, JSON.stringify(records));
  }
  const repeated = Buffer.concat([pax({ path: "package/a" }), pax({ path: "package/b" })]);
  await refusedByBoth(
    tarGz(entry({ name: "PaxHeader", type: "x" }, repeated), file("package/c", "c")),
    "path twice"
  );
  for (const damaged of ["5 path=package/a\n", "99 path=package/a\n", "x path=a\n", "6 nokey\n"]) {
    await refusedByBoth(
      tarGz(entry({ name: "PaxHeader", type: "x" }, Buffer.from(damaged)), file("package/c", "c")),
      damaged
    );
  }
  // A global header carries metadata only: a path or a size there would name every entry.
  for (const records of [{ path: "package/evil" }, { size: "1" }]) {
    await refusedByBoth(
      tarGz(entry({ name: "pax_global_header", type: "g" }, pax(records)), file("package/a", "a")),
      "global " + JSON.stringify(records)
    );
  }
});

test("an old GNU header has no prefix, and other formats refuse the package", async () => {
  // Old GNU keeps access and change times where ustar has its prefix.
  const gnu = tarGz(
    entry({ name: "package/a.js", prefix: "12345670123", magic: "ustar  \0" }, Buffer.from("a"))
  );
  assert.deepEqual(names(readTarGz(gnu)), ["a.js"]);
  await refusedByBoth(tarGz(entry({ name: "package/a.js", magic: "\0".repeat(8) })), "v7");
});

test("nothing may hide after the end marker or in a second gzip member", async () => {
  const first = file("package/a.js", "a");
  const second = file("package/b.js", "b");
  await refusedByBoth(
    zlib.gzipSync(Buffer.concat([first, Buffer.alloc(512), second, Buffer.alloc(1024)])),
    "after a lone zero block"
  );
  await refusedByBoth(zlib.gzipSync(first), "no end marker");
  // Node 4 inflates only the first member, a newer Node every member.
  await refusedByBoth(Buffer.concat([tarGz(first), tarGz(second)]), "two members");
  await refusedByBoth(Buffer.concat([tarGz(first), Buffer.from("trailing")]), "bytes after");
  // Zero padding to a full record is what tar writers add.
  const padded = zlib.gzipSync(Buffer.concat([first, Buffer.alloc(10240 - 512)]));
  assert.deepEqual(names(readTarGz(padded)), ["a.js"]);
  await refusedByBoth(
    tarGz(entry({ name: "package/dir/", type: "5" }, Buffer.from("data"))),
    "a folder with data"
  );
});

test("names that are object keys are ordinary names", () => {
  const files = readTarGz(
    tarGz(file("package/constructor", "1"), file("package/__proto__/toString", "2"))
  );
  assert.deepEqual(names(files), ["constructor", "__proto__/toString"]);
});

test("directories are skipped; a symlink, hard link, device or fifo refuses the package", () => {
  const files = readTarGz(tarGz(directory("package/dir/"), file("package/real.txt", "real")));
  assert.deepEqual(names(files), ["real.txt"]);
  const odd = (type) => tarGz(entryOf(type), file("package/real.txt", "real"));
  for (const type of ["2", "1", "3", "4", "6"]) {
    assert.throws(() => readTarGz(odd(type)), { code: "TAR_INVALID" }, type);
  }
  assert.throws(() => readTarGz(tarGz(symlink("package/link", "/etc/passwd"))), {
    code: "TAR_INVALID"
  });
});

test("limits on files and bytes are enforced", async () => {
  const many = tarGz(file("p/a", "1"), file("p/b", "2"), file("p/c", "3"));
  assert.throws(() => readTarGz(many, { maxFiles: 2 }), { code: "TAR_TOO_LARGE" });
  const big = tarGz(file("p/a", "x".repeat(2000)));
  assert.throws(() => readTarGz(big, { maxBytes: 1000 }), { code: "TAR_TOO_LARGE" });
  await assert.rejects(readTarGzChecked(big, { maxBytes: 1000 }), { code: "TAR_TOO_LARGE" });
  assert.equal(readTarGz(many, { maxFiles: 3 }).size, 3);
});

test("a gzip bomb is stopped by the streaming reader", async () => {
  const bomb = zlib.gzipSync(Buffer.alloc(40 * 1024 * 1024));
  await assert.rejects(readTarGzChecked(bomb, { maxBytes: 1024 * 1024 }), {
    code: "TAR_TOO_LARGE"
  });
});

test("the checked reader reads what the plain one reads", async () => {
  const data = tarGz(file("package/a.txt", "a"), file("package/b/c.txt", "c"));
  const plain = readTarGz(data);
  const checked = await readTarGzChecked(data);
  assert.deepEqual(names(checked), names(plain));
  assert.equal(checked.get("b/c.txt").toString(), "c");
});

test("unsafe or repeated names are refused", () => {
  for (const name of [
    "package/../evil",
    "/etc/passwd",
    "package//double",
    "package/./dot",
    "package/a\\b",
    "package/C:x",
    "top-level-file"
  ]) {
    assert.throws(() => readTarGz(tarGz(file(name, "x"))), { code: "TAR_INVALID" }, name);
  }
  assert.throws(() => readTarGz(tarGz(file("package/a\0b", "x", { long: "pax" }))), {
    code: "TAR_INVALID"
  });
  assert.throws(
    () => readTarGz(tarGz(file("package/Config.json", "1"), file("package/config.json", "2"))),
    {
      code: "TAR_INVALID"
    }
  );
});

test("a name that is also a folder of another entry is refused, whatever the case", () => {
  assert.throws(() => readTarGz(tarGz(file("p/a", "1"), file("p/a/b", "2"))), {
    code: "TAR_INVALID"
  });
  assert.throws(() => readTarGz(tarGz(file("p/A", "1"), file("p/a/B", "2"))), {
    code: "TAR_INVALID"
  });
  assert.equal(readTarGz(tarGz(file("p/a/b", "1"), file("p/a/c", "2"))).size, 2);
});

test("damaged archives are refused with a code", async () => {
  assert.throws(() => readTarGz(Buffer.from("not gzip")), { code: "TAR_INVALID" });
  await assert.rejects(readTarGzChecked(Buffer.from("not gzip")), { code: "TAR_INVALID" });
  const good = tarGz(file("package/a", "abc"));
  const tar = zlib.gunzipSync(good);
  const badSum = Buffer.from(tar);
  badSum[0] ^= 1;
  assert.throws(() => readTarGz(zlib.gzipSync(badSum)), { code: "TAR_INVALID" });
  assert.throws(() => readTarGz(zlib.gzipSync(tar.subarray(0, 513))), { code: "TAR_INVALID" });
  await assert.rejects(readTarGzChecked(zlib.gzipSync(badSum)), { code: "TAR_INVALID" });
  const badNumber = Buffer.from(tar);
  badNumber.write("zzzzzzz\0", 124);
  assert.throws(() => readTarGz(zlib.gzipSync(badNumber)), { code: "TAR_INVALID" });
});

// A header with its size field replaced (12 bytes) and the checksum written again.
function withSize(name, sizeField) {
  const block = header({ name });
  block.fill(0, 124, 136);
  block.write(sizeField, 124);
  block.fill(0x20, 148, 156);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return block;
}

test("a name filling its whole field and a blank size field are read", () => {
  const name = "package/" + "n".repeat(92);
  const read = readTarGz(tarGz(file(name, "full"), withSize("package/empty", "")));
  assert.equal(read.get("n".repeat(92)).toString(), "full");
  assert.equal(read.get("empty").length, 0);
});

test("a size that is not octal, or a PAX record without a length or a key, is damage", async () => {
  await refusedByBoth(tarGz(withSize("package/a", "12345678 9\0")), "size");
  for (const records of ["no length here\n", "nospace\n", "5 =x\n", "11 novalue\n"]) {
    const data = tarGz(
      entry({ name: "PaxHeader", type: "x" }, Buffer.from(records)),
      file("package/a", "a")
    );
    await refusedByBoth(data, records);
  }
});

test("both readers stop a gzip bomb and count files against the limit", async () => {
  const bomb = zlib.gzipSync(Buffer.alloc(8 * 1024 * 1024));
  assert.throws(() => readTarGz(bomb, { maxBytes: 1024 }), { code: "TAR_TOO_LARGE" });
  const many = tarGz(file("p/a", "1"), file("p/b", "2"), file("p/c", "3"));
  await assert.rejects(readTarGzChecked(many, { maxFiles: 2 }), { code: "TAR_TOO_LARGE" });
});

test("a stream that cannot be destroyed (Node 4) and fails after the limit is refused once", async (t) => {
  t.mock.method(zlib, "createGunzip", () => {
    const gunzip = new EventEmitter();
    gunzip.pause = () => {};
    gunzip.end = () => {
      gunzip.emit("data", Buffer.alloc(4096));
      gunzip.emit("error", new Error("invalid stored block lengths"));
    };
    return gunzip;
  });
  await assert.rejects(readTarGzChecked(Buffer.alloc(32), { maxBytes: 1, maxFiles: 1 }), {
    code: "TAR_TOO_LARGE"
  });
});
