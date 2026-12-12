# Versions and support

This page tells what a version number of TizenShelf means, how long a store
can read the catalog, and which versions get fixes.

## Version numbers

TizenShelf uses [Semantic Versioning](https://semver.org): `MAJOR.MINOR.PATCH`.
A release contains the store and the installers. They have the version of the
release.

- **PATCH** (0.9.0 to 0.9.1): fixes only.
- **MINOR** (0.9.0 to 0.10.0): new features. A store, an installer or an app
  entry that worked before continues to work.
- **MAJOR** (1.0.0 to 2.0.0): a change that can stop something that worked
  before. The changelog tells what stops and what to do.

Before 1.0.0, a minor version can also contain a change that stops something.
The changelog tells it in the same way.

Each release is tested on a real TV before it is published. The steps are in
[CI and releases](ci.md#how-a-release-goes-out). Which Tizen versions are
tested, and how, is in [which TVs work](compatibility.md).

## The catalog and older stores

The store reads the signed catalog every 6 hours. The catalog changes more
often than the store, so a store must read catalogs that are newer than it.

- A store ignores the fields of a catalog entry that it does not know. So a new
  field does not stop an older store.
- A field does not change its meaning. A new meaning gets a new field.
- Each store from 0.9.0 reads the catalog for at least one year after the next
  version of the store is published. A change that an older store cannot read
  waits for that time, and the changelog tells about it before.
- The catalog always lists the newest store. When you open an older store, it
  offers the update.

## Which versions get fixes

Only the latest release gets fixes, also for security. There are no fixes for
older versions. To get a fix, update:

- **The store**: it offers its own update when you open it. Use **Update now**.
- **The installer on a computer**: it tells you when a newer installer is out.
- **The Android installer**: download it again from
  [the latest release](https://github.com/tizenshelf/tizenshelf/releases/latest).

You need the installer only to set up a TV or to make a new certificate. An
older installer installs the store that is inside it. The store then offers
its update.

How to report a security problem is in
[SECURITY.md](https://github.com/tizenshelf/tizenshelf/blob/main/SECURITY.md).

## Samsung's services

The installers need Samsung's sign-in and Samsung's certificate service to
make the TV's certificate. TizenShelf cannot promise that Samsung keeps them
as they are. What happens if Samsung changes them is in the
[threat model](security/threat-model.md#samsungs-certificate-service).
