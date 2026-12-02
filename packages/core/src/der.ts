// The few DER encoders a certificate signing request (and a test certificate) needs.
// Ported from the NuvioTVSmart fork (GPL-3.0).

import * as buffers from "./buffers";

function encodeLength(length: number): Buffer {
  if (length < 0x80) return buffers.fromBytes([length]);
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest & 0xff);
  return buffers.fromBytes([0x80 | bytes.length].concat(bytes));
}

export function tlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([buffers.fromBytes([tag]), encodeLength(content.length), content]);
}

export function sequence(items: Buffer[]): Buffer {
  return tlv(0x30, Buffer.concat(items));
}

export function set(items: Buffer[]): Buffer {
  return tlv(0x31, Buffer.concat(items));
}

// Non-negative integers small enough for a JavaScript number.
export function integer(value: number): Buffer {
  const bytes: number[] = [];
  for (let rest = value; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest & 0xff);
  if (!bytes.length || bytes[0] & 0x80) bytes.unshift(0);
  return tlv(0x02, buffers.fromBytes(bytes));
}

export function objectIdentifier(dotted: string): Buffer {
  const parts = dotted.split(".").map(Number);
  let bytes = [parts[0] * 40 + parts[1]];
  parts.slice(2).forEach(function (part) {
    const chunk = [part & 0x7f];
    for (let rest = Math.floor(part / 128); rest > 0; rest = Math.floor(rest / 128)) {
      chunk.unshift((rest & 0x7f) | 0x80);
    }
    bytes = bytes.concat(chunk);
  });
  return tlv(0x06, buffers.fromBytes(bytes));
}

export function printableString(text: string): Buffer {
  return tlv(0x13, buffers.fromString(text));
}

export function ia5String(text: string): Buffer {
  return tlv(0x16, buffers.fromString(text));
}

export function nullValue(): Buffer {
  return buffers.fromBytes([0x05, 0x00]);
}

export function bitString(bytes: Buffer): Buffer {
  return tlv(0x03, Buffer.concat([buffers.fromBytes([0]), bytes]));
}

export function octetString(bytes: Buffer): Buffer {
  return tlv(0x04, bytes);
}

// [n] tagged content: constructed for structures, primitive for strings.
export function contextTag(number: number, content: Buffer, constructed?: boolean): Buffer {
  return tlv((constructed ? 0xa0 : 0x80) | number, content);
}
