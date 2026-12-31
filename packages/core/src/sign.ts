// Signs a widget for a Samsung TV: an author signature, then a distributor signature, both XML-DSig with SHA-512.
// Ported from the NuvioTVSmart fork (GPL-3.0).

// The same two signatures NuvioTVSmart-Installer (src/vendor/tizen-js/src/packageSigner.js)
// writes: an author signature over every file, then a distributor signature
// over author-signature.xml and every file, both XML-DSig with SHA-512 digests
// and RSA-SHA512. The XML is built as fixed text, so the canonical SignedInfo
// is that text with the XML-DSig namespace on its root; the tests pin the
// output to the installer's byte for byte.

import * as crypto from "crypto";
import * as buffers from "./buffers";
import { SigningIdentity, SigningKey } from "./pkcs12";
import * as zip from "./zip";

interface NamedData {
  name: string;
  data: Buffer;
}

const AUTHOR_SIGNATURE = "author-signature.xml";
const DISTRIBUTOR_SIGNATURE = "signature1.xml";
const XMLDSIG_NAMESPACE = "http://www.w3.org/2000/09/xmldsig#";
// Digests of the fixed <Object Id="prop"> blocks below, as Samsung's tools
// write them.
const PROP_DIGESTS: Record<string, string> = {
  AuthorSignature:
    "aXbSAVgmAz0GsBUeZ1UmNDRrxkWhDUVGb45dZcNRq429wX3X+x6kaXT3NdNDTSNVTU+ypkysPMGvQY10fG1EWQ==",
  DistributorSignature:
    "/r5npk2VVA46QFJnejgONBEh4BWtjrtu9x/IFeLksjWyGmB/cMWKSJWQl7aU3YRQRZ3AesG8gF7qGyvKX9Snig=="
};

function isSignatureFile(name: string): boolean {
  return name === AUTHOR_SIGNATURE || /^signature\d+\.xml$/.test(name);
}

function wrap76(text: string): string {
  return text.replace(/(.{76})/g, "$1\n");
}

function reference(uri: string, digestBase64: string): string {
  const transforms =
    uri === "#prop"
      ? "<Transforms>\n" +
        '<Transform Algorithm="http://www.w3.org/2006/12/xml-c14n11"></Transform>\n' +
        "</Transforms>\n"
      : "";
  return (
    '<Reference URI="' +
    uri +
    '">\n' +
    transforms +
    '<DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha512"></DigestMethod>\n' +
    "<DigestValue>" +
    wrap76(digestBase64) +
    "</DigestValue>\n" +
    "</Reference>\n"
  );
}

interface Digested {
  name: string;
  /** SHA-512, base64. */
  digest: string;
}

function digestOf(file: NamedData): Digested {
  return {
    name: file.name,
    digest: crypto.createHash("sha512").update(file.data).digest("base64")
  };
}

