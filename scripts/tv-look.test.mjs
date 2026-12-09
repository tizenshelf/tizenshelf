// SPDX-License-Identifier: GPL-3.0-only
// tv-store-check.mjs --look against a fake TV (dev agent, the TV's app API and a DevTools page),
// started as it is on a TV, without a terminal: a stop signal closes the store and uninstalls it
// and what it installed before the process ends.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { startServer } from "../packages/core/test/ws-server.mjs";
import { entry, tempDir } from "../packages/catalog-tools/test/helpers.mjs";

const core = createRequire(import.meta.url)("@tizenshelf/core");
const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "..", "packages", "core", "test", "fixtures");

// The answers of the store's page to what the check evaluates in it.
function answer(expression) {
  if (expression.includes("if (window.__osCheck)")) return "installed";
  if (expression.includes("typeof window.__osCheck")) return true;
  if (expression.includes("prove()")) return "proved";
  if (expression.includes("startService")) return "started";
  if (expression.includes("'/state'") || expression.includes('"/state"'))
    return {
      status: 200,
      body: {
        // (one without a version was on the TV before the store)
        apps: [
          { entryId: "one", version: "1.0.0" },
          { entryId: "two", version: "" },
          { entryId: "tizenshelf", version: "0.0.0", appId: "TizenShelf.App" }
        ],
        queue: [],
        certificate: { present: true }
      }
    };
  return { status: 200, body: null };
}

// refuses: the TV says no to an uninstall; silent: the TV stops answering at the first uninstall
async function fakeTv(tv, refuses, silent) {
  const calls = [];
  let gone = false;
  let off = false;
  const devtools = await startServer({
    host: tv,
    onRequest: (request, response) => {
      if (request.url !== "/json") return false;
      response.end(
        JSON.stringify([
          { type: "page", url: "file:///index.html", webSocketDebuggerUrl: "ws://x/devtools/1" }
        ])
      );
      return true;
    },
    onConnection: (connection) =>
      connection.on("message", (text) => {
        const message = JSON.parse(text);
        const value = answer(message.params?.expression ?? "");
        connection.send(JSON.stringify({ id: message.id, result: { result: { value } } }));
      })
  });
  const agent = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const route = request.url.slice(1);
      calls.push(route + " " + (JSON.parse(body || "{}").packageId ?? ""));
      if (route === "uninstall" && silent) off = true;
      if (off) return request.socket.destroy();
      response.writeHead(200, { "Content-Type": "application/json" });
      if (route === "debug") response.end(JSON.stringify({ output: "port: " + devtools.port }));
      else if (route === "uninstall" && refuses) {
        response.end(JSON.stringify({ result: { ok: false, line: "refused" } }));
      } else {
        if (route === "uninstall" && calls.at(-1) === "uninstall TizenShelf") gone = true;
        response.end(JSON.stringify({ ok: true }));
      }
    });
  });
  // The TV's list of apps: fixed answers looked up by route, never text from the request.
  const listed = { "/api/v2/applications/TizenShelf.App": { id: "TizenShelf.App" } };
  const apps = http.createServer((request, response) => {
    calls.push(request.method + " " + request.url);
    if (off) return request.socket.destroy();
    const known = !gone && Object.prototype.hasOwnProperty.call(listed, request.url);
    response.writeHead(known ? 200 : 404, { "Content-Type": "application/json" });
    response.end(JSON.stringify(known ? listed[request.url] : {}));
  });
  await new Promise((resolve) => agent.listen(2799, tv, resolve));
  await new Promise((resolve) => apps.listen(8001, tv, resolve));
  return {
    calls,
    close: async () => {
      await devtools.close();
      agent.close();
      apps.close();
    }
  };
}

