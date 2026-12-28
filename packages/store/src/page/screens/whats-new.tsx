// SPDX-License-Identifier: GPL-3.0-only
// What is new: once, on the first open after the store updated itself, the lines of its catalog
// entry's `changes` (state.ts opens it). A scene of its own, as first run is: one button.

import { h, type VNode } from "preact";
import { addCss } from "../css";
import { SELF_ID } from "../board-model";
import { directionOf, entryById, versionOf, versionWords } from "../entry-info";
import { addStrings, t } from "../i18n";
import { At, Button } from "../kit";
import { registerScreen, router } from "../router";
import { ScrollArea } from "../scroll";
import { useStore } from "../state";
import { FRAME, TOP, colX, ev, spanW, type as typeScale } from "../tokens";

addStrings({
  "whatsNew.title": "New in TizenShelf {v}",
  "whatsNew.ok": "OK"
});

const ROOM = FRAME.h - FRAME.safeY - TOP;

/** The lines of a `changes` text, without their list marks. */
const changeLines = (changes: string): string[] =>
  changes
    .split("\n")
    .map((line) => line.replace(/^[-*]\s*/, "").trim())
    .filter(Boolean);

function WhatsNew(): VNode | null {
  const store = useStore();
  const e = entryById(store.state, SELF_ID);
  if (!e?.changes) return null;
  return (
    <At x={colX(0)} y={TOP} w={spanW(8)}>
      <ScrollArea max={ROOM} bleed={40}>
        {/* Voice Guide reads the title and the lines with OK, which has the focus */}
        <div role="dialog" aria-labelledby="wn-h" aria-describedby="wn-l">
          <h1 id="wn-h" class="os-fr-h">
            {t("whatsNew.title", { v: versionWords(versionOf(e)) })}
          </h1>
          <ul id="wn-l" class="wn-l">
            {changeLines(e.changes).map((line, i) => (
              <li key={String(i)}>
                <bdi dir={directionOf(line)}>{line}</bdi>
              </li>
            ))}
          </ul>
          <div class="os-sacts wn-a">
            <Button
              id="wn-ok"
              initial
              label={t("whatsNew.ok")}
              onSelect={() => {
                router.go("home");
              }}
            />
          </div>
        </div>
      </ScrollArea>
    </At>
  );
}

registerScreen({
  name: "whats-new",
  parent: "home",
  scene: true,
  render: function () {
    return <WhatsNew />;
  }
});

addCss(
  ".wn-l{margin:40px 0 0;padding:0;list-style:none;max-width:" +
    String(spanW(7)) +
    "px}" +
    ".wn-l li{padding:20px 0;border-top:1px solid " +
    ev.sep +
    ";font-size:" +
    String(typeScale.body) +
    "px;line-height:1.4;color:" +
    ev.text2 +
    "}" +
    ".wn-l li:first-child{border-top:0;padding-top:0}" +
    ".wn-a{margin-top:40px}"
);
