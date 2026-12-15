// SPDX-License-Identifier: GPL-3.0-only
// The dev loader: the page of a development app. It asks the developer's computer for the module's
// start page and opens it, so the module's files never live on the TV. Only apps packed by
// `tizenshelf dev` carry this file; store and catalog apps use shim.js.

// The dev server answers /__tizenshelf/hello (and so learns the TV reached it), then serves the
// module with a reload client added to every page. When the computer cannot be reached the page
// says which address it tried, and OK tries again.

import { drawStart, type StartScreen } from "./start-screen";

const HELLO_TIMEOUT_MS = 6000;
const OK_KEY = 13;

function ownScript(): HTMLScriptElement | null {
  const scripts = document.getElementsByTagName("script");
  for (let i = scripts.length - 1; i >= 0; i -= 1) {
    if ((scripts[i].getAttribute("src") || "").includes("dev-loader.js")) return scripts[i];
  }
  return null;
}

// The start screen (start-screen.ts) with the loader's own words, in English like the rest of
// the developer tools; none on a page without its root.
let screen: StartScreen | null | undefined;
function setStatus(name: string, text: string, still: boolean): void {
  if (screen === undefined) {
    const root = document.getElementById("os-start");
    screen = root
      ? drawStart(root, { name: name, entry: name, icon: "" }, { en: "{}" }, "en")
      : null;
  }
  if (screen) screen.say(text, still);
}

function registerKeys(keys: string): void {
  if (typeof tizen === "undefined" || keys === "") return;
  try {
    tizen.tvinputdevice.registerKeyBatch(keys.split(","));
  } catch {
    // A key the TV does not know must not stop the app.
  }
}

function connect(url: string, appPath: string, name: string): void {
  setStatus(name, "DEV " + name + ": reaching " + url + "…", false);
  const request = new XMLHttpRequest();
  let settled = false;
  const failed = function (): void {
    if (settled) return;
    settled = true;
    setStatus(
      name,
      "Cannot reach " + url + ". Allow that port in your computer's firewall, then press OK.",
      true
    );
    const retry = function (event: KeyboardEvent): void {
      if (event.keyCode !== OK_KEY) return;
      document.removeEventListener("keydown", retry);
      connect(url, appPath, name);
    };
    document.addEventListener("keydown", retry);
  };
  request.open("GET", url + "/__tizenshelf/hello");
  request.timeout = HELLO_TIMEOUT_MS;
  request.onload = function () {
    if (settled) return;
    if (request.status !== 200) {
      failed();
      return;
    }
    settled = true;
    location.replace(url + "/" + appPath);
  };
  request.onerror = failed;
  request.ontimeout = failed;
  request.send();
}

function main(): void {
  const script = ownScript();
  if (!script) return;
  const get = function (key: string): string {
    return script.getAttribute("data-" + key) || "";
  };
  registerKeys(get("keys"));
  connect(get("dev-url"), get("app-path"), get("name"));
}

main();
