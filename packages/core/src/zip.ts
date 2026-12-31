// Minimal ZIP reader and writer for widget packages; existing entries are copied as packed bytes.
// Ported from the NuvioTVSmart fork (GPL-3.0).

// New entries are stored uncompressed, so re-signing a package never recompresses it.

import * as zlib from "zlib";
import * as buffers from "./buffers";
import { CodedError, codedError } from "./errors";

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_SIGNATURE = 0x06054b50;
const END_OF_CENTRAL_MIN_BYTES = 22;
const MAX_COMMENT_BYTES = 0xffff;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_DATA_DESCRIPTOR = 0x0008;
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
// 1980-01-01 00:00, the DOS epoch: entries added here get a fixed time so the
// same input always produces the same package.
const DOS_DATE_EPOCH = 0x0021;
const DOS_TIME_EPOCH = 0;
// These bounds keep a damaged or hostile package from taking the service's
// memory: each entry, and all of them together, may declare at most this much
// unpacked data.
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 200 * 1024 * 1024;
const HEAD_BYTES = 64;

export interface ZipEntry {
  name: string;
  flags: number;
  method: number;
  modTime: number;
  modDate: number;
  crc32: number;
  versionMadeBy: number;
  externalAttributes: number;
  directory: boolean;
  compressedSize: number;
  size: number;
  /** The entry's packed bytes, exactly as stored in the archive. */
  raw: Buffer;
}

/** New content for writeZip: stored uncompressed with a fixed time. */
export interface ZipNewEntry {
  name: string;
  data: Buffer;
}

/** An entry read earlier (or built the same way): its packed `raw` bytes are copied. */
export type ZipPackedEntry = Pick<ZipEntry, "name" | "method" | "crc32" | "size" | "raw"> &
  Partial<ZipEntry>;

export type ZipInput = ZipNewEntry | ZipPackedEntry;

function zipError(message: string): CodedError {
  return codedError("UNSUPPORTED_ZIP", message);
}

let crcTables: Int32Array | null = null;

// Eight 256-entry tables: table k maps a byte to its CRC after k more zero bytes, so the loop below
// takes eight bytes per step (slicing-by-8; about five times faster than a byte at a time, which
// counts on a TV's ARM core for a package of some megabytes).
function makeCrcTables(): Int32Array {
  const tables = new Int32Array(256 * 8);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tables[n] = c;
  }
  for (let n = 0; n < 256; n += 1) {
    let c = tables[n];
    for (let k = 1; k < 8; k += 1) {
      c = tables[c & 0xff] ^ (c >>> 8);
      tables[k * 256 + n] = c;
    }
  }
  return tables;
}

