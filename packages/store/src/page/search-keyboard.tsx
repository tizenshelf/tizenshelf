// SPDX-License-Identifier: GPL-3.0-only
// The on-screen keyboard for Search: three rows of letters with the wide keys beside them, so every
// key is at most three presses above the results. Each key is a focus item; `onKey` hears every
// key. "123" turns the top row into numbers in place (the remote's number keys type too).
// "TV keyboard" opens the TV's own. Latin letters in every language: app names are Latin.

import { Fragment, h, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { addCss } from "./css";
import { focus } from "./focus";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { Label } from "./kit";
import { ev, move } from "./tokens";

addStrings({
  "search.space": "Space",
  "search.delete": "Delete",
  "search.clear": "Clear",
  "search.tvKeyboard": "TV keyboard"
});

const NUMBERS = "1234567890";
/**
 * Each row's letters and where it starts: about half a key further in than the row above, so that
 * Down and then Up comes back to the same key (at exactly half, two keys are equally near).
 */
const ROWS: [string, number][] = [
  ["qwertyuiop", 0],
  ["asdfghjkl", 44],
  ["zxcvbnm", 136]
];
const KEY = { w: 84, h: 64, x: 92, y: 72 };
/** A focused key grows by 2 px a side: 6 px stay clear to the keys beside it. */
const LIFT = 1.055;
/** Where the wide keys start, and the keyboard's own size. */
const WIDE = 928;
export const KB = { w: 1264, h: 2 * KEY.y + KEY.h };
/** The longest query a person can type. */
const MAX = 40;

/** The new query after a key; exported for tests. */
export function applyKey(value: string, key: string): string {
  if (key === "delete") return value.slice(0, -1);
  if (key === "clear") return "";
  if (key === "space") return value === "" || value.endsWith(" ") ? value : value + " ";
  return (value + key).slice(0, MAX);
}

/** The TV's own keyboard: its Done and Cancel, and Enter. */
const IME_ENDS = [65376, 65385, 13];

export function Keyboard(props: {
  /** The focus starts on its first key (not when it stays on Search's tab). */
  initial: boolean;
  /** Not yet: only the first two rows of letters, where the focus comes in. */
  whole: boolean;
  /** The query now, for the TV's own keyboard to go on from. */
  value: () => string;
  onKey: (key: string) => void;
  /** What the TV's own keyboard wrote: the whole query. */
  onText: (text: string) => void;
}): VNode {
  const [numbers, setNumbers] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // (the field keeps the TV's keyboard only while its own key has the focus)
  useEffect(
    () =>
      focus.onChange(() => {
        if (field.current && document.activeElement === field.current) field.current.blur();
      }),
    []
  );
  const key = (
    id: string,
    at: [number, number],
    width: number,
    onSelect: () => void,
    label: string
  ): VNode => (
    <Focusable
      key={id}
      id={"kb-" + id}
      group="kb"
      initial={props.initial && id === "g"}
      remembered={id === "g"}
      onSelect={onSelect}
      class={"sk" + (width > KEY.w ? " wide" : "")}
      style={{ left: at[0], top: at[1] * KEY.y, width: width }}
    >
      {width > KEY.w ? <Label text={label} /> : <span>{label}</span>}
    </Focusable>
  );
  const wide = (id: string, x: number, row: number, width: number, label: string): VNode =>
    key(
      id,
      [WIDE + x, row],
      width,
      () => {
        props.onKey(id);
      },
      label
    );
  return (
    <div class="sk-board" data-rows>
      {(props.whole ? ROWS : ROWS.slice(0, 2)).map(([row, inset], j) =>
        row.split("").map((letter, i) => {
          // (the same key with another sign: nothing is made or placed again)
          const c = numbers && j === 0 ? NUMBERS.charAt(i) : letter;
          return key(
            letter,
            [inset + i * KEY.x, j],
            KEY.w,
            () => {
              props.onKey(c);
            },
            c
          );
        })
      )}
      {props.whole ? (
        <Fragment>
          {wide("delete", 0, 0, 164, t("search.delete"))}
          {wide("clear", 172, 0, 164, t("search.clear"))}
          {wide("space", 0, 1, 336, t("search.space"))}
          {key(
            "123",
            [WIDE, 2],
            92,
            () => {
              setNumbers(!numbers);
            },
            numbers ? "abc" : "123"
          )}
          {key(
            "tv",
            [WIDE + 100, 2],
            236,
            () => {
              const el = field.current;
              if (!el) return;
              el.value = props.value();
              // (its keyboard may have been closed with the field still in use)
              el.blur();
              el.focus();
            },
            t("search.tvKeyboard")
          )}
        </Fragment>
      ) : null}
      <input
        ref={field}
        class="sk-tv"
        type="text"
        tabIndex={-1}
        aria-hidden="true"
        maxLength={MAX}
        onInput={(e) => {
          props.onText(e.currentTarget.value.slice(0, MAX));
        }}
        onKeyDown={(e) => {
          if (!IME_ENDS.includes(e.keyCode)) return;
          e.stopPropagation();
          e.currentTarget.blur();
        }}
      />
    </div>
  );
}

addCss(
  [
    // (placed from the left in every language: the keys keep their Latin order)
    ".sk-board{position:relative;direction:ltr;width:" +
      String(KB.w) +
      "px;height:" +
      String(KB.h) +
      "px}",
    // the fill lifts behind the label; a key's label never moves
    ".sk{position:absolute;height:" +
      String(KEY.h) +
      "px;display:flex;align-items:center;justify-content:center;font-size:30px;font-weight:600;z-index:0}",
    ".sk:after{content:'';position:absolute;z-index:-1;left:0;top:0;right:0;bottom:0;border-radius:12px;background:rgba(255,255,255,.08);transition:" +
      move("transform", ev.ms.focus) +
      "}",
    ".sk>*{position:relative;top:.1em}",
    ".sk.wide{padding:0 8px;font-size:24px}",
    ".sk.f{color:" + ev.ink + "}",
    ".sk.f:after{background:" + ev.text + ";transform:scale(" + String(LIFT) + ")}",
    // a wide key grows across by what a letter key does (about 2 px a side), so its lifted fill
    // keeps the grid's room to the next key
    ".sk.wide.f:after{transform:scale(1.012," + String(LIFT) + ")}",
    // pressed: down to its size at rest, as a button (css.ts)
    ".sk.f.p:after{transform:scale(1);transition-duration:" + String(ev.ms.press) + "ms}",
    // the field behind the TV's own keyboard: it holds the words, the title shows them
    // (over the frame's middle: the browser moves the page up for a field that the TV's keyboard covers)
    ".sk-tv{position:absolute;left:0;top:-300px;width:1px;height:1px;padding:0;border:0;opacity:0}"
  ].join("\n")
);
