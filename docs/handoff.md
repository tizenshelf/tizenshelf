# Certificate handoff, installer to store

Used each time the installer gives a certificate to the store: at the first
setup, and when a certificate is renewed. Both sides must match this text
exactly.

Order on the installer's side:

1. install the store;
2. serve the certificate;
3. write the files below;
4. start or reopen the store (`was_execute TizenShelf.App`);
5. wait for the acknowledgement.

A retry runs the same order again.

A renewal has another order. See [Renewal](#renewal). The installer installs
nothing then.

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
of the store renews the window. A store that has a certificate looks one time
and does not poll. A store that runs also looks 1 second after the pointer is
written (it watches the folder), because nothing starts its service again.
When it finds the pointer, it reads the
descriptor and deletes both files at once. Same-uid apps on the TV can still read the files in that window (see
SECURITY.md).

## What the store keeps

The store keeps the certificate only when its author certificate signed the
store. The store reads that certificate from its own `author-signature.xml`.
It replaces a certificate that the store already has only with a renewal
(see [Renewal](#renewal)). Anything else is
refused (`IDENTITY_NOT_OURS`) and shown as a health row. The store never takes
the certificate TizenBrew Installer leaves in the shared folder; it only warns
that the copy is there and offers to delete it.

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

## Renewal

A TV compares the author key of an update with the author key of the installed
app. A new author key means that each app must be removed and installed again,
and its data is lost. So the author key stays on the TV, and a renewal makes a
new certificate for that key.

The installer renews only when the person chooses **Renew the certificate**. It
is the first choice for a TV that has TizenShelf, and again where the TV wants
the old copy removed. It is not offered on a TV from before 2018 (Tizen 3.0), or
after the store gave no request. **Install again** never asks for a request: it
installs with the key that this phone kept, or with a new key.

The installer first reads the TV's list of apps (`0 vd_applist`). When
TizenShelf is not in it, there is nothing to renew: the installer asks nothing
and continues as at a first setup. Order on the installer's side, before the
Samsung sign-in:

1. serve (the same server, with nothing to fetch);
2. write the pointer and a descriptor that has `"want": "csr"`;
3. start or reopen the store;
4. wait 30 s for the store's certificate request.

The store makes a certificate request (PKCS#10, PEM, subject `CN=TizenShelf`)
with its kept author key and sends

```
POST <url>/csr/<hex HMAC-SHA256(key, 'csr' + serveId + body)>
<the certificate request>
```

The installer answers `204`. A store without a certificate sends an empty
body. So does a store on a TV below Tizen 4.0: Tizen 3.0 compares the
certificate itself ("Package with the same id and different certificate has
been already installed"), and a renewal there would stop every update.
Measured on the emulators of Tizen 3.0 to 10. The store reads the version
from `tizen.systeminfo.getCapability("http://tizen.org/feature/platform.version")`. The store fetches nothing and keeps nothing in this exchange.

The installer uses the answer only when it is a request with that subject and
nothing else, signed by its own key. It sends the request to Samsung instead
of one for a new key. If there is no usable answer (a store older than 0.9, or
an empty body), the installer uses the key that this phone kept for the TV. If
there is none, it says what a new key deletes on the TV. Only when
the person agrees does it make a new key and continue as at a first setup.

After Samsung's answer, the installer gives the certificate to the store with
the usual exchange (files, fetch, acknowledgement). The sealed JSON has
`"renewal": true` and no author key:

```json
{
  "renewal": true,
  "author": { "chain": ["<b64>", "<b64>"] },
  "distributor": { "key": "<PEM>", "chain": ["<b64>", "<b64>"] }
}
```

The store takes it only when the public key of the new author certificate is
the public key of the author certificate it has. It keeps its author key and
replaces the certificates and the distributor key. A renewal for another key
is refused (`IDENTITY_NOT_OURS`), the store sends no acknowledgement, and the
installer says that the TV did not take the renewed certificate. The apps and
their data are not changed.

A renewal installs nothing, because the key to sign with is on the TV only.
After the restart the installer asks the TV for the version of TizenShelf
(`GET http://<tv>:8001/api/v2/applications/TizenShelf.App`). When it is older
than the version in the installer, the installer opens the store (`POST` to
the same address), and the store installs its own update.

## The next set-up

The Android installer keeps the certificate of a TV with its author key, so a TV
that lost TizenShelf gets it back with the same author
(`packages/installer-android/src/kept-keys.ts`).

1. When the TV has installed the store, the installer seals the certificate and
   keeps it by the TV's duid. After a renewal it keeps the new certificate
   beside the key that it has: the renewal itself has no author key.
2. At the next set-up, when the TV gives that duid over sdb, the phone asks for
   its screen lock. Nothing kept: a first set-up. Cancelled: the set-up stops, and
   the person unlocks the key or chooses a new one. When Android has ended the key
   (the screen lock was taken away), the installer drops it, says what is lost and
   goes on as at a first set-up.
3. While the certificate is valid, the installer signs the store with it. Samsung
   is not asked.
4. When it has run out, the installer makes a certificate request on the kept key
   and the person signs in once. A store that was on the TV all along has the old
   certificate and answers `notneeded`. The installer then does the exchange
   again as a renewal, which the store takes.

Tizen 3.0 compares the certificate itself. There a certificate that has run out
cannot be replaced without removing the store: the installer says what is lost
and makes a new key.

The kept certificate is forgotten when the TV says that its store has another
author than the kept key, when the handoff ends with "Someone else may have taken
the certificate", and when the person chooses a new one. The installer first says
what a new one costs. With TizenShelf on the TV, the kept one goes with the yes on
that page. Without it, the kept one goes when the TV has installed the store with
the new one. When the TV refuses a
certificate that is not on the kept key, the kept one stays. When the TV refuses
the kept certificate for another reason, the installer first makes a new one on
the same key. Only when the TV refuses that too, it offers a new key. The installer on a computer keeps none.

## A newer store

The installer does not install its store over a newer one. It asks the TV for the
version (`GET http://<tv>:8001/api/v2/applications/TizenShelf.App`) before the
sign-in and again before the install. A build without a release version (0.0.x) does not compare.

## Ready

The installer's last step needs to know one thing: does the TV take the
store's own connection at `127.0.0.1`? Only a program on the TV can try that.
A TV that was in standby shows all the signs of a restart from outside, and
its debug bridge (sdbd) still runs with the old address.

```
GET http://<tv>:2792/ready
{"v":1,"tv":true}
```

- `tv` is the result of `0 vd_applist` (what an install needs too) over `127.0.0.1:26101`, tried when the
  question comes. It is not the result of the last health check.
- `503` means that the store does not know now: a job runs, the store is
  replacing itself, or the TV was too slow to answer.
- The store makes one try at a time. All who ask in the next 2 seconds get the
  same answer.
- The port is that of the phone page. It is open while the store is open, and
  one minute longer. The question needs no path and no code, and it is not a
  guess at them.

The installer asks at each check of its last step, also when the TV's own REST
port does not answer. Only `{"v":1,"tv":true}`, to the byte, ends the step as
proven. After a restart that it saw, the installer opens the store once, so
that something answers. Samsung's server on Tizen 5.0 refuses that request
after 30 seconds, and answers nobody meanwhile (measured on the emulator). So
the installer sends it at most twice, 40 seconds apart, and tells the person
to open TizenShelf. When nothing answers for one minute, it asks the person,
and the last screen says that the TV did not confirm.
