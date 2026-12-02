// Laptop-side check for the TV (not part of `npm run check`): packs TizenTube 1.15.2
// from its npm tarball with the runtime, signs it with the identity of the laptop's
// TizenBrew Installer, installs it through the dev agent, launches it, reads the
// runtime log, and uninstalls it. Needs a built repo (`npm run build`).
//
//   node scripts/tv-pack-check.mjs <tv-ip> [--entry path/to/tizentube.json]
//        [--laptop-ip <ip>] [--agent <dir with .token>] [--keep]
//   node scripts/tv-pack-check.mjs --dry-run [--out file.wgt]
//
// --dry-run packs and signs only, touching nothing on a TV.
//
// The dev agent is not part of this repository: a small service on the TV that listens on
// port 2799 and runs package commands (install, launch, debug, read a file) for a caller that
// sends the token from <dir>/.token in the x-agent-token header. Pass that dir with --agent.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const core = require(path.join(root, "packages", "core", "dist", "index.js"));
const tools = require(path.join(root, "packages", "catalog-tools", "dist", "index.js"));
const { runtimeFiles } = require(path.join(root, "packages", "runtime", "dist", "files.js"));

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const dryRun = flag("--dry-run");
const tv = args.find((arg) => /^\d+\.\d+\.\d+\.\d+$/.test(arg));
if (!dryRun && !tv) {
  console.error("Usage: node scripts/tv-pack-check.mjs <tv-ip> | --dry-run");
  process.exit(2);
}
const entryPath = option(
  "--entry",
  path.join(root, "..", "tizenshelf-catalog", "apps", "tizentube.json")
);
const agentDir = option("--agent", "");
const COUNTER = 1;

function identity() {
  const config = JSON.parse(
    readFileSync(path.join(os.homedir(), "share", "tizenbrewInstallerConfig.json"), "utf8")
  );
  return {
    author: core.readPkcs12(Buffer.from(config.authorCert, "base64"), config.password),
    distributor: core.readPkcs12(Buffer.from(config.distributorCert, "base64"), config.password)
  };
}

async function buildWidget() {
  const entry = core.validateEntry(JSON.parse(readFileSync(entryPath, "utf8")));
  // The pinned size and hash decide what is packed.
  const tarball = await tools.downloadArtifact(entry);
  const files = await core.readTarGzChecked(tarball);
  const packed = core.packModule({ entry, files, counter: COUNTER, runtime: runtimeFiles() });
  const archive = core.zip.writeZip([...packed].map(([name, data]) => ({ name, data })));
  const wgt = await core.signCheckedWgt(archive, identity());
  const config = core.configXml.readConfigXml(packed.get("config.xml").toString("utf8"));
  return { entry, wgt, config, files: packed.size };
}

const started = Date.now();
const step = (name, detail) =>
  console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${name}`, detail ?? "");

const built = await buildWidget();
const packageId = built.config.packageId;
step("packed and signed", {
  packageId,
  version: built.config.version,
  files: built.files,
  bytes: built.wgt.length,
  sha256: createHash("sha256").update(built.wgt).digest("hex").slice(0, 16)
});
if (dryRun) {
  const out = option("--out", path.join(os.tmpdir(), `${packageId}.bin`));
  writeFileSync(out, built.wgt);
  step("dry run done, nothing sent to a TV", out);
  process.exit(0);
}

if (!agentDir) {
  console.error("Pass --agent <dir with the dev agent's .token> to reach the TV");
  process.exit(2);
}
const token = readFileSync(path.join(agentDir, ".token"), "utf8").trim();
async function agent(route, body = {}, timeoutMs = 300000) {
  const response = await fetch(`http://${tv}:2799/${route}`, {
    method: "POST",
    headers: { "x-agent-token": token },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  });
  return response.json();
}

function laptopAddress() {
  const given = option("--laptop-ip");
  if (given) return given;
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? [])
      if (item.family === "IPv4" && !item.internal) return item.address;
  }
  throw new Error("No network address found; pass --laptop-ip");
}

const server = http.createServer((request, response) => {
  response.writeHead(200, {
    "content-type": "application/octet-stream",
    "content-length": built.wgt.length
  });
  response.end(built.wgt);
});
await new Promise((resolve) => server.listen(0, "0.0.0.0", resolve));
const url = `http://${laptopAddress()}:${server.address().port}/${packageId}.wgt`;

// The log lives in the app's private folder (nothing secret goes to the shared one). Where that
// folder is on the TV differs between firmware builds, so a few places are tried, or pass --log-path.
const logCandidates = option("--log-path")
  ? [option("--log-path")]
  : ["/opt/usr/home/owner/apps_rw", "/home/owner/apps_rw"].flatMap((base) =>
      ["data", "private", "."].map((folder) => `${base}/${packageId}/${folder}/tizenshelf.log`)
    );
let logPath = logCandidates[0];

async function readLog() {
  for (const candidate of logPath === logCandidates[0] ? logCandidates : [logPath]) {
    const answer = await agent("read", { path: candidate }, 15000).catch(() => ({}));
    if (!answer.data) continue;
    logPath = candidate;
    return Buffer.from(answer.data, "base64")
      .toString("utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }
  return [];
}

const results = {};
try {
  step("agent ping", await agent("ping", {}, 10000));
  results.install = await agent("install", { packageId, url });
  step("install", results.install);
  const launchedAt = Date.now();
  results.launch = await agent("launch", { appId: `${packageId}.App` });
  step("launch", results.launch);
  // Watch the log until the page has loaded (or 40 s pass).
  let log = [];
  let loaded;
  while (!loaded && Date.now() - launchedAt < 40000) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    log = await readLog();
    loaded = log.find((item) => item.e === "page-load");
  }
  results.loadedAfterMs = loaded ? Date.now() - launchedAt : null;
  step("log events", log.map((item) => item.e).join(" "));
  const guard = log.filter((item) => item.e === "guard");
  results.pageUrl = log.find((item) => item.e === "cdp-navigate")?.x?.url ?? null;
  results.guardLines = guard.map((item) => item.x);
  results.failures = log
    .filter((item) => /failed|error/.test(item.e))
    .map((item) => [item.e, item.x]);
  step("result", {
    loadedAfterMs: results.loadedAfterMs,
    pageUrl: results.pageUrl,
    guardLines: results.guardLines.length,
    failures: results.failures
  });
  console.log(
    results.loadedAfterMs !== null &&
      results.loadedAfterMs < 9000 &&
      results.guardLines.length === 0
      ? "PASS: loaded under 9 s, guard log clean"
      : "CHECK: see the numbers above (target: loaded under 9 s warm, guard log clean)"
  );
} finally {
  if (!flag("--keep")) {
    step("uninstall", await agent("uninstall", { packageId }).catch((error) => String(error)));
  }
  server.close();
}
