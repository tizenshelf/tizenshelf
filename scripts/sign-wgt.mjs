// SPDX-License-Identifier: GPL-3.0-only
// Signs a built widget with the author and distributor certificates of a TizenBrew Installer
// config (tizenbrewInstallerConfig.json), the same file `tizenshelf pack --sign` reads.
//
//   node scripts/sign-wgt.mjs CONFIG.json IN OUT
//
// Run `npm run build` first.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { signCheckedWgt } = require("@tizenshelf/core");
const { readIdentity } = require("../packages/cli/dist/commands/pack.js");

const [config, input, output] = process.argv.slice(2);
if (!output) throw new Error("Usage: node scripts/sign-wgt.mjs CONFIG.json IN OUT");
writeFileSync(output, await signCheckedWgt(readFileSync(input), readIdentity(config)));
console.log("signed " + output);
