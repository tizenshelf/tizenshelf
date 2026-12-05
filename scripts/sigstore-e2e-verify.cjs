// SPDX-License-Identifier: GPL-3.0-only
"use strict";

// Reads the catalog scripts/sigstore-e2e.mjs signed the way the TV does, against the trusted root
// the store ships; it must verify for this workflow and be refused for the catalog's own. ES5 only:
// it runs on Node 4.4.3 too.
var fs = require("fs");
var path = require("path");
var core = require(path.join(__dirname, "..", "packages", "core", "dist", "index.js"));

var site = process.argv[2];
var mirror = "https://e2e.invalid/";
var files = function (url) {
  var file = path.join(site, url.slice(mirror.length));
  return Promise.resolve(fs.existsSync(file) ? fs.readFileSync(file) : null);
};
var sigstore = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "..", "packages", "store", "src", "service", "trusted-root.json"),
    "utf8"
  )
);
var policy = JSON.parse(fs.readFileSync(path.join(site, "policy.json"), "utf8"));

function refresh(signers) {
  return core.refreshCatalog({
    mirrors: [mirror, mirror],
    fetch: files,
    trust: { sigstore: sigstore, signers: signers },
    state: { timestampVersion: 0, targetsVersion: 0 },
    now: new Date()
  });
}

refresh(policy)
  .then(function (catalog) {
    return core.fetchTarget({
      mirrors: [mirror, mirror],
      fetch: files,
      catalog: catalog,
      path: "e2e-app.json"
    });
  })
  .then(function (data) {
    if (core.validateEntry(JSON.parse(data.toString("utf8"))).id !== "e2e-app") {
      throw new Error("the entry did not come back");
    }
    return refresh(core.CATALOG_SIGNERS).then(
      function () {
        throw new Error("the catalog's own policy took another workflow's signature");
      },
      function (error) {
        if (error.code !== "WRONG_SIGNER") throw error;
      }
    );
  })
  .then(
    function () {
      console.log("verified on Node " + process.version + " for " + policy.identities[0]);
    },
    function (error) {
      console.error(error.code || "", error.message);
      process.exitCode = 1;
    }
  );
