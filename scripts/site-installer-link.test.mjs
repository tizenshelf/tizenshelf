// SPDX-License-Identifier: GPL-3.0-only
// The link from the code on a TV to the installer on a phone: only a home network's address gets in.
import assert from "node:assert/strict";
import test from "node:test";
import { installerLink, tvAddress } from "../site-docs/src/lib/installer-link.mjs";

test("the link takes a home network's address and nothing else", () => {
  for (const ip of [
    ["192", "168", "1", "20"].join("."),
    "10.0.0.5",
    "172.16.0.9",
    "172.31.255.255"
  ])
    assert.equal(tvAddress("#" + ip), ip);
  const bad = ["8.8.8.8", "127.0.0.1", "169.254.1.1", "172.32.0.1", "10.0.1", "10.0.0.256"];
  const forged = [
    "010.0.0.1",
    "10.0.0.1;end",
    "10.0.0.1/",
    "10.0.0.1\n",
    "a@10.0.0.1",
    "#10.0.0.1"
  ];
  for (const text of ["", ...bad, ...forged]) assert.equal(tvAddress("#" + text), "", text);
  assert.equal(tvAddress("10.0.0.5"), "");
});

test("the link names the app, the TV and the page for a phone without the app", () => {
  const link = installerLink("10.0.0.5", "https://example.org/install.html#no-installer");
  assert.match(
    link,
    /^intent:\/\/tv\/10\.0\.0\.5#Intent;scheme=tizenshelf;package=io\.github\.tizenshelf\.tizenshelf\.installer;/
  );
  const page = /;S\.browser_fallback_url=([^;#]*);end$/.exec(link)[1];
  assert.equal(decodeURIComponent(page), "https://example.org/install.html#no-installer");
});
