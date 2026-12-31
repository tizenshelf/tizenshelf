// Builds a small native app (.tpk) for the tests.
import { createRequire } from "node:module";
import zlib from "node:zlib";

const { zip } = createRequire(import.meta.url)("../dist/index.js");

const PRIVILEGE = "http://tizen.org/privilege/";

/** The first bytes of a library: a TV's 32-bit ARM code, unless told otherwise. */
export function elf({ bits = 32, machine = 40 } = {}) {
  const head = Buffer.alloc(64);
  head.write("\x7fELF", "latin1");
  head[4] = bits === 64 ? 2 : 1;
  head[5] = 1;
  head.writeUInt16LE(3, 16);
  head.writeUInt16LE(machine, 18);
  return head;
}

export function tpkManifest(app = {}) {
  const {
    pkg = "org.example.quiz",
    appId = pkg,
    version = "1.1.0",
    api = "7.0",
    exec = "Quiz.dll",
    attributes = 'type="dotnet"',
    label = "<label>Quiz</label>",
    inApp = "",
    inManifest = "",
    privileges = ["internet"]
  } = app;
  return `<?xml version="1.0" encoding="utf-8"?>
<manifest package="${pkg}" version="${version}" api-version="${api}" xmlns="http://tizen.org/ns/packages">
  <profile name="tv" />
  <ui-application appid="${appId}" exec="${exec}" ${attributes} multiple="false" nodisplay="false">
    ${label}
    <icon>quiz.png</icon>${inApp}
  </ui-application>${inManifest}
  <shortcut-list />
  <privileges>${privileges.map((name) => `<privilege>${name.includes(":") ? name : PRIVILEGE + name}</privilege>`).join("")}</privileges>
  <dependencies />
</manifest>`;
}

/** A compressed entry, with the file mode when one is given. */
export function packed(name, data, mode = 0o100644) {
  return {
    name,
    method: 8,
    crc32: zip.crc32(data),
    size: data.length,
    raw: zlib.deflateRawSync(data),
    versionMadeBy: 0x0314,
    externalAttributes: (mode << 16) >>> 0
  };
}

/** `files` go beside the app's own; one that is null leaves a file of its own out. */
export function makeTpk(app = {}, files = {}) {
  const all = {
    "tizen-manifest.xml": Buffer.from(tpkManifest(app)),
    "bin/Quiz.dll": Buffer.from("MZ not a real library"),
    "shared/res/quiz.png": Buffer.from("not a real picture"),
    ...files
  };
  return zip.writeZip(
    Object.keys(all)
      .filter((name) => all[name] !== null)
      .map((name) => (Buffer.isBuffer(all[name]) ? packed(name, all[name]) : all[name]))
  );
}
