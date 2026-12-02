# Certificate handoff, installer to store

Used when the installer made a new certificate for a TV. A certificate adopted
from TizenBrew Installer never travels this way. Both sides must match this
text exactly.

Order on the installer's side:

1. install the store;
2. serve the certificate;
3. write the files below;
4. start or reopen the store (`was_execute TizenShelf.App`);
5. wait for the acknowledgement.

A retry runs the same order again.

## Addresses

Only 10/8, 172.16/12 and 192.168/16 are allowed in `url` and `ack` (no
link-local, no 100.64/10). The installer refuses to serve from any other
address of its computer, and says so. The store refuses a descriptor with
such an address (`HANDOFF_BAD_DESCRIPTOR`).

## Files on the TV (written with sdb, mode 0600)

Pointer, fixed name `/home/owner/share/tmp/sdk_tools/tizenshelf-handoff.json`:

```json
{ "v": 1, "file": "<32 hex>.json" }
```

Descriptor, `/home/owner/share/tmp/sdk_tools/<32 hex>.json`:

```json
{
  "v": 1,
  "serveId": "<32 hex>",
  "url": "http://<pc-ip>:<port>/handoff/<serveId>",
  "ack": "http://<pc-ip>:<port>/handoff/<serveId>/ack",
  "key": "<64 hex>"
}
```

The store polls for the pointer every 200 ms for 2 minutes. It starts when its
service starts, and again each time its page starts the service. So a reopen
of the store renews the window. A handoff under way holds back the adoption of
TizenBrew Installer's certificate. When it finds the pointer, it reads the
descriptor and deletes both files at once. Same-uid apps on the TV can still read the files in that window (see
SECURITY.md).

## What the store keeps

The store keeps the certificate only when its author certificate signed the
store. The store reads that certificate from its own `author-signature.xml`.
It never replaces a certificate that the store already has. Anything else is
refused (`IDENTITY_NOT_OURS`) and shown as a health row. The same rule holds
for an adopted TizenBrew Installer certificate.

## Fetch

`GET <url>` from the TV's address returns the sealed certificate:

```json
{ "v": 1, "iv": "<b64 12 bytes>", "tag": "<b64 16 bytes>", "data": "<b64>" }
```

AES-256-GCM(key, identity JSON as the store's identity store expects it, no
AAD); `key` is the 32 bytes of the descriptor's hex. The store opens it with
`importFromHandoff(body, key)`.

## Acknowledgement

After the certificate is stored, the store sends

```
POST <ack>
{ "mac": "<hex HMAC-SHA256(key, 'ack' + serveId)>" }
```

and the installer answers `204`. A store that already had a certificate sends
the same with `'notneeded' + serveId` instead of `'ack' + serveId`. The
installer then ends the install without a warning. `'ack' + serveId` is the three ASCII letters
followed by the 32 hex characters of `serveId`; `key` is the raw 32 bytes.

## What the installer counts as success and as failure

Success: a valid acknowledgement after a finished fetch. Anything else is
reported as "Someone else may have taken the certificate. Create a new one.":

- a request from an address other than the TV's;
- a second fetch after a finished one (a fetch that did not finish may be
  repeated);
- an acknowledgement with a wrong MAC, or before any fetch;
- no valid acknowledgement within 30 s of a finished fetch.

The certificate is then dropped and the person starts over with a new one. If
the TV never fetches, the installer says the TV never connected and
overwrites both files with `{}`.
