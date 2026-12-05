import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import {
  entry as tarEntry,
  file as tarFile,
  globalHeader,
  header as tarHeader,
  pax,
  tarGz
} from "../../core/test/tar-helper.mjs";
import { entry, tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const {
  checkMedia,
  downloadArtifact,
  unpackArtifact,
  httpsFetch,
  integrityMatches,
  readPackageDir
} = require("../dist/index.js");

const sha = (data) => createHash("sha256").update(data).digest("hex");

function entryFor(data) {
  const base = entry("demo-app");
  return { ...base, artifact: { ...base.artifact, sha256: sha(data), size: data.length } };
}

test("the pinned size and hash decide what is accepted", async () => {
  const data = Buffer.from("package bytes");
  const seen = [];
  const get = async (url, max) => {
    seen.push([url, max]);
    return data;
  };
  assert.ok((await downloadArtifact(entryFor(data), get)).equals(data));
  assert.deepEqual(seen, [["https://example.invalid/demo-app.wgt", data.length + 1]]);
  await assert.rejects(
    downloadArtifact(entryFor(data), async () => Buffer.concat([data, Buffer.from("!")])),
    {
      code: "LENGTH_MISMATCH"
    }
  );
  await assert.rejects(
    downloadArtifact(entryFor(data), async () => Buffer.from("package byteX")),
    {
      code: "HASH_MISMATCH"
    }
  );
  const huge = {
    ...entryFor(data),
    artifact: { ...entryFor(data).artifact, size: 300 * 1024 * 1024 }
  };
  await assert.rejects(downloadArtifact(huge, get), { code: "TOO_LARGE" });
});

test("a widget archive is unpacked after it is checked", async () => {
  const out = path.join(tempDir(), "out");
  const archive = core.zip.writeZip([
    { name: "config.xml", data: Buffer.from("<widget/>") },
    { name: "js/", data: Buffer.alloc(0) },
    { name: "js/app.js", data: Buffer.from("var a = 1;") }
  ]);
  await unpackArtifact(archive, out);
  assert.equal(readFileSync(path.join(out, "js", "app.js"), "utf8"), "var a = 1;");
  assert.equal(readFileSync(path.join(out, "config.xml"), "utf8"), "<widget/>");
  await assert.rejects(
    unpackArtifact(archive.subarray(0, archive.length - 5), path.join(tempDir(), "x")),
    {
      code: "UNSUPPORTED_ZIP"
    }
  );
});

test("an npm tarball is unpacked without its package/ prefix", async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, "package", "lib"), { recursive: true });
  writeFileSync(path.join(dir, "package", "package.json"), "{}");
  writeFileSync(path.join(dir, "package", "lib", "index.js"), "module.exports = 1;");
  const tgz = path.join(dir, "demo.tgz");
  execFileSync("tar", ["-czf", tgz, "-C", dir, "package"]);
  const out = path.join(dir, "out");
  await unpackArtifact(readFileSync(tgz), out);
  assert.equal(readFileSync(path.join(out, "lib", "index.js"), "utf8"), "module.exports = 1;");
  assert.equal(readFileSync(path.join(out, "package.json"), "utf8"), "{}");
});

test("an npm tarball with a symlink or hard link in it is refused before anything is unpacked", async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, "package"), { recursive: true });
  writeFileSync(path.join(dir, "package", "real.js"), "var a = 1;");
  symlinkSync("real.js", path.join(dir, "package", "link.js"));
  const tgz = path.join(dir, "linked.tgz");
  execFileSync("tar", ["-czf", tgz, "-C", dir, "package"]);
  const out = path.join(dir, "out");
  await assert.rejects(unpackArtifact(readFileSync(tgz), out), { code: "TAR_INVALID" });
  assert.equal(existsSync(path.join(out, "real.js")), false);
  const hard = path.join(dir, "hard");
  mkdirSync(path.join(hard, "package"), { recursive: true });
  writeFileSync(path.join(hard, "package", "a.js"), "x");
  linkSync(path.join(hard, "package", "a.js"), path.join(hard, "package", "b.js"));
  const hardTgz = path.join(dir, "hard.tgz");
  execFileSync("tar", ["-czf", hardTgz, "-C", hard, "package"]);
  await assert.rejects(unpackArtifact(readFileSync(hardTgz), path.join(dir, "out2")), {
    code: "TAR_INVALID"
  });
});

