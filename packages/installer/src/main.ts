// SPDX-License-Identifier: GPL-3.0-only
// The installer program: starts the engine and the page, opens the browser.

import * as crypto from "node:crypto";
import { spawn } from "node:child_process";
import * as path from "node:path";
import { loadAssets } from "./assets";
import { createEngine } from "./engine/index";
import { startUiServer, watchSignIn, whenFinished } from "./ui/server";
import { checkForUpdate, type Latest } from "./update-check";
import { findRunning, markRunning, privateTempDir, productionDeps } from "./wire";

const NETWORK_POLL_MS = 2000;

function openInBrowser(url: string): void {
  const command =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  const child = spawn(command[0] as string, command[1] as string[], {
    stdio: "ignore",
    detached: true
  });
  child.on("error", function () {
    // no browser to open: the address is printed
  });
  child.unref();
}

export async function main(argv: string[]): Promise<number> {
  const selfCheck = argv.includes("--self-check");
  const assets = loadAssets();
  const dir = privateTempDir();
  const running = selfCheck ? null : await findRunning(dir);
  if (running) {
    process.stdout.write(
      "TizenShelf Installer is already running. Its page is open in your browser.\nIf it is not, open " +
        running +
        "\n"
    );
    if (!argv.includes("--no-browser")) openInBrowser(running);
    return 0;
  }
  const deps = productionDeps(dir, assets);
  const engine = createEngine(deps);
  let latest: Latest | null = null;
  // The self-check touches no network: no update look either.
  if (!selfCheck) {
    void checkForUpdate({
      cacheFile: path.join(dir, "update-check.json"),
      now: () => Date.now()
    }).then(function (found) {
      latest = found;
    });
  }
  const ui = await startUiServer({
    engine,
    token: crypto.randomBytes(16).toString("hex"),
    update: () => latest
  });
  if (selfCheck) {
    // Used by the build to prove the single file works: no browser, no network.
    const page = await fetch(ui.url).then((response) => response.text());
    const ok =
      page.includes("TizenShelf Installer") &&
      assets.widget.length > 0 &&
      assets.authorCa.length > 0 &&
      assets.distributorCa.length > 0;
    await ui.close();
    engine.stop();
    process.stdout.write(ok ? "self-check ok\n" : "self-check failed\n");
    return ok ? 0 : 1;
  }
  const callback = watchSignIn(engine);
  // The computer joined or left a network: on the find step the search starts again by itself.
  let addresses = deps.addresses().join();
  const networks = setInterval(function () {
    const now = deps.addresses().join();
    if (now === addresses) return;
    addresses = now;
    if (engine.state().step === "find") void engine.act({ type: "scan" });
  }, NETWORK_POLL_MS);
  const unmark = markRunning(dir, ui.url);
  process.stdout.write(
    "TizenShelf Installer is open in your browser.\nIf it is not, open " + ui.url + "\n"
  );
  if (!argv.includes("--no-browser")) openInBrowser(ui.url);
  // Ended by the person (Ctrl-C, the window closed) or by itself once TizenShelf is on the TV.
  await Promise.race([
    new Promise<void>(function (resolve) {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    }),
    whenFinished(engine, ui)
  ]);
  clearInterval(networks);
  unmark();
  await ui.close();
  await callback.close();
  engine.stop();
  return 0;
}
