// SPDX-License-Identifier: GPL-3.0-only
// Reads .tar.gz packages: npm and GitHub tarballs, ustar plus GNU and PAX long names.

// Only regular files are read; directories are skipped, and a link or a device refuses the package. Every
// path loses its first segment (npm nests everything in package/, GitHub in
// <repo>-<sha>/) and must then follow the same rules as a zip entry name.
// readTarGz inflates in one go: use it on packages whose size and hash were
// checked first. readTarGzChecked bounds the inflated size on every runtime.
//
// This is the one tar reader: the TV installs what it reads, and the catalog's
// CI scans and reviews what it reads. Whatever it does not fully understand
// refuses the package instead of being skipped, so no other reader (GNU tar on
// a reviewer's machine, Node 4's or a newer Node's zlib) can find other files
// in the same bytes: PAX keywords beyond path, a size that must match the
// header's and pure metadata; more than one extended header for an entry;
// formats other than POSIX ustar and old GNU; data after the end marker; and a
// gzip file with more than one member.

import * as zlib from "zlib";
import { codedError } from "./errors";
import { isSafeEntryName } from "./zip";

export interface TarLimits {
  /** Regular files at most; default 5,000. */
  maxFiles?: number;
  /** Unpacked bytes at most, also bounding the inflated tar; default 64 MiB. */
  maxBytes?: number;
}

const BLOCK = 512;
const DEFAULT_MAX_FILES = 5000;
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;

function invalid(message: string): Error {
  return codedError("TAR_INVALID", message);
}

function tooLarge(message: string): Error {
  return codedError("TAR_TOO_LARGE", message);
}

function field(block: Buffer, start: number, length: number): string {
  const raw = block.slice(start, start + length);
  const end = raw.indexOf(0);
  return raw.toString("utf8", 0, end < 0 ? raw.length : end);
}

function octal(block: Buffer, start: number, length: number): number {
  const text = field(block, start, length).trim();
  if (text === "") return 0;
  if (!/^[0-7]+$/.test(text)) throw invalid("A tar header has a bad number");
  return parseInt(text, 8);
}

function isZero(block: Buffer): boolean {
  for (let i = 0; i < BLOCK; i += 1) if (block[i] !== 0) return false;
  return true;
}

function checksumOk(block: Buffer): boolean {
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) sum += i >= 148 && i < 156 ? 32 : block[i];
  return sum === octal(block, 148, 8);
}

// PAX keywords that only carry metadata no reader turns into files: times,
// owners, node-tar's device and inode numbers and git's commit comment.
const PAX_METADATA = /^(?:atime|ctime|mtime|uid|gid|uname|gname|dev|ino|nlink|comment)$/;

interface Pax {
  path?: string;
  size?: number;
}

// The "length key=value\n" records of a PAX header. A per-entry header may set
// the path and the size; any other keyword than metadata (linkpath, charset,
// GNU.sparse.*, vendor keys, or path and size in a global header) could make
// another reader see other files, so it refuses the package.
function paxRecords(data: Buffer, global: boolean): Pax {
  const found: Pax = {};
  const seen: Record<string, boolean> = Object.create(null) as Record<string, boolean>;
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    const digits = space < 0 ? "" : data.toString("utf8", offset, space);
    const end = offset + (/^[1-9][0-9]*$/.test(digits) ? parseInt(digits, 10) : 0);
    if (end <= space || end > data.length || data[end - 1] !== 0x0a)
      throw invalid("A PAX header is damaged");
    const record = data.toString("utf8", space + 1, end - 1);
    const equals = record.indexOf("=");
    if (equals <= 0) throw invalid("A PAX header is damaged");
    const key = record.slice(0, equals);
    const value = record.slice(equals + 1);
    if (seen[key]) throw invalid("A PAX header sets " + key.slice(0, 40) + " twice");
    seen[key] = true;
    if (!global && key === "path" && value !== "") found.path = value;
    else if (!global && key === "size" && /^[0-9]+$/.test(value)) found.size = parseInt(value, 10);
    else if (!PAX_METADATA.test(key))
      throw invalid(
        "The package uses a PAX keyword this reader does not read: " + key.slice(0, 40)
      );
    offset = end;
  }
  return found;
}

