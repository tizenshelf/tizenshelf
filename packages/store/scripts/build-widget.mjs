// SPDX-License-Identifier: GPL-3.0-only
// Builds the store widget: the service bundled for Node 4 and ES5, the page files,
// config.xml, and the unsigned archive packages/store/out/tizenshelf-unsigned.bin.
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "acorn";
import { build } from "esbuild";
import { buildPage } from "./build-page.mjs";
import { buildPhone } from "./build-phone.mjs";
import { notices, npmPackages } from "../../../scripts/notices.mjs";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// The service is joined from the ES module copies tsc writes next to the CommonJS ones (the same
// ES5 code): esbuild then puts every module in one scope and leaves out what nothing uses, where
// CommonJS modules would each stay whole behind an exports object. Tests load the CommonJS copies.
// Node's own modules stay plain require() calls, as in the CommonJS copies: imported as ES modules,
// each import site would copy the whole module into an object of getters, slowing the start.
const esm = {
  name: "esm",
  setup(build) {
    const packages = path.join(root, "..");
    build.onResolve({ filter: /^@tizenshelf\/(core\/dist|runtime\/build)\// }, (args) => {
      const [, pkg, rest] = /^@tizenshelf\/(core|runtime)\/(?:dist|build)\/(.*)$/.exec(args.path);
      return { path: path.join(packages, pkg, "build", "esm", rest + ".js") };
    });
    build.onLoad({ filter: /[\\/]build[\\/]esm(-service)?[\\/].*\.js$/ }, (args) => ({
      contents: readFileSync(args.path, "utf8").replace(
        /^import \* as (\w+) from "([a-z_]+)";$/gm,
        'var $1 = require("$2");'
      ),
      loader: "js"
    }));
  }
};

/** The third-party code and font in the widget, for its licence notices (scripts/notices.mjs). */
export function thirdParty() {
  return [
    ...npmPackages(["packages/store"]),
    {
      name: "Overpass font",
      licence: "OFL-1.1",
      dir: path.join(root, "..", "runtime", "fonts"),
      files: ["OFL.txt"]
    }
  ];
}

export const PACKAGE_ID = "TizenShelf";
export const PRIVILEGES = [
  "http://tizen.org/privilege/internet",
  "http://tizen.org/privilege/application.launch",
  "http://tizen.org/privilege/tv.inputdevice",
  "http://tizen.org/privilege/filesystem.read",
  "http://tizen.org/privilege/filesystem.write",
  // tells which version an app is that an earlier store installed (Tizen 6.0 asks for it)
  "http://tizen.org/privilege/application.info",
  // partner level, as the certificate Samsung makes for the installer: tells which key signed an app
  "http://tizen.org/privilege/appmanager.certificate",
  "http://developer.samsung.com/privilege/productinfo"
];
// The page talks to the service on the loopback only; kept icons and screenshots come from it too,
// and the key art it draws itself is shown from blob: addresses.
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob: http://127.0.0.1:2790 http://localhost:2790; font-src 'self'; " +
  "connect-src http://127.0.0.1:2790 http://localhost:2790";

/**
 * The widget version of the store itself: the release's version (TIZENSHELF_VERSION, say a tag's
 * "v0.2.0") or this package's own, as plain x.y.z with no suffix. The catalog names a release by
 * the same number, so an installed store and its own catalog entry compare equal. All zeros is not
 * a version Tizen takes, so that becomes 0.0.1.
 */
export function widgetVersion(env = process.env) {
  const own = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
  const match = /^v?(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:[-+].*)?$/.exec(
    env.TIZENSHELF_VERSION || own
  );
  if (!match) throw new Error("The version is not x.y.z: " + (env.TIZENSHELF_VERSION || own));
  const parts = [match[1], match[2], match[3]].map(Number);
  return parts.every((part) => part === 0) ? "0.0.1" : parts.join(".");
}

