// SPDX-License-Identifier: GPL-3.0-only
// Full views of the app page: the warning before a community app installs, the questions before a
// removal and before an update that removes the app first, the report QR and the app's addresses as QR codes for a phone.

import { h, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { Effects, ReachList } from "./app-parts";
import { isPreview } from "./entry-info";
import { ScrollArea } from "./scroll";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { AppIcon, At, Button } from "./kit";
import { phoneText, Qr } from "./search-qr";
import type { PhoneLink } from "./api";
import { FRAME, colX, ev, spanW, type } from "./tokens";

addStrings({
  "preview.warnTitle": "This app is not in the catalog",
  "preview.warn": "Nobody checked it. Install it only to test it, and remove it when you are done.",
  "replace.ask": "Remove {name} and install it again?",
  "replace.why":
    "An earlier TizenShelf installed it with another certificate. The TV takes the new version only once that copy is removed.",
  "replace.lost": "This deletes the app's data on the TV, such as its sign-ins.",
  "replace.yes": "Remove and install",
  "replace.no": "Not now",
  "app.report": "Report this app",
  "app.phone": "Open on your phone",
  "app.phoneLead": "Scan a code with your phone's camera.",
  "app.phoneLeadApp": "The first code opens {name} in TizenShelf on your phone.",
  "app.phoneApp": "{name} in TizenShelf",
  "app.phoneCode": "Code {code}",
  "app.homepage": "Website",
  "app.sourceCode": "Source code",
  "app.support": "Support",
  "app.privacy": "Privacy",
  "app.authorPage": "Developer",
  "app.reportLead":
    "Scan with your phone's camera to open a report form with this app and version already filled in. You need a GitHub account.",
  "app.reportNote": "A report never removes an app by itself: people look at it first.",
  "app.close": "Close"
});

const REPORT_FORM =
  "https://github.com/tizenshelf/tizenshelf-catalog/issues/new?template=report-app.yml";

/** The prefilled issue form of the catalog's report-app.yml (its fields are `app` and `version`). */
export function reportUrl(id: string, version: string): string {
  return REPORT_FORM + "&app=" + encodeURIComponent(id) + "&version=" + encodeURIComponent(version);
}

/** The side of a QR code: five fit across the grid. */
const QR = 296;

addCss(
  [
    // the screen title of My apps and Settings, then one flowing column: 24 px under the title,
    // 40 px before the buttons
    ".ax-t{font-size:" +
      String(type.title) +
      "px;font-weight:700;letter-spacing:-.03em;line-height:1.1}",
    ".ax-p{margin-top:24px;line-height:1.4;color:" + ev.text2 + "}",
    ".ax-n{margin-top:24px;font-size:" +
      String(type.secondary) +
      "px;line-height:1.4;color:" +
      ev.muted +
      "}",
    ".ax-cw{margin-top:40px}",
    ".ax-a{margin-top:40px}",
    // what the app can reach, under the choice: the app page's own panel, in the same column
    ".ax-acc{margin-top:16px}",
    // the codes side by side, each with its name and address under it
    ".ax-qrs{display:flex;margin-top:56px}",
    ".ax-qr{flex:0 0 auto;width:" + String(QR) + "px;margin-right:48px}",
    ".ax-qr b{display:block;margin-top:20px;word-wrap:break-word;font-weight:600}",
    ".ax-qr em{display:block;margin-top:4px;font-style:normal;font-size:" +
      String(type.secondary) +
      "px;line-height:1.35;word-wrap:break-word;color:" +
      ev.muted +
      "}"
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
  // (a reviewed app asks only because any device on the Wi-Fi can reach it)
  const [title, lead] = isPreview(props.entry)
    ? ["preview.warnTitle", "preview.warn"]
    : props.entry.badge === "community"
      ? ["community.warnTitle", "community.warn"]
      : ["app.fx.listens", "app.fx.listensDetail"];
  return (
    <div>
      <At x={colX(0)} y={TOP} w={spanW(8)} grid>
        <ScrollArea max={COLUMN} bleed={40}>
          <AppIcon id={props.entry.id} name={props.entry.name} size={144} />
          <div class="ax-t ax-cw">{t(title)}</div>
          <div class="ax-p">{t(lead)}</div>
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
            <Effects entry={props.entry} />
            <ReachList entry={props.entry} />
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

/** The app's addresses: Website (unless it is the source), source code, support, privacy, its maker's page. */
export function linksOf(e: CatalogEntry): [string, string][] {
  const l = e.links ?? {};
  const out: [string, string][] = [];
  if (l.homepage && l.homepage !== l.source) out.push([t("app.homepage"), l.homepage]);
  if (l.source) out.push([t("app.sourceCode"), l.source]);
  if (l.support) out.push([t("app.support"), l.support]);
  if (l.privacy) out.push([t("app.privacy"), l.privacy]);
  if (e.author.url) out.push([t("app.authorPage"), e.author.url]);
  return out;
}

// An address as people read it: no scheme, no trailing slash.
function linkText(url: string): string {
  // a long address breaks after a slash, not inside a word
  return url
    .replace(/^https:\/\//, "")
    .replace(/\/$/, "")
    .replace(/\//g, "/\u200b");
}

/** The app's addresses as QR codes: the TV has no browser, a phone does. */
export function PhoneView(props: {
  entry: CatalogEntry;
  /** The phone page: its code comes first and opens this app there. */
  phone: PhoneLink | null;
  onClose: () => void;
}): VNode {
  const e = props.entry;
  const p = props.phone;
  return (
    <div>
      <At x={colX(0)} y={TOP} w={spanW(12)} grid>
        <div class="ax-t">{t("app.phone")}</div>
        <div class="ax-p">
          <bdi>{p ? t("app.phoneLeadApp", { name: e.name }) : t("app.phoneLead")}</bdi>
        </div>
        <div class="ax-qrs">
          {p ? (
            <div class="ax-qr">
              <Qr text={phoneText(p) + "/" + e.id} size={QR} />
              <b>
                <bdi>{t("app.phoneApp", { name: e.name })}</bdi>
              </b>
              <em>{t("app.phoneCode", { code: p.code })}</em>
            </div>
          ) : null}
          {linksOf(props.entry).map(([title, url]) => (
            <div key={title} class="ax-qr">
              <Qr text={url} size={QR} />
              <b>{title}</b>
              <em>{"\u202a" + linkText(url) + "\u202c"}</em>
            </div>
          ))}
        </div>
        <div class="os-acts ax-a">
          <Button
            id="app-phone-close"
            group="app-phone"
            initial
            kind="secondary"
            label={t("app.close")}
            onSelect={props.onClose}
          />
        </div>
      </At>
    </div>
  );
}

/** The question before an update that must remove the app first: Not now is where focus starts. */
export function ReplaceConfirm(props: {
  entry: CatalogEntry;
  onReplace: () => void;
  onCancel: () => void;
}): VNode {
  return (
    <div>
      <At x={colX(0)} y={TOP} w={spanW(10)} grid>
        <ScrollArea max={COLUMN} bleed={40}>
          <AppIcon id={props.entry.id} name={props.entry.name} size={144} />
          <div class="ax-t ax-cw">
            <bdi>{t("replace.ask", { name: props.entry.name })}</bdi>
          </div>
          <div class="ax-p">{t("replace.why")}</div>
          <div class="ax-p">{t("replace.lost")}</div>
          <div class="os-acts ax-a">
            <Button
              id="app-replace-no"
              group="app-replace"
              initial
              kind="secondary"
              label={t("replace.no")}
              onSelect={props.onCancel}
            />
            <Button
              id="app-replace-yes"
              group="app-replace"
              label={t("replace.yes")}
              onSelect={props.onReplace}
            />
          </div>
        </ScrollArea>
      </At>
    </div>
  );
}

/** The question before an app leaves the TV: Keep is where focus starts. */
export function RemoveConfirm(props: {
  entry: CatalogEntry;
  onRemove: () => void;
  onCancel: () => void;
}): VNode {
  return (
    <div>
      <At x={colX(0)} y={TOP} w={spanW(8)} grid>
        <AppIcon id={props.entry.id} name={props.entry.name} size={144} />
        <div class="ax-t ax-cw">
          <bdi>{t("myApps.removeAsk", { name: props.entry.name })}</bdi>
        </div>
        <div class="os-acts ax-a">
          <Button
            id="app-remove-keep"
            group="app-remove"
            initial
            kind="secondary"
            label={t("myApps.keep")}
            onSelect={props.onCancel}
          />
          <Button
            id="app-remove-yes"
            group="app-remove"
            label={t("common.remove")}
            onSelect={props.onRemove}
          />
        </div>
      </At>
    </div>
  );
}