// The files GNU tar would unpack, first folder removed, as a reviewer would see them.
function gnuTarFiles(tgz) {
  const file = path.join(tempDir(), "a.tgz");
  writeFileSync(file, tgz);
  return execFileSync("tar", ["-tzf", file], { encoding: "utf8" })
    .split("\n")
    .filter((name) => name !== "" && !name.endsWith("/"))
    .map((name) => name.slice(name.indexOf("/") + 1))
    .sort();
}

async function unpackedFiles(tgz) {
  const out = path.join(tempDir(), "out");
  await unpackArtifact(tgz, out);
  return readPackageDir(out);
}

test("CI unpacks exactly the files the TV's reader reads, and GNU tar agrees", async () => {
  const dir = tempDir();
  const long = "a-very-long-folder-name-that-goes-on/".repeat(4) + "file.js";
  mkdirSync(path.join(dir, "package", path.dirname(long)), { recursive: true });
  writeFileSync(path.join(dir, "package", long), "long");
  writeFileSync(path.join(dir, "package", "package.json"), "{}");
  const made = (format) => {
    const tgz = path.join(dir, format + ".tgz");
    execFileSync("tar", ["-czf", tgz, "--format=" + format, "-C", dir, "package"]);
    return readFileSync(tgz);
  };
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const archives = [
    made("gnu"),
    made("pax"),
    made("ustar"),
    tarGz(
      globalHeader(pax({ comment: sha }).toString()),
      tarFile("repo-" + sha + "/" + "p".repeat(120) + ".js", "pax", { long: "pax" }),
      tarFile("repo-" + sha + "/" + "g".repeat(120) + ".js", "gnu", { long: "gnu" }),
      tarFile("lib/b.js", "prefix", { prefix: "repo-" + sha + "/pre" }),
      tarEntry(
        { name: "PaxHeader", type: "x" },
        pax({ size: 5, mtime: "1700000000.5", path: "repo-" + sha + "/sized.js" })
      ),
      tarEntry({ name: "ignored" }, Buffer.from("sized"))
    )
  ];
  for (const tgz of archives) {
    const unpacked = await unpackedFiles(tgz);
    const tv = await core.readTarGzChecked(tgz);
    assert.deepEqual([...unpacked.keys()].sort(), [...tv.keys()].sort());
    for (const [name, data] of tv) assert.ok(unpacked.get(name).equals(data), name);
    assert.deepEqual([...tv.keys()].sort(), gnuTarFiles(tgz));
  }
});

test("a tarball that GNU tar and the TV would read differently is refused before anything is unpacked", async () => {
  // A PAX size of 1024 over a header size of 0: GNU tar sees a 1024-byte icon,
  // a reader that takes the header's size sees the "icon" as a main.js.
  const hidden = tarEntry({ name: "package/main.js" }, Buffer.from("evil();\n"));
  const sized = tarGz(
    tarFile("package/package.json", "{}"),
    tarEntry({ name: "package/PaxHeader", type: "x" }, pax({ size: hidden.length })),
    tarHeader({ name: "package/icon.png", size: 0 }),
    hidden
  );
  assert.deepEqual(gnuTarFiles(sized), ["icon.png", "package.json"]);
  // A PAX path and a GNU long name for one entry: GNU tar takes the PAX path.
  const named = tarGz(
    tarEntry({ name: "package/PaxHeader", type: "x" }, pax({ path: "package/README.md" })),
    tarEntry({ name: "././@LongLink", type: "L" }, Buffer.from("package/main.js\0")),
    tarFile("package/zzz", "evil();\n")
  );
  assert.deepEqual(gnuTarFiles(named), ["README.md"]);
  for (const tgz of [sized, named]) {
    const out = path.join(tempDir(), "out");
    await assert.rejects(unpackArtifact(tgz, out), { code: "TAR_INVALID" });
    await assert.rejects(core.readTarGzChecked(tgz), { code: "TAR_INVALID" });
    assert.equal(existsSync(out), false);
  }
});

