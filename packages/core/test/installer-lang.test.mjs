// SPDX-License-Identifier: GPL-3.0-only
// Every installer translation (src/installer-lang/*.json) against the English table: every key and no other,
// the same values ({1}, {2}), bold parts and remote keys, and a text for each device where English
// names the device.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { INSTALLER_STRINGS } from "../dist/installer-strings.js";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "installer-lang");
const storeDir = path.join(dir, "..", "..", "..", "store", "src", "page", "lang");
const DEVICE_WORDS = /\{(here|Here|network|theNetwork)\}/;
const marks = (text) => (text.match(/\{[12]\}|<\/?b>|\[[^\]]+\]/g) ?? []).sort().join(" ");

for (const file of fs.readdirSync(dir).filter((name) => name.endsWith(".json"))) {
  test("installer strings in " + file, () => {
    const table = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    for (const key of Object.keys(INSTALLER_STRINGS)) {
      assert.ok(key in table, file + ": no translation of " + key);
    }
    // These sentences send the person through the store's own menu: its words, in this language.
    const store = JSON.parse(fs.readFileSync(path.join(storeDir, file), "utf8"));
    for (const [key, names] of Object.entries({
      unproven_check: ["rail.settings", "settings.health"],
      update_list: ["rail.myApps", "myApps.tab.updates"],
      update_go: ["common.update"]
    })) {
      for (const name of names) {
        assert.ok(table[key].includes("<b>" + store[name] + "</b>"), file + ": no " + store[name]);
      }
    }
    for (const [key, value] of Object.entries(table)) {
      const english = INSTALLER_STRINGS[key];
      assert.ok(typeof english === "string", file + ": no English key " + key);
      const texts = DEVICE_WORDS.test(english) ? [value.computer, value.phone] : [value];
      for (const text of texts) {
        assert.ok(typeof text === "string" && text.length > 0, file + ": " + key + " has no text");
        assert.doesNotMatch(text, /\{[^12]/, file + ": " + key + " has a name in braces");
        assert.equal(
          marks(text),
          marks(english),
          file + ": " + key + " changes {1}, <b> or [keys]"
        );
      }
    }
  });
}