// A state machine over the 512-byte blocks: it reads best whole, next to the format it follows (and
// core takes no parser from outside: it has no runtime dependencies).
function parseTar(tar: Buffer, limits: TarLimits): Map<string, Buffer> {
  const maxFiles = limits.maxFiles ?? DEFAULT_MAX_FILES;
  const maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
  const files = new Map<string, Buffer>();
  // No prototype: a file called "constructor" is not already there.
  const lower: Record<string, boolean> = Object.create(null) as Record<string, boolean>;
  let total = 0;
  // What the extended header in front of the next entry says, if there is one.
  let longName: string | undefined;
  let pax: Pax | undefined;
  let offset = 0;
  for (;;) {
    if (offset + BLOCK > tar.length) throw invalid("The tar has no end marker");
    const block = tar.slice(offset, offset + BLOCK);
    if (isZero(block)) break;
    if (!checksumOk(block)) throw invalid("A tar header fails its checksum");
    // POSIX ustar has a name prefix at 345; old GNU keeps times there instead.
    const magic = block.toString("ascii", 257, 265);
    const ustar = magic.startsWith("ustar\0");
    if (!ustar && magic !== "ustar  \0") throw invalid("A tar header is neither ustar nor GNU");
    const size = octal(block, 124, 12);
    const type = String.fromCharCode(block[156]);
    const dataStart = offset + BLOCK;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.length) throw invalid("A tar entry is cut short");
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;
    const data = tar.slice(dataStart, dataEnd);
    if (type === "L" || type === "x" || type === "g") {
      // An L and an x (or two of either) in front of one entry could each name it,
      // and readers disagree on which one wins.
      if (longName !== undefined || pax !== undefined)
        throw invalid("A tar entry has more than one extended header");
      if (type === "L") longName = field(data, 0, data.length);
      else if (type === "x") pax = paxRecords(data, false);
      else paxRecords(data, true);
      continue;
    }
    if (pax?.size !== undefined && pax.size !== size)
      throw invalid("A tar entry's PAX size differs from its header's");
    if (type === "5") {
      // A folder: nothing to keep, and no data a reader could skip differently.
      if (size !== 0) throw invalid("A tar folder entry carries data");
      longName = undefined;
      pax = undefined;
      continue;
    }
    if (type !== "0" && type !== "\0") {
      // A link or a device could point anywhere once unpacked: the package is refused.
      throw invalid("The package holds a link or a special file (type " + type + ")");
    }
    const prefix = ustar ? field(block, 345, 155) : "";
    const name =
      pax?.path !== undefined
        ? pax.path
        : (longName ?? (prefix ? prefix + "/" + field(block, 0, 100) : field(block, 0, 100)));
    longName = undefined;
    pax = undefined;
    const slash = name.indexOf("/");
    const stripped = slash < 0 ? "" : name.slice(slash + 1);
    if (slash < 0 || name.startsWith("/") || !isSafeEntryName(stripped) || stripped.endsWith("/")) {
      throw invalid("A tar entry has an unsafe name: " + name);
    }
    const key = stripped.toLowerCase();
    if (lower[key]) throw invalid("A tar entry name appears twice: " + stripped);
    lower[key] = true;
    total += size;
    if (files.size + 1 > maxFiles) throw tooLarge("The package has too many files");
    if (total > maxBytes) throw tooLarge("The package is too large");
    files.set(stripped, data);
  }
  if (longName !== undefined || pax !== undefined)
    throw invalid("An extended tar header has no entry after it");
  // Only zeros may follow the end marker: nothing hides behind it.
  for (let i = offset; i < tar.length; i += 1) {
    if (tar[i] !== 0) throw invalid("Data follows the tar's end marker");
  }
  // A name that is also a folder of another entry would be a file and a folder at once.
  files.forEach(function (_data, name) {
    const parts = name.toLowerCase().split("/");
    for (let i = 1; i < parts.length; i += 1) {
      if (lower[parts.slice(0, i).join("/")]) {
        throw invalid("A tar entry name is also a folder of another entry: " + name);
      }
    }
  });
  return files;
}

// Node 4 inflates only the first member of a gzip file, a newer Node all of
// them. The trailer's size field must match what was inflated, so a second
// member (or bytes after the first) refuses the package on both.
function singleMember(gzip: Buffer, tar: Buffer): Buffer {
  if (gzip.length < 18 || gzip.readUInt32LE(gzip.length - 4) !== tar.length % 0x100000000)
    throw invalid("The package is not one gzip member");
  return tar;
}

function inflated(data: Buffer, maxBytes: number): Buffer {
  try {
    // maxOutputLength is honoured from Node 14.10; Node 4 inflates in full.
    return zlib.gunzipSync(data, { maxOutputLength: maxBytes + 1024 * 1024 });
  } catch (error) {
    if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE")
      throw tooLarge("The package is too large");
    throw invalid("The package is not a gzip file");
  }
}

/** The files of a .tar.gz, first folder removed. Trusted-size input only; see the header. */
export function readTarGz(data: Buffer, limits?: TarLimits): Map<string, Buffer> {
  const settings = limits ?? {};
  return parseTar(
    singleMember(data, inflated(data, settings.maxBytes ?? DEFAULT_MAX_BYTES)),
    settings
  );
}

/**
 * Like readTarGz, but the gzip stream is read as a stream and stopped as soon
 * as it produces more than the byte limit, on every runtime including Node 4.
 */
export function readTarGzChecked(data: Buffer, limits?: TarLimits): Promise<Map<string, Buffer>> {
  const settings = limits ?? {};
  const maxBytes = settings.maxBytes ?? DEFAULT_MAX_BYTES;
  // A tar adds headers and padding to the file bytes: allow 1 KiB per file.
  const ceiling = maxBytes + (settings.maxFiles ?? DEFAULT_MAX_FILES) * 1024 + 2 * BLOCK;
  return new Promise<Map<string, Buffer>>(function (resolve, reject) {
    const gunzip = zlib.createGunzip();
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    function finish(error: Error | null): void {
      if (done) return;
      done = true;
      if (error) {
        gunzip.removeAllListeners("data");
        gunzip.removeAllListeners("end");
        gunzip.on("error", function () {
          // Already refused.
        });
        gunzip.pause();
        const destroyable = gunzip as { destroy?: () => void };
        if (typeof destroyable.destroy === "function") destroyable.destroy();
        reject(error);
        return;
      }
      try {
        resolve(parseTar(singleMember(data, Buffer.concat(chunks)), settings));
      } catch (parseError) {
        /* c8 ignore next -- parseTar throws only Errors; the fallback satisfies the reject type rule */
        reject(parseError instanceof Error ? parseError : invalid("The tar is damaged"));
      }
    }
    gunzip.on("data", function (chunk: Buffer) {
      size += chunk.length;
      if (size > ceiling) {
        finish(tooLarge("The package is too large"));
        return;
      }
      chunks.push(chunk);
    });
    gunzip.on("error", function () {
      finish(invalid("The package is not a gzip file"));
    });
    gunzip.on("end", function () {
      finish(null);
    });
    gunzip.end(data);
  });
}