/** Bundles the service, writes the widget files and the unsigned archive; returns where they are. */
export async function buildWidget(options = {}) {
  const env = options.env ?? process.env;
  const outDir = options.outDir ?? path.join(root, "out");
  if (env.TIZENSHELF_RELEASE === "1" && env.TIZENSHELF_TEST_BUILD === "1") {
    throw new Error("A release build cannot be a test build: unset TIZENSHELF_TEST_BUILD");
  }
  // Without the tag the store would call itself 0.0.1: it never matches its catalog entry, so the
  // TV shows it unlisted, nameless and never updated.
  if (
    env.TIZENSHELF_RELEASE === "1" &&
    !/^v\d+\.\d+\.\d+(?:[-+].*)?$/.test(env.TIZENSHELF_VERSION ?? "")
  ) {
    throw new Error("A release build needs TIZENSHELF_VERSION set to its tag, such as v0.5.2");
  }
  const testConfigFile = env.TIZENSHELF_TEST_CONFIG;
  if (testConfigFile && env.TIZENSHELF_TEST_BUILD !== "1") {
    throw new Error("TIZENSHELF_TEST_CONFIG only goes into a test build (TIZENSHELF_TEST_BUILD=1)");
  }
  const stage = path.join(outDir, "widget");
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(path.join(stage, "service"), { recursive: true });

  await build({
    // Tizen calls the service's CommonJS exports; an ES module entry would end in ES2015 syntax.
    stdin: {
      contents:
        'import { onStart, onRequest, onStop, onExit } from "./index.js";\n' +
        "module.exports = { onStart: onStart, onRequest: onRequest, onStop: onStop, onExit: onExit };",
      resolveDir: path.join(root, "build", "esm-service", "service")
    },
    outfile: path.join(stage, "service", "service.js"),
    bundle: true,
    plugins: [esm],
    format: "cjs",
    platform: "node",
    target: "es5",
    logLevel: "warning",
    legalComments: "none",
    // Code a test build alone may run (the http packages of a throwaway catalog) is not even
    // shipped in another build.
    dropLabels: env.TIZENSHELF_TEST_BUILD === "1" ? [] : ["TEST_BUILD_ONLY"],
    define: {
      TIZENSHELF_TEST_BUILD: env.TIZENSHELF_TEST_BUILD === "1" ? "true" : "false",
      TIZENSHELF_RELEASE_BUILD: env.TIZENSHELF_RELEASE === "1" ? "true" : "false",
      // The mirrors and trusted root of a throwaway catalog, for a laptop check on a TV.
      TIZENSHELF_TEST_CONFIG: testConfigFile
        ? JSON.stringify(JSON.stringify(JSON.parse(readFileSync(testConfigFile, "utf8"))))
        : "undefined"
    }
  });
  const service = readFileSync(path.join(stage, "service", "service.js"), "utf8");
  // The service runs on Node 4.4.3: anything past ES5 is a bug.
  parse(service, { ecmaVersion: 5 });

  // The updater helper: the store builds, signs and installs this small package to update itself.
  mkdirSync(path.join(stage, "helper"), { recursive: true });
  await build({
    entryPoints: [path.join(root, "build", "helper", "service.js")],
    outfile: path.join(stage, "helper", "service.js"),
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "es5",
    logLevel: "warning",
    legalComments: "none"
  });
  for (const name of ["config.xml", "index.html", "page.js", "wrt.js"]) {
    copyFileSync(path.join(root, "helper", name), path.join(stage, "helper", name));
  }
  copyFileSync(path.join(root, "assets", "launcher.png"), path.join(stage, "helper", "icon.png"));
  parse(readFileSync(path.join(stage, "helper", "service.js"), "utf8"), { ecmaVersion: 5 });
  parse(readFileSync(path.join(stage, "helper", "page.js"), "utf8"), { ecmaVersion: 5 });

  // The root certificates that a TV's own list lacks (ca/README.md).
  mkdirSync(path.join(stage, "ca"), { recursive: true });
  copyFileSync(path.join(root, "ca", "roots.pem"), path.join(stage, "ca", "roots.pem"));

  // What the store packs into every app it installs: the page shim, the service runtime, the start screen.
  const runtimeDist = path.join(root, "..", "runtime", "dist");
  mkdirSync(path.join(stage, "runtime"), { recursive: true });
  for (const name of readdirSync(runtimeDist).filter((file) => file !== "files.js")) {
    copyFileSync(path.join(runtimeDist, name), path.join(stage, "runtime", name));
  }

  // A test build packs apps whose runtime also publishes the DevTools port they open (test builds only).
  if (env.TIZENSHELF_TEST_BUILD === "1") {
    await build({
      entryPoints: [path.join(root, "..", "runtime", "build", "service", "index.js")],
      outfile: path.join(stage, "runtime", "service.js"),
      bundle: true,
      format: "cjs",
      platform: "node",
      target: "es5",
      logLevel: "warning",
      legalComments: "none",
      define: { TIZENSHELF_TEST_BUILD: "true" }
    });
    parse(readFileSync(path.join(stage, "runtime", "service.js"), "utf8"), { ecmaVersion: 5 });
  }

  await buildPage(stage);
  await buildPhone(path.join(stage, "phone"));
  copyFileSync(path.join(root, "assets", "launcher.png"), path.join(stage, "icon.png"));
  copyFileSync(path.join(root, "assets", "black.mp4"), path.join(stage, "black.mp4"));
  writeFileSync(
    path.join(stage, "config.xml"),
    core.configXml.buildConfigXml({
      packageId: PACKAGE_ID,
      appName: "TizenShelf",
      version: widgetVersion(env),
      widgetId: "https://tizenshelf.github.io/tizenshelf",
      contentSrc: "index.html",
      icon: "icon.png",
      privileges: PRIVILEGES,
      accessOrigins: ["*"],
      allowNavigation: [],
      csp: CSP,
      // (the two others: src/page/address.ts)
      service: {
        id: PACKAGE_ID + ".Svc",
        more: [PACKAGE_ID + ".SvcA", PACKAGE_ID + ".SvcB"],
        src: "service/service.js",
        name: "TizenShelf Service"
      }
    })
  );

  // The licences of the third-party code and the font in the widget.
  writeFileSync(
    path.join(stage, "THIRD-PARTY-NOTICES.txt"),
    notices("The TizenShelf store includes the following third-party software.", thirdParty())
  );

  const files = [];
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) walk(full, prefix + entry + "/");
      else files.push({ name: prefix + entry, data: readFileSync(full) });
    }
  };
  walk(stage, "");
  const archive = core.zip.writeZip(files);
  const file = path.join(outDir, "tizenshelf-unsigned.bin");
  writeFileSync(file, archive);
  return { stage, file };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { file } = await buildWidget();
  console.log("store widget built: " + path.relative(process.cwd(), file));
}
