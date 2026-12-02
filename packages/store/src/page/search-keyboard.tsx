// The on-screen keyboard for Search: digits, QWERTY, space, delete, clear and done. Each key is a
// focus item, so the D-pad walks it like a grid; `onChange` fires on every key so results update
// as you type. Direction A: raised plate hanging 24 px outside the grid (776 px of keys), overlay keys, the focused
// key takes the focus colour (the ring would overlap its neighbours at a 10 px gap).
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { addCss } from "./css";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { colors, radius } from "./tokens";

addStrings({
  "search.space": "Space",
  "search.delete": "Delete",
  "search.clear": "Clear",
  "search.done": "Done"
});

export const KEY_ROWS = ["1234567890", "qwertyuiop", "asdfghjkl-", "zxcvbnm.'&"];
const GAP = 10;
/** Ten keys per row across 776 px, so the 24 px hang ends before the results column. */
export const KB_W = 776;
const UNIT = (KB_W - 9 * GAP) / 10;
const widthOf = (units: number): number => units * UNIT + (units - 1) * GAP;

/** The new query after a key; exported for tests. */
export function applyKey(value: string, key: string): string {
  if (key === "delete") return value.slice(0, -1);
  if (key === "clear") return "";
  if (key === "space") return value === "" || value.endsWith(" ") ? value : value + " ";
  return value + key;
}

export function Keyboard(props: {
  value: string;
  onChange: (value: string) => void;
  onDone: () => void;
}): VNode {
  const press = (key: string): void => {
    props.onChange(applyKey(props.value, key));
  };
  const key = (
    id: string,
    label: string,
    units: number,
    onSelect: () => void,
    wide?: string
  ): VNode => (
    <Focusable
      key={id}
      id={"kb-" + id}
      group="kb"
      onSelect={onSelect}
      class={"sk" + (wide ? " " + wide : "")}
      style={{ width: widthOf(units) }}
    >
      {label}
    </Focusable>
  );
  return (
    <div class="sk-board">
      {KEY_ROWS.map((row) => (
        <div class="sk-row" key={row}>
          {row.split("").map((c) =>
            key(c, c, 1, () => {
              press(c);
            })
          )}
        </div>
      ))}
      <div class="sk-row">
        {key(
          "space",
          t("search.space"),
          4,
          () => {
            press("space");
          },
          "act"
        )}
        {key(
          "delete",
          t("search.delete"),
          2,
          () => {
            press("delete");
          },
          "act"
        )}
        {key(
          "clear",
          t("search.clear"),
          2,
          () => {
            press("clear");
          },
          "act"
        )}
        {key("done", t("search.done"), 2, props.onDone, "act")}
      </div>
    </div>
  );
}

addCss(
  [
    ".sk-board{padding:24px;border-radius:" +
      String(radius.l) +
      "px;background:" +
      colors.raised +
      ";box-shadow:inset 0 1px 0 rgba(190,210,255,.10),0 2px 6px rgba(0,4,16,.55),0 18px 44px rgba(0,4,16,.55)}",
    ".sk-row{display:flex}",
    ".sk-row+.sk-row{margin-top:" + String(GAP) + "px}",
    ".sk-row>*+*{margin-left:" + String(GAP) + "px}",
    ".sk{flex:none;height:72px;display:flex;align-items:center;justify-content:center;border-radius:" +
      String(radius.s) +
      "px;background:" +
      colors.overlay +
      ";font-size:32px;font-weight:700;color:" +
      colors.text +
      "}",
    ".sk.act{font-size:24px}",
    ".sk.f{background:" + colors.focus + ";color:" + colors.onPlate + "}"
  ].join("\n")
);
