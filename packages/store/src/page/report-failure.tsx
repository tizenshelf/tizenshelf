// SPDX-License-Identifier: GPL-3.0-only
// The report of a failed job as a QR code: the phone opens a new issue in the store's repository
// with the facts filled in (the form's fields: .github/ISSUE_TEMPLATE/tv.yml). The screen lists
// exactly the facts the code holds; nothing leaves the TV unless the person sends the form.

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { StoreState } from "./api";
import { ScrollArea } from "./scroll";
import { addCss } from "./css";
import { SELF_ID } from "./board-model";
import { versionWords } from "./entry-info";
import { addStrings, t } from "./i18n";
import { At, Button } from "./kit";
import { Qr } from "./search-qr";
import type { Failure } from "./state";
import { FRAME, colX, ev, spanW, type } from "./tokens";

addStrings({
  "report.title": "Report this failure",
  "report.lead":
    "Scan the code with your phone. It opens a form on GitHub with these facts filled in. You need a GitHub account.",
  "report.note":
    "The code holds only these facts. Nothing leaves the TV until you send the form on your phone.",
  "report.model": "TV model",
  "report.software": "TV software",
  "report.store": "TizenShelf",
  "report.error": "Error",
  "report.step": "Step",
  "report.step.install": "Install of {app}",
  "report.step.update": "Update of {app}",
  "report.step.remove": "Removal of {app}",
  "report.step.undo": "Undo of {app}"
});

const FORM = "https://github.com/tizenshelf/tizenshelf/issues/new?template=tv.yml";

/** The facts a report holds, each as the TV or the service gave it. */
export interface ReportFacts {
  model?: string;
  software?: string;
  store?: string;
  code: string;
  kind: string;
  app: string;
  version?: string;
}

/**
 * The form's field ids, in order, with the longest value each may carry (the TV's software keeps
 * its end, which names the firmware, from a whole word on). With every field at its longest the address is 242
 * characters: a QR code of version 11 at most, which a phone reads from across the room on the
 * 560 px plate.
 */
const FIELDS: [keyof ReportFacts, string, number][] = [
  ["model", "m", 16],
  ["software", "f", -24],
  ["store", "v", 16],
  ["code", "e", 32],
  ["kind", "s", 10],
  ["app", "a", 40],
  ["version", "w", 16]
];

/**
 * A value as the address carries it: only letters, digits, dot, dash and underscore (characters
 * that need no encoding, so the bound holds for the address too), cut to `most` (its end when
 * negative).
 */
function bounded(value: string | undefined, most: number): string {
  const plain = (value ?? "").replace(/[^A-Za-z0-9._-]/g, "");
  if (most > 0 || plain.length <= -most) return plain.slice(0, Math.abs(most));
  const end = plain.slice(most);
  const inWord = /[A-Za-z0-9]/.test(plain.charAt(plain.length + most - 1));
  return (inWord && /[._-](.+)/.exec(end)?.[1]) || end;
}

/** The address of the prefilled form; a fact that is missing or empty is left for the form to ask. */
export function failureReportUrl(facts: ReportFacts): string {
  let url = FORM;
  FIELDS.forEach(([key, id, most]) => {
    const value = bounded(facts[key], most);
    if (value) url += "&" + id + "=" + value;
  });
  return url;
}

interface TizenBuild {
  systeminfo?: {
    getPropertyValue(
      property: "BUILD",
      ok: (value: { model?: string; buildVersion?: string }) => void,
      fail?: () => void
    ): void;
  };
}

/**
 * The TV's model and software version, read through Tizen's system information (its BUILD
 * property needs no privilege); nothing where the page runs outside a TV.
 */
function useTvBuild(): { model?: string; software?: string } {
  const [build, setBuild] = useState<{ model?: string; software?: string }>({});
  useEffect(() => {
    const tizen = (window as unknown as { tizen?: TizenBuild }).tizen;
    try {
      tizen?.systeminfo?.getPropertyValue("BUILD", (value) => {
        setBuild({ model: value.model, software: value.buildVersion });
      });
    } catch {
      // not a TV: the form asks for both
    }
  }, []);
  return build;
}

addCss(
  ".rf-f{margin-top:32px;border-collapse:collapse}" +
    ".rf-f td{padding:6px 0;vertical-align:baseline;word-wrap:break-word}" +
    ".rf-f td:first-child{padding-right:32px;white-space:nowrap;font-size:" +
    String(type.secondary) +
    "px;color:" +
    ev.muted +
    "}" +
    ".rf-f td:last-child{font-weight:600}"
);

/** The report screen of a failed job: what the code holds beside the code, and Close. */
export function FailureReport(props: {
  entry: CatalogEntry;
  state: StoreState;
  failed: Failure;
  version: string;
  onClose: () => void;
}): VNode {
  const tv = useTvBuild();
  const own = props.state.apps.find((app) => app.entryId === SELF_ID);
  const facts: ReportFacts = {
    model: tv.model,
    software: tv.software,
    store: own?.widget ?? own?.version,
    code: props.failed.code,
    kind: props.failed.kind,
    app: props.entry.id,
    version: props.version
  };
  const step = t("report.step." + props.failed.kind, {
    app: props.entry.name + " " + versionWords(props.version)
  });
  const rows: [string, string | undefined][] = [
    [t("report.model"), bounded(facts.model, 16)],
    [t("report.software"), bounded(facts.software, -24)],
    [t("report.store"), bounded(facts.store, 16)],
    [t("report.error"), bounded(facts.code, 32)],
    [t("report.step"), step]
  ];
  return (
    <div>
      <At x={colX(0)} y={156} w={spanW(6)} grid>
        <ScrollArea max={FRAME.h - FRAME.safeY - 156} bleed={40}>
          <div class="ax-t">{t("report.title")}</div>
          <div class="ax-p">{t("report.lead")}</div>
          <table class="rf-f">
            <tbody>
              {rows
                .filter((row) => row[1])
                .map(([label, value]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    <td>
                      <bdi>{value}</bdi>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
          <div class="ax-n">{t("report.note")}</div>
          <div class="os-acts ax-a">
            <Button
              id="app-failure-close"
              group="app-failure"
              initial
              kind="secondary"
              label={t("app.close")}
              onSelect={props.onClose}
            />
          </div>
        </ScrollArea>
      </At>
      <At x={colX(7)} y={156} w={spanW(4)} grid>
        <Qr text={failureReportUrl(facts)} size={Math.round(spanW(4))} />
      </At>
    </div>
  );
}
