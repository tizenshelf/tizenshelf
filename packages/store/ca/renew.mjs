// Writes roots.pem again, with the root certificates that this Node ships (Mozilla's list) and the
// ones below. Run it before a release with the newest Node, and commit the result:
//
//   node packages/store/ca/renew.mjs
//
// It fails when a certificate below is not the published one. Then compare its SHA-256 with the
// publisher's own document, named beside it, before you change anything here.
import { X509Certificate } from "node:crypto";
import { writeFileSync } from "node:fs";
import { rootCertificates } from "node:tls";

// Roots that servers use already and that Node does not have yet.
const NEW_ROOTS = [
  // Let's Encrypt (github.io): section 1.3 of https://cps.letsencrypt.org has the SHA-256
  {
    url: "https://letsencrypt.org/certs/gen-y/root-yr.pem",
    sha256: "E57B7E6F150C419102E8D5C055729FF967B9D1A829BF00CEC89CA604EBF4A86F"
  },
  {
    url: "https://letsencrypt.org/certs/gen-y/root-ye.pem",
    sha256: "E14FFCAD5B0025731006CAA43A121A22D8E9700F4FB9CF852F02A708AA5D5666"
  }
];

const sha256Of = (pem) => new X509Certificate(pem).fingerprint256.replaceAll(":", "");
const known = new Set(rootCertificates.map(sha256Of));
const added = [];
for (const { url, sha256 } of NEW_ROOTS) {
  if (known.has(sha256)) {
    console.log(`${url}: Node ${process.version} has it, so it can go from NEW_ROOTS`);
    continue;
  }
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
  const pem = (await answer.text()).trim();
  if (sha256Of(pem) !== sha256) throw new Error(`${url} is not the certificate with ${sha256}`);
  added.push(pem);
}
const roots = [...rootCertificates, ...added];
writeFileSync(new URL("roots.pem", import.meta.url), roots.join("\n") + "\n");
console.log(`roots.pem: ${roots.length} certificates, ${added.length} of them not in Node`);