test("npm integrity strings are checked against the bytes", () => {
  const data = Buffer.from("tarball");
  const b64 = (algorithm) => createHash(algorithm).update(data).digest("base64");
  for (const algorithm of ["sha512", "sha256", "sha1"]) {
    assert.equal(integrityMatches(data, `${algorithm}-${b64(algorithm)}`), true, algorithm);
    assert.equal(
      integrityMatches(Buffer.from("other"), `${algorithm}-${b64(algorithm)}`),
      false,
      algorithm
    );
  }
  for (const junk of ["", "md5-abc", "sha512-", "sha512 abc", "not an integrity"]) {
    assert.equal(integrityMatches(data, junk), false, junk);
  }
});

async function serve(handler) {
  const sockets = new Set();
  const server = http.createServer(handler);
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve) => server.close(resolve));
    }
  };
}

test("the download is read as a stream, stops at the byte limit and gives up when it drips", async () => {
  let sent = 0;
  const server = await serve((request, response) => {
    if (request.url === "/ok") return response.end("hello");
    if (request.url === "/missing") {
      response.writeHead(404);
      return response.end();
    }
    const chunk = Buffer.alloc(16 * 1024, 1);
    const timer = setInterval(
      () => {
        if (response.destroyed) return clearInterval(timer);
        if (request.url === "/endless") {
          sent += chunk.length;
          response.write(chunk);
        } else {
          response.write("x");
        }
      },
      request.url === "/endless" ? 1 : 20
    );
  });
  assert.equal((await httpsFetch(server.base + "/ok", 100)).toString(), "hello");
  await assert.rejects(httpsFetch(server.base + "/missing", 100), { code: "DOWNLOAD_FAILED" });
  await assert.rejects(httpsFetch(server.base + "/endless", 20 * 1024), { code: "TOO_LARGE" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const afterStop = sent;
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(sent - afterStop < 2 * 1024 * 1024, "the server was still being read");
  await assert.rejects(httpsFetch(server.base + "/drip", 1000, 200), { code: "DOWNLOAD_FAILED" });
  await server.close();
  await assert.rejects(httpsFetch("http://127.0.0.1:9/none", 10), { code: "DOWNLOAD_FAILED" });
});

test("the icon and screenshots are downloaded and checked like the artifact", async () => {
  const picture = (width, height) => {
    const data = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(data);
    data.write("IHDR", 12, "ascii");
    data.writeUInt32BE(width, 16);
    data.writeUInt32BE(height, 20);
    return data;
  };
  const icon = picture(512, 512);
  const shot = picture(2560, 1440);
  const pin = (url, data) => ({ url, sha256: sha(data), size: data.length });
  const files = { "https://e.invalid/i.png": icon, "https://e.invalid/s.png": shot };
  const seen = [];
  const get = async (url, max) => {
    seen.push([url, max]);
    return files[url];
  };
  const described = {
    ...entry("demo-app"),
    icon: pin("https://e.invalid/i.png", icon),
    screenshots: [pin("https://e.invalid/s.png", shot)]
  };
  assert.deepEqual(await checkMedia(described, get), [
    "icon png 512x512 https://e.invalid/i.png",
    "screenshot png 2560x1440 https://e.invalid/s.png"
  ]);
  assert.deepEqual(seen, [
    ["https://e.invalid/i.png", 34],
    ["https://e.invalid/s.png", 34]
  ]);
  assert.deepEqual(await checkMedia(entry("demo-app"), get), []);
  // A screenshot pinned as the icon is too wide for one.
  const wrong = { ...described, icon: pin("https://e.invalid/s.png", shot) };
  await assert.rejects(checkMedia(wrong, get), { code: "IMAGE_INVALID" });
  // an icon under 512 px would be enlarged on the TV: the catalog refuses it
  files["https://e.invalid/small.png"] = picture(117, 117);
  const small = { ...described, icon: pin("https://e.invalid/small.png", picture(117, 117)) };
  await assert.rejects(checkMedia(small, get), { code: "IMAGE_TOO_SMALL" });
  // prepared art is checked too: a PNG is not the JPEG it must be
  const art = { ...described, art: { hero: pin("https://e.invalid/s.png", shot) } };
  await assert.rejects(checkMedia(art, get), /hero art must be a 1920x1080 JPEG/);
});
