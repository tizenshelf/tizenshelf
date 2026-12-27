Throw-away signing identities for the tests. They are not Samsung certificates
and sign nothing outside these tests.

- `author-forge.p12`, `distributor-forge.p12`: node-forge 1.3.1
  `pkcs12.toPkcs12Asn1(key, [leaf, ca], password, { generateLocalKeyId: true,
friendlyName: "UserCertificate" })`, the call tizen.js uses for Samsung
  identities (PBES2, PBKDF2-HMAC-SHA1, AES-128-CBC, certificates unencrypted).
- `author-openssl.p12`: `openssl pkcs12 -export -keypbe AES-128-CBC -certpbe NONE`
  for the same author key (PBKDF2-HMAC-SHA256).
- `author-3des.p12`: node-forge with `{ algorithm: "3des" }` (key bag with
  pbeWithSHAAnd3-KeyTripleDES-CBC, certificates unencrypted).
- `identities.json`: the password and each chain (leaf first, base64 DER).
- `signer/unsigned-widget.bin`: a small unsigned widget archive (named `.bin`
  so it is not mistaken for a real package), and the `author-signature.xml`
  and `signature1.xml` that NuvioTVSmart-Installer's
  `src/vendor/tizen-js/src/packageSigner.js` writes for it with these
  identities.
- `author-slow.p12`: `openssl pkcs12 -export -keypbe AES-128-CBC -certpbe NONE
  -iter 300000` for a throw-away key, a round count the reader refuses.
- `distributor-san.der`: a throw-away self-signed certificate, DER, with the
  subject alternative names `URN:tizen:packageid=` and
  `URN:tizen:deviceid=TESTDUID01`, made with `openssl req -x509 -addext`.
- `icon-rgba.png`, `icon-palette.png`: a 96x96 icon in two hues, teal and
  magenta, with transparent corners, as an 8-bit RGBA PNG and as a palette PNG
  (ImageMagick `-draw`, then `PNG32:` and `PNG8:`).
- `smart-view-tv-chain.pem`: what a Samsung TV (Tizen 9) sends on its remote
  control port 8002: its certificate, then the root "SmartViewSDK Root CA G2"
  that signed it. Read with `openssl s_client -showcerts -connect <tv>:8002`.
- `handoff-exchange.json`: one second handoff exchange (`docs/handoff.md`) with
  throw-away keys, chosen so that the shared secret and the number both start with
  a zero, and what the installer's server answers. The store, the engine and the three
  servers (Node, Kotlin, Rust) are tested against it.
