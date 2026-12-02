// Buffer helpers for every runtime the Tizen Web Service has: Node 4.4.3 has no Buffer.alloc.
// Ported from the NuvioTVSmart fork (GPL-3.0).

// Node 4.4's Buffer.from is TypedArray.from, so only Buffer.alloc tells the runtimes apart.
// The legacy constructor is reached through a cast: newer typings mark it deprecated.
const hasModernBuffer = typeof Buffer.alloc === "function";
const LegacyBuffer = Buffer as unknown as new (
  value: number | string | number[],
  encoding?: string
) => Buffer;

export function alloc(size: number): Buffer {
  if (hasModernBuffer) return Buffer.alloc(size);
  const buffer: Buffer = new LegacyBuffer(size);
  buffer.fill(0);
  return buffer;
}

export function fromString(text: string, encoding?: string): Buffer {
  const enc = encoding || "utf8";
  return hasModernBuffer ? Buffer.from(text, enc as BufferEncoding) : new LegacyBuffer(text, enc);
}

export function fromBytes(bytes: number[]): Buffer {
  return hasModernBuffer ? Buffer.from(bytes) : new LegacyBuffer(bytes);
}