// [signal, its output to a file (as when started in the background) rather than a pipe, a TV that
// refuses to uninstall, a TV that does not answer the uninstall]
for (const [signal, toFile, refuses, silent] of [
  ["SIGTERM", false],
  ["SIGINT", false],
  ["SIGTERM", true],
  ["SIGTERM", false, true],
  ["SIGTERM", false, false, true]
]) {
  const where = toFile
    ? ", its output in a file"
    : refuses
      ? ", and says what stayed"
      : silent
        ? ", and says the TV did not answer"
        : "";
  test(`tv-store-check --look: ${signal} closes the store and uninstalls it before it ends${where}`, async () => {
    // a loopback address of its own, so the TV's fixed ports are free for this test
    const tv = `127.${1 + Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${2 + Math.floor(Math.random() * 250)}`;
    const fake = await fakeTv(tv, refuses, silent);
    try {
      const home = tempDir("tizenshelf-look-home-");
      const { password } = JSON.parse(readFileSync(path.join(fixtures, "identities.json"), "utf8"));
      mkdirSync(path.join(home, "share"));
      writeFileSync(
        path.join(home, "share", "tizenbrewInstallerConfig.json"),
        JSON.stringify({
          authorCert: readFileSync(path.join(fixtures, "author-forge.p12")).toString("base64"),
          distributorCert: readFileSync(path.join(fixtures, "distributor-forge.p12")).toString(
            "base64"
          ),
          password
        })
      );
      const agentDir = tempDir("tizenshelf-look-agent-");
      writeFileSync(path.join(agentDir, ".token"), "token");
      const entries = tempDir("tizenshelf-look-entries-");
      const log = path.join(tempDir("tizenshelf-look-log-"), "look.log");
      const fd = toFile ? openSync(log, "w") : null;
      writeFileSync(path.join(entries, "one.json"), JSON.stringify(entry("one")));
      const child = spawn(
        process.execPath,
        [
          path.join(here, "tv-store-check.mjs"),
          tv,
          "--agent",
          agentDir,
          "--look",
          "--entries",
          entries,
          "--laptop-ip",
          "127.0.0.1"
        ],
        {
          env: { ...process.env, HOME: home, TMPDIR: tempDir("tizenshelf-look-tmp-") },
          stdio: ["ignore", toFile ? fd : "pipe", "pipe"]
        }
      );
      if (fd !== null) closeSync(fd);
      let output = "";
      child.stderr.on("data", (chunk) => (output += chunk));
      const ended = new Promise((resolve) => child.on("exit", (code, by) => resolve(code ?? by)));
      const read = () => (toFile ? readFileSync(log, "utf8") + output : output);
      await new Promise((resolve, reject) => {
        const serving = () => read().includes("serving the catalog") && resolve();
        if (toFile) {
          const poll = setInterval(serving, 50);
          child.on("exit", () => clearInterval(poll));
        } else
          child.stdout.on("data", (chunk) => {
            output += chunk;
            serving();
          });
        child.on("exit", () => reject(new Error("look mode ended early:\n" + read())));
      });
      child.kill(signal);
      // a second one while it cleans up does not cut the cleanup short
      setTimeout(() => child.kill(signal), 50);
      const code = await ended;
      const after = fake.calls.join("\n");
      output = read();
      assert.equal(code, refuses || silent ? 1 : 0, output);
      assert.match(output, new RegExp(signal + ": closing the store"));
      // the process to signal is named, and what it did is in its output, the last step included
      assert.match(output, new RegExp("SIGTERM to process " + child.pid + " "), output);
      const last = refuses
        ? /uninstall the store: STILL INSTALLED, remove TizenShelf on the TV/
        : /uninstall the store \{ ok: true \}/;
      if (silent) {
        // one line says why, and names every package left behind; the TV is not asked again
        const one = core.packageIdFor("one");
        assert.match(
          output,
          new RegExp(
            `^the TV did not answer: is it on\\? Left installed: ${one}, TizenShelf$`,
            "m"
          ),
          output
        );
        assert.ok(!fake.calls.includes("uninstall TizenShelf"), fake.calls.join("\n"));
        return;
      }
      assert.match(output, last, output);
      // the app the store installed, the store closed, then the store uninstalled: all before the end
      assert.match(after, new RegExp("^uninstall " + core.packageIdFor("one") + "$", "m"), after);
      assert.ok(!after.includes("uninstall " + core.packageIdFor("two")), after);
      assert.match(after, /^DELETE \/api\/v2\/applications\/TizenShelf\.App$/m, after);
      assert.match(after, /^uninstall TizenShelf$/m, after);
    } finally {
      await fake.close();
    }
  });
}
