// Two full views of the app page: the warning before a community app installs, and the report QR.
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { AccessList } from "./app-parts";
import { ScrollArea } from "./scroll";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { AppIcon, At, Button } from "./kit";
import { Qr } from "./search-qr";
import { FRAME, colors, colX, hang, spanW } from "./tokens";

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
    ".ax-t{font-size:64px;font-weight:800;letter-spacing:-.03em;line-height:1.05}",
    ".ax-p{font-size:30px;line-height:1.4;color:" + colors.text2 + "}",
    ".ax-n{font-size:24px;line-height:1.4;color:" + colors.muted + "}",
    ".ax-u{font-size:22px;word-wrap:break-word;color:" + colors.muted + "}",
    ".ax-w{display:flex;align-items:center;color:" + colors.warn + "}",
    ".ax-w>*+*{margin-left:16px}",
    // one flowing column that keeps the approved rows (title at y 230, warning at 400, buttons at
    // 640; report: lead at 230, note at 470, button at 640) and grows when a translation is longer
    ".ax-cw{margin-top:38px;min-height:146px}",
    ".ax-cp{margin-top:24px;min-height:216px}",
    ".ax-rt{min-height:110px}",
    ".ax-rp{margin-top:24px;min-height:216px}",
    ".ax-rn{margin-top:24px;min-height:146px}",
    ".ax-a{margin-top:24px}"
  ].join("\n")
);

/** The left column's room, from y 96 to the safe area's bottom. */
const COLUMN = FRAME.h - FRAME.safeY - 96;

/** The full warning and the access list a community app shows before it installs. */
export function CommunityConfirm(props: {
  entry: CatalogEntry;
  onInstall: () => void;
  onCancel: () => void;
}): VNode {
  const acc = hang(colX(7), spanW(5), 28);
  return (
    <div>
      <At x={colX(0)} y={96} w={spanW(6)} grid>
        <ScrollArea max={COLUMN} bleed={40}>
          <div class="ax-w">
            <Icon name="warn" size={56} />
            <AppIcon id={props.entry.id} name={props.entry.name} size={96} />
          </div>
          <div class="ax-t ax-cw">{t("community.warnTitle")}</div>
          <div class="ax-p ax-cp">{t("community.warn")}</div>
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
        </ScrollArea>
      </At>
      <AccessList entry={props.entry} x={acc.x} y={96} w={acc.w} max={FRAME.h - FRAME.safeY - 96} />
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
      <At x={colX(0)} y={96} w={spanW(6)} grid>
        <ScrollArea max={COLUMN} bleed={40}>
          <div class="ax-t ax-rt">{t("app.report")}</div>
          <div class="ax-p ax-rp">{t("app.reportLead")}</div>
          <div class="ax-n ax-rn">{t("app.reportNote")}</div>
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
      <At x={colX(7)} y={96} grid>
        <Qr text={url} size={Math.round(spanW(4))} />
      </At>
      <At x={colX(7)} y={96 + Math.round(spanW(4)) + 24} w={spanW(5)} grid class="ax-u">
        {url}
      </At>
    </div>
  );
}
