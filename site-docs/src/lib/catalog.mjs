// SPDX-License-Identifier: GPL-3.0-only
// The signed catalog, read once when the site is built and verified as a TV does: Sigstore's
// signature, the signer, the expiry and every hash (packages/core, from its sources). When it
// cannot be read or verified the build stops, and the site that is online stays as it is.
import { validateEntry } from "../../../packages/core/src/catalog.ts";
import {
  CATALOG_SIGNERS,
  fetchTarget,
  refreshCatalog
} from "../../../packages/core/src/tuf-verify.ts";
import sigstore from "../../../packages/store/src/service/trusted-root.json";
import { readApps } from "./entries.mjs";
import { fetchFile } from "./fetch.mjs";

const MIRRORS = [
  "https://tizenshelf.github.io/tizenshelf-catalog/",
  "https://cdn.jsdelivr.net/gh/tizenshelf/tizenshelf-catalog@gh-pages/"
];

async function read() {
  const from = { mirrors: MIRRORS, fetch: (url) => fetchFile(url) };
  const catalog = await refreshCatalog({
    ...from,
    trust: { sigstore, signers: CATALOG_SIGNERS },
    state: { timestampVersion: 0, targetsVersion: 0 },
    now: new Date()
  });
  const names = Object.keys(catalog.targets).filter((name) => name !== "revocations.json");
  const files = await Promise.all(
    names.map(async (name) => ({
      name,
      text: (await fetchTarget({ ...from, catalog, path: name })).toString("utf8")
    }))
  );
  const apps = readApps(files, validateEntry, (message) => console.warn(`catalog: ${message}`));
  if (!apps.length) throw new Error("the catalog has no app that the site can show");
  return { version: catalog.state.targetsVersion, apps };
}

let reading;
/** @returns {Promise<{ version: number, apps: object[] }>} */
export const catalog = () => (reading ??= read());
