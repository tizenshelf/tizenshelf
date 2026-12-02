// Facts read from `getduid` output and certificates: what a TV is, which TV a certificate is for and when it expires.
// Ported from the NuvioTVSmart fork (GPL-3.0).

// Distributor certificate requests list the TVs they are for as subject
// alternative names "URN:tizen:deviceid=<DUID>" (tizen.js
// samsungCertificateCreator), DER uniformResourceIdentifier: [6] IA5String,
// tag 0x86, short-form length. A certificate without them is not judged.
export function certificateDeviceIds(der: Buffer): string[] {
  const prefix = "URN:tizen:deviceid=";
  const text = der.toString("binary");
  const ids: string[] = [];
  let index = text.indexOf(prefix);
  while (index >= 2) {
    const length = der[index - 1];
    // The length covers at least the prefix, and the value ends inside the certificate.
    if (
      der[index - 2] === 0x86 &&
      length < 0x80 &&
      length >= prefix.length &&
      index - 1 + length < der.length
    ) {
      ids.push(text.slice(index + prefix.length, index + length));
    }
    index = text.indexOf(prefix, index + prefix.length);
  }
  return ids;
}

// The notAfter time of an X.509 certificate (DER) as a Date, or null
// when it cannot be read. Certificate > tbsCertificate > [0] version,
// serial, signature, issuer, validity { notBefore, notAfter }.
export function certificateNotAfter(der: Buffer): Date | null {
  function node(offset: number): { tag: number; start: number; end: number } | null {
    if (offset + 2 > der.length) return null;
    let length = der[offset + 1];
    let start = offset + 2;
    if (length & 0x80) {
      const bytes = length & 0x7f;
      if (bytes < 1 || bytes > 3 || start + bytes > der.length) return null;
      length = 0;
      for (let i = 0; i < bytes; i += 1) length = length * 256 + der[start + i];
      start += bytes;
    }
    return start + length > der.length
      ? null
      : { tag: der[offset], start: start, end: start + length };
  }
  const certificate = node(0);
  const tbs = certificate?.tag === 0x30 ? node(certificate.start) : null;
  if (tbs?.tag !== 0x30) return null;
  let field = node(tbs.start);
  if (field?.tag === 0xa0) field = node(field.end);
  for (let skip = 0; field && skip < 3; skip += 1) field = node(field.end);
  const notBefore = field?.tag === 0x30 ? node(field.start) : null;
  const notAfter = notBefore ? node(notBefore.end) : null;
  if (!notAfter || (notAfter.tag !== 0x17 && notAfter.tag !== 0x18)) return null;
  const text = der.toString("binary", notAfter.start, notAfter.end);
  const match = /^(\d{2}|\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/.exec(text);
  if (!match) return null;
  let year = Number(match[1]);
  // UTCTime: two-digit years 50-99 are 19xx (RFC 5280 4.1.2.5.1).
  if (match[1].length === 2) year += year >= 50 ? 1900 : 2000;
  return new Date(
    Date.UTC(
      year,
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6] || 0)
    )
  );
}

export function parseDuid(output: string): string | null {
  const lines = output
    .split(/\r?\n/)
    .map(function (line: string) {
      return line.trim();
    })
    .filter(Boolean);
  const duid = lines[lines.length - 1] || "";
  return /^[A-Za-z0-9_-]{6,}$/.test(duid) ? duid : null;
}