function signatureXml(
  id: "AuthorSignature" | "DistributorSignature",
  files: Digested[],
  signer: SigningKey
): string {
  let references = files
    .map(function (file: Digested) {
      return reference(encodeURIComponent(file.name), file.digest);
    })
    .join("");
  references += reference("#prop", PROP_DIGESTS[id]);

  const signedInfo =
    "<SignedInfo>\n" +
    '<CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></CanonicalizationMethod>\n' +
    '<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha512"></SignatureMethod>\n' +
    references +
    "</SignedInfo>";
  const canonical = signedInfo.replace(
    "<SignedInfo>",
    '<SignedInfo xmlns="' + XMLDSIG_NAMESPACE + '">'
  );
  const signatureValue = crypto
    .createSign("RSA-SHA512")
    .update(canonical)
    .sign(signer.keyPem, "base64");

  let keyInfo = "<KeyInfo>\n<X509Data>";
  signer.chain.forEach(function (der: Buffer) {
    keyInfo += "\n<X509Certificate>\n" + wrap76(der.toString("base64")) + "\n</X509Certificate>";
  });
  keyInfo += "\n</X509Data>\n</KeyInfo>\n";

  const role = id === "AuthorSignature" ? "author" : "distributor";
  return (
    '<Signature xmlns="' +
    XMLDSIG_NAMESPACE +
    '" Id="' +
    id +
    '">\n' +
    signedInfo +
    "\n<SignatureValue>\n" +
    wrap76(signatureValue) +
    "\n</SignatureValue>\n" +
    keyInfo +
    '<Object Id="prop">' +
    '<SignatureProperties xmlns:dsp="http://www.w3.org/2009/xmldsig-properties">' +
    '<SignatureProperty Id="profile" Target="#' +
    id +
    '">' +
    '<dsp:Profile URI="http://www.w3.org/ns/widgets-digsig#profile"></dsp:Profile>' +
    "</SignatureProperty>" +
    '<SignatureProperty Id="role" Target="#' +
    id +
    '">' +
    '<dsp:Role URI="http://www.w3.org/ns/widgets-digsig#role-' +
    role +
    '"></dsp:Role>' +
    "</SignatureProperty>" +
    '<SignatureProperty Id="identifier" Target="#' +
    id +
    '">' +
    "<dsp:Identifier></dsp:Identifier></SignatureProperty></SignatureProperties></Object>\n" +
    "</Signature>\n"
  );
}

/**
 * Signs a widget archive; any signature files it already has are replaced.
 * Trusted input only: it inflates every entry, so call `zip.checkArchive` on
 * a downloaded archive first, or use `signCheckedWgt`.
 */
export function signWgt(zipBuffer: Buffer, identity: SigningIdentity): Buffer {
  const kept = zip.readZip(zipBuffer).filter(function (entry: zip.ZipEntry) {
    return !isSignatureFile(entry.name);
  });
  // (one file unpacked at a time: a TV cannot hold a large app whole)
  const digests = kept
    .filter(function (entry: zip.ZipEntry) {
      return !entry.directory;
    })
    .map(function (entry: zip.ZipEntry) {
      return digestOf({ name: entry.name, data: zip.inflateEntry(entry) });
    });
  return zip.writeZip(signatures(digests, identity).concat(kept));
}

// The two signature files, distributor first, as they lead the archive. Each file is hashed once:
// the distributor signature lists the same digests as the author's, plus the author signature's.
function signatures(digests: Digested[], identity: SigningIdentity): zip.ZipInput[] {
  const author = buffers.fromString(signatureXml("AuthorSignature", digests, identity.author));
  const distributor = buffers.fromString(
    signatureXml(
      "DistributorSignature",
      [digestOf({ name: AUTHOR_SIGNATURE, data: author })].concat(digests),
      identity.distributor
    )
  );
  return [
    { name: DISTRIBUTOR_SIGNATURE, data: distributor },
    { name: AUTHOR_SIGNATURE, data: author }
  ];
}

/**
 * Signs files the caller built itself (a packed app, in memory, in archive order): the same archive
 * as `signWgt(writeZip(files))`, without writing, reading back and unpacking an archive first.
 * Trusted input only, like `signWgt`.
 */
export function signFiles(files: Map<string, Buffer>, identity: SigningIdentity): Buffer {
  const all: NamedData[] = [];
  files.forEach(function (data, name) {
    if (!isSignatureFile(name)) all.push({ name: name, data: data });
  });
  const digested = all.filter(function (file) {
    return !file.name.endsWith("/");
  });
  return zip.writeZip(signatures(digested.map(digestOf), identity).concat(all));
}

/** `zip.checkArchive` (rejects bombs and damaged entries), then `signWgt`. */
export function signCheckedWgt(zipBuffer: Buffer, identity: SigningIdentity): Promise<Buffer> {
  return zip.checkArchive(zipBuffer).then(function () {
    return signWgt(zipBuffer, identity);
  });
}
