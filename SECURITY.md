# Security

## Report a vulnerability

Report a vulnerability privately, in a
[GitHub security advisory](https://github.com/tizenshelf/tizenshelf/security/advisories/new).
Never open a public issue for it. If you cannot use GitHub, write to
voidnpe@proton.me.

- We answer within 7 days.
- We send a fix or a plan within 30 days of the report.
- We publish the advisory when the fix is released, and at the latest 90 days
  after the report, unless we agree on another date with you.
- We credit you, unless you ask us not to.

Test only against your own TV, computers, forks and accounts. Never open a
pull request that runs code against the catalog's workflows to prove a point;
describe the attack in the advisory instead.

## What we protect

The [threat model](docs/security/threat-model.md) says what TizenShelf
protects and from whom, where an attacker can start, what each part does
about it, and the known limits. A way past a control it describes is a
vulnerability. A limit it names is not, unless you found a way to make it
worse.

One answer of the store is open to your home network without a code: whether
it can install apps now (`/ready`). It is one boolean, and the
[threat model](docs/security/threat-model.md#the-store-on-the-tv) says why.

[How it stays safe](docs/security-model.md) walks through the protections in
order, and [Catalog and trust](docs/trust.md#check-a-release-yourself) shows
how to check a release or a catalog signature yourself.

## Supported versions

Only the latest release gets security fixes. The store updates itself from
the catalog, and the desktop and Android installers say when a newer one is
out.