// crc32(more, crc32(first)) continues a checksum over a stream.
export function crc32(buffer: Buffer, previous?: number): number {
  if (!crcTables) crcTables = makeCrcTables();
  const t = crcTables;
  let crc = ~(previous ?? 0);
  const length = buffer.length;
  const whole = length - (length % 8);
  let i = 0;
  for (; i < whole; i += 8) {
    const low =
      crc ^ (buffer[i] | (buffer[i + 1] << 8) | (buffer[i + 2] << 16) | (buffer[i + 3] << 24));
    crc =
      t[1792 + (low & 0xff)] ^
      t[1536 + ((low >>> 8) & 0xff)] ^
      t[1280 + ((low >>> 16) & 0xff)] ^
      t[1024 + (low >>> 24)] ^
      t[768 + buffer[i + 4]] ^
      t[512 + buffer[i + 5]] ^
      t[256 + buffer[i + 6]] ^
      t[buffer[i + 7]];
  }
  for (; i < length; i += 1) crc = t[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}

function findEndOfCentralDirectory(buffer: Buffer): number {
  const lowest = Math.max(0, buffer.length - END_OF_CENTRAL_MIN_BYTES - MAX_COMMENT_BYTES);
  for (let offset = buffer.length - END_OF_CENTRAL_MIN_BYTES; offset >= lowest; offset -= 1) {
    if (buffer.readUInt32LE(offset) === END_OF_CENTRAL_SIGNATURE) return offset;
  }
  throw zipError("The package is not a ZIP archive");
}

/** Every error out of the reader or the writer is coded UNSUPPORTED_ZIP. */
function asZipError(error: unknown): CodedError {
  // Node's own range errors carry a code too, so only ours count as coded.
  if (error instanceof Error && (error as CodedError).code === "UNSUPPORTED_ZIP") {
    return error as CodedError;
  }
  return zipError("The package is damaged");
}

// A name that means one thing everywhere: no NUL, drive letter, backslash,
// leading slash, or empty, "." and ".." segment (a trailing slash marks a directory).
export function isSafeEntryName(name: string): boolean {
  if (!name || name.includes("\0") || /^[A-Za-z]:/.test(name) || /^\/|\\/.test(name)) {
    return false;
  }
  const segments = (name.endsWith("/") ? name.slice(0, -1) : name).split("/");
  return segments.every(function (segment) {
    return segment !== "" && segment !== "." && segment !== "..";
  });
}

export function readZip(buffer: Buffer): ZipEntry[] {
  try {
    return readEntries(buffer);
  } catch (error) {
    throw asZipError(error);
  }
}

function readEntries(buffer: Buffer): ZipEntry[] {
  if (buffer.length < END_OF_CENTRAL_MIN_BYTES) {
    throw zipError("The package is not a ZIP archive");
  }
  const end = findEndOfCentralDirectory(buffer);
  const entryCount = buffer.readUInt16LE(end + 10);
  const centralSize = buffer.readUInt32LE(end + 12);
  const centralOffset = buffer.readUInt32LE(end + 16);
  if (
    entryCount === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff ||
    centralOffset + centralSize > end
  ) {
    throw zipError("ZIP64 packages are not supported");
  }

  const entries: ZipEntry[] = [];
  const names: Record<string, boolean> = {};
  let totalSize = 0;
  let offset = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (buffer.readUInt32LE(offset) !== CENTRAL_HEADER_SIGNATURE) {
      throw zipError("The ZIP central directory is damaged");
    }
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const size = buffer.readUInt32LE(offset + 24);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    if (flags & FLAG_ENCRYPTED) throw zipError("Encrypted ZIP entries are not supported");
    if (method !== METHOD_STORE && method !== METHOD_DEFLATE) {
      throw zipError("ZIP compression method " + String(method) + " is not supported");
    }
    if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      throw zipError("ZIP64 packages are not supported");
    }
    if (buffer.readUInt32LE(localOffset) !== LOCAL_HEADER_SIGNATURE) {
      throw zipError("A ZIP local header is damaged");
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    // One meaning per name: the TV's installer may read another entry than
    // the one checked here when a name repeats or differs between headers,
    // and a name must stay inside the package.
    if (
      localNameLength !== nameLength ||
      buffer.toString("utf8", localOffset + 30, localOffset + 30 + localNameLength) !== name
    ) {
      throw zipError("A ZIP entry has two names");
    }
    // Names that differ only by case are one name on a case-insensitive installer.
    const key = name.toLowerCase();
    if (!isSafeEntryName(name) || Object.prototype.hasOwnProperty.call(names, key)) {
      throw zipError("A ZIP entry name is unsafe");
    }
    names[key] = true;
    totalSize += size;
    if (size > MAX_ENTRY_BYTES || totalSize > MAX_TOTAL_BYTES) {
      throw zipError("The package is too large");
    }
    if (dataStart + compressedSize > buffer.length) {
      throw zipError("A ZIP entry is cut short");
    }
    entries.push({
      name: name,
      flags: flags,
      method: method,
      modTime: buffer.readUInt16LE(offset + 12),
      modDate: buffer.readUInt16LE(offset + 14),
      crc32: buffer.readUInt32LE(offset + 16),
      versionMadeBy: buffer.readUInt16LE(offset + 4),
      externalAttributes: buffer.readUInt32LE(offset + 38),
      directory: name.endsWith("/"),
      compressedSize: compressedSize,
      size: size,
      raw: buffer.slice(dataStart, dataStart + compressedSize)
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/**
 * The entry's bytes. Trusted input only: call `checkArchive` on the archive
 * first. maxOutputLength stops a runtime that knows it (Node 14.10 and later)
 * at the declared size, but Node 4 inflates a ZIP bomb in full.
 */
export function inflateEntry(entry: ZipEntry): Buffer {
  let data: Buffer;
  try {
    data =
      entry.method === METHOD_STORE
        ? entry.raw
        : zlib.inflateRawSync(entry.raw, { maxOutputLength: Math.max(1, entry.size) });
  } catch {
    throw zipError("A ZIP entry is damaged");
  }
  if (data.length !== entry.size) throw zipError("A ZIP entry is damaged");
  return data;
}

// Unpacks every entry once as a stream, keeping only a checksum, and rejects
// unless each entry unpacks to exactly its declared size and CRC. A package
// that unpacks to more than it declares (a ZIP bomb) is refused without
// holding its output, also on Node 4, so the synchronous inflateEntry() calls
// afterwards (verify, sign) stay within MAX_TOTAL_BYTES. onFile gets each file's
// first bytes (HEAD_BYTES, or the whole of a shorter one) and must not throw.
export function checkArchive(
  buffer: Buffer,
  onFile?: (entry: ZipEntry, head: Buffer) => void
): Promise<void> {
  return new Promise<void>(function (resolve, reject) {
    let entries: ZipEntry[];
    try {
      entries = readZip(buffer);
    } catch (error) {
      reject(asZipError(error));
      return;
    }
    let index = 0;
    function damaged(): CodedError {
      return zipError("A ZIP entry is damaged");
    }
    function next(): void {
      while (index < entries.length && entries[index].method === METHOD_STORE) {
        const stored = entries[index];
        index += 1;
        if (stored.raw.length !== stored.size || crc32(stored.raw) !== stored.crc32) {
          reject(damaged());
          return;
        }
        onFile?.(stored, stored.raw.slice(0, HEAD_BYTES));
      }
      if (index >= entries.length) {
        resolve();
        return;
      }
      const entry = entries[index];
      index += 1;
      const inflater = zlib.createInflateRaw();
      let size = 0;
      let crc = 0;
      let head = buffers.alloc(0);
      let done = false;
      function finish(error: Error | null): void {
        if (done) return;
        done = true;
        if (!error) {
          onFile?.(entry, head);
          next();
          return;
        }
        inflater.removeAllListeners("data");
        inflater.removeAllListeners("end");
        inflater.on("error", function () {
          // The entry is already refused; late errors are ignored.
        });
        // Stop reading, so the stream stalls at its small buffer. destroy()
        // frees it at once where it exists; Node 4 aborts the process when
        // close() meets a write in flight, so there the stream is left to
        // the garbage collector.
        inflater.pause();
        const destroyable = inflater as { destroy?: () => void };
        if (typeof destroyable.destroy === "function") destroyable.destroy();
        reject(error);
      }
      inflater.on("data", function (chunk: Buffer) {
        size += chunk.length;
        if (size > entry.size) {
          finish(zipError("A ZIP entry unpacks to more than it declares"));
          return;
        }
        crc = crc32(chunk, crc);
        if (head.length < HEAD_BYTES) {
          head = Buffer.concat([head, chunk.slice(0, HEAD_BYTES - head.length)]);
        }
      });
      inflater.on("error", function () {
        finish(damaged());
      });
      inflater.on("end", function () {
        finish(size === entry.size && crc === entry.crc32 ? null : damaged());
      });
      inflater.end(entry.raw);
    }
    next();
  });
}

interface NormalizedEntry {
  name: string;
  flags: number;
  method: number;
  modTime: number;
  modDate: number;
  crc32: number;
  versionMadeBy: number;
  externalAttributes: number;
  compressedSize: number;
  size: number;
  raw: Buffer;
}

function normalizeEntry(entry: ZipInput): NormalizedEntry {
  if ("data" in entry) {
    return {
      name: entry.name,
      flags: FLAG_UTF8,
      method: METHOD_STORE,
      modTime: DOS_TIME_EPOCH,
      modDate: DOS_DATE_EPOCH,
      crc32: crc32(entry.data),
      versionMadeBy: 20,
      externalAttributes: 0,
      compressedSize: entry.data.length,
      size: entry.data.length,
      raw: entry.data
    };
  }
  return {
    name: entry.name,
    // Sizes and CRC are written in the local header, so a data descriptor
    // would only repeat them.
    flags: (entry.flags ?? 0) & ~FLAG_DATA_DESCRIPTOR,
    method: entry.method,
    modTime: entry.modTime ?? DOS_TIME_EPOCH,
    modDate: entry.modDate ?? DOS_DATE_EPOCH,
    crc32: entry.crc32,
    versionMadeBy: entry.versionMadeBy ?? 20,
    externalAttributes: entry.externalAttributes ?? 0,
    compressedSize: entry.raw.length,
    size: entry.size,
    raw: entry.raw
  };
}

const MAX_ZIP_VALUE = 0xfffffffe;

export function writeZip(inputEntries: ZipInput[]): Buffer {
  // ZIP64 is not written: counts and offsets that do not fit would wrap.
  if (inputEntries.length > 0xfffe) throw zipError("Too many entries for a ZIP archive");
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  inputEntries.map(normalizeEntry).forEach(function (entry) {
    const name = buffers.fromString(entry.name);
    const local = buffers.alloc(30);
    local.writeUInt32LE(LOCAL_HEADER_SIGNATURE, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.flags, 6);
    local.writeUInt16LE(entry.method, 8);
    local.writeUInt16LE(entry.modTime, 10);
    local.writeUInt16LE(entry.modDate, 12);
    local.writeUInt32LE(entry.crc32, 14);
    local.writeUInt32LE(entry.compressedSize, 18);
    local.writeUInt32LE(entry.size, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    const header = buffers.alloc(46);
    header.writeUInt32LE(CENTRAL_HEADER_SIGNATURE, 0);
    header.writeUInt16LE(entry.versionMadeBy, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(entry.flags, 8);
    header.writeUInt16LE(entry.method, 10);
    header.writeUInt16LE(entry.modTime, 12);
    header.writeUInt16LE(entry.modDate, 14);
    header.writeUInt32LE(entry.crc32, 16);
    header.writeUInt32LE(entry.compressedSize, 20);
    header.writeUInt32LE(entry.size, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(entry.externalAttributes, 38);
    header.writeUInt32LE(offset, 42);

    parts.push(local, name, entry.raw);
    central.push(header, name);
    offset += local.length + name.length + entry.raw.length;
    if (offset > MAX_ZIP_VALUE || entry.size > MAX_ZIP_VALUE) {
      throw zipError("The archive is too large to write without ZIP64");
    }
  });

  const centralBuffer = Buffer.concat(central);
  const end = buffers.alloc(END_OF_CENTRAL_MIN_BYTES);
  end.writeUInt32LE(END_OF_CENTRAL_SIGNATURE, 0);
  end.writeUInt16LE(inputEntries.length, 8);
  end.writeUInt16LE(inputEntries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  parts.push(centralBuffer, end);
  return Buffer.concat(parts);
}
