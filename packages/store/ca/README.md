# roots.pem

Root certificates for Node 4.4.3 on Tizen 5.5. Its own list dates from 2016.
It cannot verify chains that end in newer roots. It is the Mozilla root list
that Node 24 ships (`tls.rootCertificates`, Node 24.15 on 2026-12-01). The service
passes it as `ca` to the catalog fetch only on Node older than 8. Refresh it
with each release (`node -e 'require("fs").writeFileSync("roots.pem",
require("tls").rootCertificates.join("\n")+"\n")'`). Not checked on an old TV yet.
