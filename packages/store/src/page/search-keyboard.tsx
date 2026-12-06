// SPDX-License-Identifier: GPL-3.0-only
// The on-screen keyboard for Search: digits, QWERTY, then Space, Delete and Clear. Each key is a
// focus item, so the D-pad walks it like a grid; `onChange` fires on every key so the results
// change as the query does. Latin letters in every language: app names are Latin.

import { h, type VNode } from "preact";
import { addCss } from "./css";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { ev, move } from "./tokens";

addStrings({
  "search.space": "Space",
  "search.delete": "Delete",
  "search.clear": "Clear"
});

export const KEY_ROWS = ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm"];
const KEY = 62;
const GAP = 8;
/** Ten keys and nine gaps. */
export const KB_W = 10 * KEY + 9 * GAP;
/** Where each row starts, so the letters sit under each other as on a real keyboard. */
const INSET = [0, 0, 35, 105];

/** The new query after a key; exported for tests. */
export function applyKey(value: string, key: string): string {
  if (key === "delete") return value.slice(0, -1);
  if (key === "clear") return "";
  if (key === "space") return value === "" || value.endsWith(" ") ? value : value + " ";
  return value + key;
}

export function Keyboard(props: { value: string; onChange: (value: string) => void }): VNode {
  const key = (id: string, label: string, width?: number): VNode => (
    <Focusable
      key={id}
      id={"kb-" + id}
      group="kb"
      initial={id === "q"}
      onSelect={() => {
        props.onChange(applyKey(props.value, id));
      }}
      class={"sk" + (width === undefined ? " act" : "")}
      style={width === undefined ? undefined : { width: width }}
    >
      <span>{label}</span>
    </Focusable>
  );
  return (
    <div class="sk-board">
      {KEY_ROWS.map((row, i) => (
        <div class="sk-row" key={row} style={{ paddingLeft: INSET[i] }}>
          {row.split("").map((c) => key(c, c, KEY))}
        </div>
      ))}
      <div class="sk-row">
        {key("space", t("search.space"))}
        {key("delete", t("search.delete"))}
        {key("clear", t("search.clear"))}
      </div>
    </div>
  );
}

addCss(
  [
    ".sk-board{width:" + String(KB_W) + "px}",
    // the keys keep their Latin order in every language
    ".sk-row{display:flex;direction:ltr}",
    ".sk-row+.sk-row{margin-top:" + String(GAP) + "px}",
    // the keys run left to right in every language, so this margin has no right-to-left twin
    ".sk-row>*+*{margin:0 0 0 " + String(GAP) + "px}",
    // the fill lifts behind the label; a key's label never moves
    ".sk{position:relative;flex:none;height:" +
      String(KEY) +
      "px;display:flex;align-items:center;justify-content:center;font-size:30px;font-weight:600;z-index:0}",
    ".sk:after{content:'';position:absolute;z-index:-1;left:0;top:0;right:0;bottom:0;border-radius:12px;background:rgba(255,255,255,.08);transition:" +
      move("transform", ev.ms.focus) +
      "}",
    // the bottom row: Delete and Clear as wide as their words, Space takes the rest
    ".sk.act{flex:1 0 auto;min-width:132px;padding:0 20px;font-size:24px;white-space:nowrap}",
    "#f-kb-space{flex-grow:9}",
    ".sk.f{color:" + ev.ink + "}",
    ".sk.f:after{background:" + ev.text + ";transform:scale(" + String(ev.lift.button) + ")}",
    // a wide key (Space, Delete, Clear) grows across by what a letter key does (about 2 px a side),
    // so its lifted fill keeps the grid's 6 px to the next key
    ".sk.act.f:after{transform:scale(1.01," + String(ev.lift.button) + ")}"
  ].join("\n")
);
