// SPDX-License-Identifier: GPL-3.0-only
// Two full views of the app page: the warning before a community app installs, and the report QR.

import { h, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { ReachPanel } from "./app-parts";
import { ScrollArea } from "./scroll";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { AppIcon, At, Button } from "./kit";
import { Qr } from "./search-qr";
import { FRAME, colX, ev, spanW, type } from "./tokens";

addStrings({
  "app.report": "Report this app",
  "app.reportLead":
    "Scan with your phone's camera to open a report form with this app and version already filled in. You need a GitHub account.",
  "app.reportNote": "A report never removes an app by itself: people look at it first.",
  "app.close": "Close"
});

export const REPORT_FORM =
  "https://github.com/tizenshelf/tizenshelf-catalog/issues/new?template=report-app.yml";

/** The prefilled issue form of the catalog's report-app.yml (its fields are `app` and `version`). */
export function reportUrl(id: string, version: string): string {
  return REPORT_FORM + "&app=" + encodeURIComponent(id) + "&version=" + encodeURIComponent(version);
}

addCss(
  [
    // the screen title of My apps and Settings, then one flowing column: 24 px under the title,
    // 40 px before the buttons
    ".ax-t{font-size:" +
      String(type.title) +
      "px;font-weight:700;letter-spacing:-.03em;line-height:1.1}",
    ".ax-p{margin-top:24px;font-size:" +
      String(type.body) +
      "px;line-height:1.4;color:" +
      ev.text2 +
      "}",
    ".ax-n{margin-top:24px;font-size:" +
      String(type.secondary) +
      "px;line-height:1.4;color:" +
      ev.muted +
      "}",
    ".ax-cw{margin-top:40px}",
    ".ax-a{margin-top:40px}",
    // what the app can reach, under the choice: the app page's own panel, in the same column
    ".ax-acc{margin-top:56px}"
  ].join("\n")
);

/** Both views start under the top bar; the left column runs to the safe area's bottom. */
const TOP = 156;
const COLUMN = FRAME.h - FRAME.safeY - TOP;

/** The full warning and the access list a community app shows before it installs. */
export function CommunityConfirm(props: {
  entry: CatalogEntry;
  onInstall: () => void;
  onCancel: () => void;
}): VNode {
  return (
    <div>
      <At x={colX(0)} y={TOP} w={spanW(8)} grid>
        <ScrollArea max={COLUMN} bleed={40}>
          <AppIcon id={props.entry.id} name={props.entry.name} size={144} />
          <div class="ax-t ax-cw">{t("community.warnTitle")}</div>
          <div class="ax-p">{t("community.warn")}</div>
          <div class="os-acts ax-a">
            <Button
              id="app-confirm-cancel"
              group="app-confirm"
              initial
              kind="secondary"
              label={t("community.cancel")}
              onSelect={props.onCancel}
            />
            <Button
              id="app-confirm-install"
              group="app-confirm"
              icon="down"
              label={t("community.installAnyway")}
              onSelect={props.onInstall}
            />
          </div>
          <div class="ax-acc">
            <ReachPanel entry={props.entry} />
          </div>
        </ScrollArea>
      </At>
    </div>
  );
}

/** The QR to the catalog's report form with the app id and version filled in. */
export function ReportView(props: {
  entry: CatalogEntry;
  version: string;
  onClose: () => void;
}): VNode {
  const url = reportUrl(props.entry.id, props.version);
  return (
    <div>
      <At x={colX(0)} y={TOP} w={spanW(6)} grid>
        <ScrollArea max={COLUMN} bleed={40}>
          <div class="ax-t">{t("app.report")}</div>
          <div class="ax-p">{t("app.reportLead")}</div>
          <div class="ax-n">{t("app.reportNote")}</div>
          <div class="os-acts ax-a">
            <Button
              id="app-report-close"
              group="app-report"
              initial
              kind="secondary"
              label={t("app.close")}
              onSelect={props.onClose}
            />
          </div>
        </ScrollArea>
      </At>
      <At x={colX(7)} y={TOP} grid>
        <Qr text={url} size={Math.round(spanW(4))} />
      </At>
    </div>
  );
}
