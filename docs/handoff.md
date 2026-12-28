# Certificate handoff, installer to store

Used each time the installer gives a certificate to the store: at the first
setup, and when a certificate is renewed. Both sides must match this text
exactly.

There are two exchanges. An author key, which signs every app on the TV,
travels only in the second one.

|                       | [The first](#the-first-exchange)                | [The second](#the-second-exchange)                         |
| --------------------- | ----------------------------------------------- | ---------------------------------------------------------- |
| Used for              | A certificate request, a renewal made from it   | Every certificate that the installer has the author key of |
| The key that seals    | Is in the descriptor, so a listener can have it | Both sides work it out, and it never travels               |
| `v` in the descriptor | 1                                               | 2                                                          |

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

The descriptor is `/home/owner/share/tmp/sdk_tools/<32 hex>.json`. Its content
is another one for each exchange, see below.

The store polls for the pointer every 200 ms for 2 minutes. It starts when its
service starts, and again each time its page starts the service. So a reopen
of the store renews the window. A store that has a certificate looks one time
and does not poll. A store that runs also looks 1 second after the pointer is
written (it watches the folder), because nothing starts its service again.
When it finds the pointer, it reads the
descriptor and deletes both files at once. Same-uid apps on the TV can still
read the files in that window. The descriptor of the second exchange has no
secret in it.

## What the store keeps

The store keeps the certificate only when its author certificate signed the
store. The store reads that certificate from its own `author-signature.xml`.
It replaces a certificate that the store already has only with a renewal
(see [Renewal](#renewal)). Anything else is
refused (`IDENTITY_NOT_OURS`) and shown as a health row. The store never takes
the certificate TizenBrew Installer leaves in the shared folder; it only warns
that the copy is there and offers to delete it.

## The second exchange

The descriptor holds no secret:

```json
{
  "v": 2,
  "serveId": "<32 hex>",
  "url": "http://<pc-ip>:<port>/handoff/<serveId>",
  "commit": "<hex SHA-256 of P>"
}
```

`P` is the installer's public key and `S` the store's. Each is made for this
one exchange, on the curve P-256, and is 65 bytes long (uncompressed).

1. The store sends `POST <url>` with `{ "pub": "<S, hex>", "has": "<b64>" }`.
   `has` is the author certificate that the store has, in DER, or empty. The
   installer answers `200` with `{ "pub": "<P, hex>" }`. The store stops when the
   SHA-256 of `P` is not `commit` (`HANDOFF_OTHER_KEY`).
2. Both sides compute, with `x` the shared secret of ECDH (32 bytes) and the 16
   bytes of `serveId`:

   ```
   prk    = HMAC-SHA256(serveId, x)
   seal   = HMAC-SHA256(prk, "seal" + P + S)
   number = the first 4 bytes of HMAC-SHA256(prk, "number" + P + S),
            as an unsigned big-endian number, modulo 1,000,000, with six digits
   ```

3. The store sends `GET <url>` each second until the answer is not `202`:

   | Answer | Means                                                                    |
   | ------ | ------------------------------------------------------------------------ |
   | `202`  | The person has to compare the number. The store shows it.                |
   | `200`  | The certificate, sealed as in the first exchange, with `seal` as key     |
   | `204`  | The store has this certificate already                                   |
   | `410`  | The person said that the numbers differ, or the store has another author |

   After a `202` the store sends one `POST <url>/shown`, with no body, when the number
   is on the TV's screen. The installer asks the person only then, and answers `204`.

4. The store keeps the certificate and sends `POST <url>/ack` with
   `{ "mac": "<hex HMAC-SHA256(seal, 'ack' + serveId)>" }`. The installer
   answers `204`.

The installer sends only what the store needs:

| `has`                                                  | The installer sends                                        |
| ------------------------------------------------------ | ---------------------------------------------------------- |
| The same certificate                                   | Nothing (`204`)                                            |
| Another certificate on the same author key, Tizen 4.0+ | The [renewal](#renewal), without the author key, no number |
| Empty, and the author key was made in this setup       | The certificate with its author key, no number             |
| Empty, and the author key is from an earlier setup     | The number first. Then the certificate with its author key |
| Anything else                                          | Nothing (`410`): the TizenShelf there has another author   |

### Why a number

The TV cannot prove that it is the TV: every device on the network can say its
name and its ID. The installer announces the hash of its key before it sees the
store's key. So a device between the two cannot look for keys that give the same
number on both sides: each exchange with the TV is one guess in a million. After
an exchange that failed the store waits 2 seconds before it starts another, then 4,
and so on up to 60. So there are at most 14 guesses in the 10 minutes in which the
person can answer. A key from an earlier setup
opens the apps that are on the TV, so the person looks at both screens before it
goes. A key that was made a moment ago opens nothing yet.

The person has 10 minutes. The TV shows the number over every screen, and the
answer is given on the installer. "They are not the same" sends nothing, and the
installer keeps the key. A store or an installer that hears nothing from the
other for 30 seconds stops.

### Success and failure

Only a valid acknowledgement is a success. What happens to the certificate
after any other end depends on what was sent:

- Before the certificate was given to a request, nothing is lost. The installer
  keeps it and offers to try again. A request from an address other than the
  TV's, or a second public key, ends the exchange this way.
- After that, others may have the certificate: no acknowledgement within 30
  seconds, one with a wrong MAC, a second fetch, a connection that breaks. The
  installer deletes the certificate and its key, and says so.

The installer writes down that it gives the certificate before it does. When the
app is ended meanwhile, its next start deletes the key, and it tells the person
at the next setup of that TV.

`packages/core/test/fixtures/handoff-exchange.json` has recorded exchanges. The
tests of the store, of the installer, of the Android app and of the desktop app
all read them.

## The first exchange

```json
{
  "v": 1,
  "serveId": "<32 hex>",
  "url": "http://<pc-ip>:<port>/handoff/<serveId>",
  "ack": "http://<pc-ip>:<port>/handoff/<serveId>/ack",
  "key": "<64 hex>"
}
```

The descriptor goes over the network in clear, with its key. Who listens can open
what is sealed with it. So this exchange never carries an author key.

### Fetch

`GET <url>` from the TV's address returns the sealed certificate:

```json
{ "v": 1, "iv": "<b64 12 bytes>", "tag": "<b64 16 bytes>", "data": "<b64>" }
```

AES-256-GCM(key, identity JSON as the store's identity store expects it, no
AAD); `key` is the 32 bytes of the descriptor's hex. The store opens it with
`importFromHandoff(body, key)`.

### Acknowledgement

After the certificate is stored, the store sends

```
POST <ack>
{ "mac": "<hex HMAC-SHA256(key, 'ack' + serveId)>" }
```

and the installer answers `204`. A store that already had a certificate sends
the same with `'notneeded' + serveId` instead of `'ack' + serveId`. The
installer then ends the install without a warning. `'ack' + serveId` is the three ASCII letters
followed by the 32 hex characters of `serveId`; `key` is the raw 32 bytes.

### What the installer counts as success and as failure

Success: a valid acknowledgement after a finished fetch. Anything else is
reported as "Someone else may have taken the certificate. Create a new one.":

- a request from an address other than the TV's;
- a second fetch after a finished one (a fetch that did not finish may be
  repeated);
- an acknowledgement with a wrong MAC, or before any fetch;
- no valid acknowledgement within 30 s of a finished fetch.

The certificate is then dropped and the person starts over with a new one. The
author key that the installer kept for the TV was not in it and stays. If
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
an empty body) and the phone has a key for the TV, the installer says that the
certificate was not renewed and stops there: silence is no reason to send that key.
Only when the person then chooses **Install again** it uses the key, and the key
goes to the TV in the second exchange. If there is no kept key, it says what a new key deletes on the TV. Only when
the person agrees does it make a new key and continue as at a first setup.

After Samsung's answer, the installer gives the certificate to the store with
the first exchange (files, fetch, acknowledgement). The sealed JSON has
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
   and the person signs in once.
5. The store gets the certificate in the second exchange. A store that was on the TV
   all along has the key: it gets a renewal at most. A store that has nothing gets the
   key after the person compared the number.

Tizen 3.0 compares the certificate itself. There a certificate that has run out
cannot be replaced without removing the store: the installer says what is lost
and makes a new key.

The installer deletes the kept certificate:

- when others may have read it ([Success and failure](#success-and-failure));
- when the TV has installed the store with another author key. The installer first
  says what that costs.

One answer of the TV does not delete it. When the TV says that its store has
another author, this setup goes on without the kept key, and the key stays until
the TV took a new one. When the TV refuses the kept certificate for another
reason, the installer first makes a new one on the same key. Only when the TV
refuses that too, it offers a new key. The installer on a computer keeps none.

A renewal is kept only when it is for the kept key: a device in the TV's place can
send a request for a key of its own.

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
