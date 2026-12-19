---
name: support-an-old-tizen
description: Use when something works on one Samsung TV and not on an older or newer one, when code for TizenShelf's store, service or runtime uses a newer web or Node.js function, or before saying that a change works on all TVs.
---

# Support an old Tizen version

The oldest TVs (Tizen 3.0, 2017) have Chromium 47 and run services on Node.js 4.4.3. Tizen 9 has
Chromium 120 and Node.js 18.

1. "Code on the TV" in [CONTRIBUTING.md](../../../CONTRIBUTING.md) lists what must not be used.
2. Page code: `npm run lint` fails a function that Chromium 47 does not have. Service code: CI runs the
   bundles on Node.js 4.4.3 and 18.18.2 (the jobs of `floors`).
3. Ask the TV what it can do, not which version it is (`typeof x === "function"`). Keep a version check
   for a fault that cannot be asked for, with the version and what was seen in a comment.
4. See it on the real systems: the emulators of tv-harness run Samsung's images of Tizen 3.0 to 10
   (its skill `test-on-tizen-versions`). Test each version that your condition names, and one on each
   side of it. A proof on one version is a proof for one version.
5. [docs/compatibility.md](../../../docs/compatibility.md) says only what was tested, how and when.

An emulator has no Samsung certificate check, no DRM and no real hardware decoder. Say "on the
emulator" when you report it.
