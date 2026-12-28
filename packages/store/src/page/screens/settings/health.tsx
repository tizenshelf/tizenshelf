// SPDX-License-Identifier: GPL-3.0-only
// Settings: health check. Its first line is the answer. What needs fixing comes first, in full, with
// a button where the service offers one, and what is fine takes one line; with nothing to fix each
// check has its line. The same rows stand there while the check runs, so nothing jumps.

import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Api, HealthRow, StoreState } from "../../api";
import { Button } from "../../kit";
import { Note, PaneHead, useAction } from "../../components/settings-parts";
import { addCss } from "../../css";
import { focus } from "../../focus";
import { focusComing, registerDrawn } from "../../focusable";
import { HelpCode, healthHelp } from "../../help-link";
import { router } from "../../router";
import { ev, type as typeScale } from "../../tokens";
import { addStrings, isRtl, language, t } from "../../i18n";
import { catalogTime } from "./about";
import { longDate } from "./certificate";
import { SELF_ID } from "../../board-model";
import { two } from "../../entry-info";
import { Icon } from "../../icons";
import { failText, useTvWatch } from "../../install-problem";
import { Bone, Loading, RunLine, useLoad, useShown } from "../../loading";

addStrings({
  "settings.health": "Health check",
  "settings.health.fine": "All fine",
  "settings.health.fix": "{n, plural, one {# thing to fix} other {# things to fix}}",
  "settings.health.alsoFine": "Fine",
  "settings.health.at": "Checked at {time}",
  "settings.health.checking": "Checking",
  "settings.health.restart": "Enter 127.0.0.1 as the Host PC IP, then restart the TV.",
  "settings.health.slow": "Still checking. This is taking longer than usual.",
  "settings.health.failed": "The check did not finish",
  "settings.health.failedLead":
    "The TizenShelf service did not answer. Wait a moment, then check again.",
  "settings.health.stale": "The check did not finish. These results are from {time}.",
  "settings.health.developer-mode": "Developer Mode",
  "settings.health.install-service": "Install service",
  "settings.health.free-space": "Free space",
  "settings.health.certificate": "Certificate",
  "settings.health.catalog": "Catalog",
  "settings.health.shared-copy": "Shared certificate copy",
  "settings.health.withdrawn": "Withdrawn versions",
  "settings.health.self-update": "Store update",
  "settings.health.tampered": "Older copies",
  "settings.health.handoff": "Certificate handover",
  "settings.health.downgrade": "Store version",
  "settings.health.fix.refresh-catalog": "Refresh",
  "settings.health.fix.update-store": "Update",
  "health.dev-on": "Developer mode is on.",
  "health.service-ok": "The TV's install service answers.",
  "health.no-id": "The TV answered, but not with its ID. Restart the TV and try again.",
  "health.dev-off": "Developer mode does not point at this TV.",
  "health.needs-dev": "Needs Developer mode first.",
  "health.no-answer": "The TV's install service did not answer.",
  "health.space-ok": "{mb} MB free.",
  "health.space-low": "Only {mb} MB free. Remove an app to make room.",
  "health.space-unknown": "The TV did not say how much space is left.",
  "health.cert-none": "No certificate yet.",
  "health.cert-expired": "The certificate has expired.",
  "health.cert-other": "The certificate is for another TV.",
  "health.cert-ends": "The certificate ends on {date}.",
  "health.cert-valid": "Valid until {date}.",
  "health.catalog-none": "The catalog has not loaded yet.",
  "health.catalog-stale": "The catalog could not be refreshed. This is the copy from {date}.",
  "health.catalog-ok": "Updated on {date}.",
  "health.shared-none": "No shared copy.",
  "health.withdrawn":
    "The catalog withdrew a version this TV runs: {apps}. Update it in My apps, or remove it if no update is offered.",
  "health.tampered":
    "An older copy was installed outside the store: {apps}. The store is putting it back.",
  "health.self-update": "The update of TizenShelf to {version} did not install.",
  "health.downgrade":
    "TizenShelf {found} is older than {expected}, which already ran on this TV: something installed an older copy.",
  "health.handoff":
    "The installer could not hand over the certificate. Run the installer again if the store has none.",
  "settings.health.again": "Check again",
  "settings.health.toFix": "{n} to fix"
});

/** A row's words in the page's language; nothing for a code this page does not know. */
function words(row: HealthRow): string {
  if (row.code === "clock-wrong") return failText("CLOCK_WRONG");
  // the shared copy reads as on the certificate page
  const key = row.code === "shared" ? "settings.cert.sharedTitle" : "health." + row.code;
  const args: Record<string, string> = { ...(row.args ?? {}) };
  if (args.date) args.date = longDate(args.date + "T12:00:00", language());
  const text = t(key, args);
  if (text === key) return "";
  if (row.code === "dev-off" || row.code === "no-answer")
    return text + " " + t("settings.health.restart");
  if (row.code === "needs-restart") return text + " " + t("tv.step4");
  // why the handoff failed, as the service said it, on a line of its own
  return row.code === "handoff" && args.why ? text + "\n" + args.why : text;
}

export function healthText(row: HealthRow): string {
  // a certificate is renewed by the installer, not here: the row says so instead of a button
  return row.fix === "renew-certificate"
    ? words(row) +
        " " +
        t(row.code === "cert-none" ? "settings.cert.getHow" : "settings.cert.renewHow")
    : words(row);
}

export function healthTitle(id: string): string {
  const key = "settings.health." + id;
  const text = t(key);
  return text === key ? id : text;
}

function clock(d: Date): string {
  return two(d.getHours()) + ":" + two(d.getMinutes());
}

/** The faults that can end while the page is open, without a press on it. */
const HEALS = ["developer-mode", "install-service", "free-space", "catalog", "tampered"];

/** The checks the service always runs, in its order: they have their rows while they run. */
const CHECKS = [
  "developer-mode",
  "install-service",
  "free-space",
  "certificate",
  "catalog",
  "shared-copy"
];
/** Detail widths of those rows while they run, near the length of a typical answer. */
const DETAIL_W = [270, 340, 150, 330, 260, 300];

/** The line under the answer while a check runs: as high as the time that takes its place. */
function Running(props: { slow: boolean }): VNode {
  return (
    <div class="hc-s">
      <RunLine width={440} />
      {props.slow ? <span>{t("settings.health.slow")}</span> : null}
    </div>
  );
}

/** A check that is fine, or that still runs: its name, and what it found at the row's end. */
function Fine(props: { id: string; children: ComponentChildren; pending?: boolean }): VNode {
  return (
    <div class="os-hr">
      {props.pending ? <Bone w={36} h={36} round /> : <Icon name="check" size={36} />}
      <b class="tx">{healthTitle(props.id)}</b>
      <span class="e">{props.children}</span>
    </div>
  );
}

/** The rows as they will be, each check named, its result still a bone. */
function Pending(props: { slow: boolean }): VNode {
  return (
    <div>
      <PaneHead title={t("settings.health.checking")} />
      <Running slow={props.slow} />
      <div class="hc">
        {CHECKS.map((id, i) => (
          <Fine key={id} id={id} pending>
            <Bone w={DETAIL_W[i]} h={20} />
          </Fine>
        ))}
      </div>
    </div>
  );
}

/** A row's button: the installer renews a certificate, not the store. */
const fixable = (r: HealthRow): boolean => !r.ok && !!r.fix && r.fix !== "renew-certificate";

/** Where the page is entered: the first fix, else Check again. */
const startAt = (rows: HealthRow[]): HealthRow | undefined => rows.find(fixable);

/**
 * The rows came in. The pane may have been entered while they loaded, at "Check again", its only
 * button then, which they just moved down: the focus goes where entering the pane now would put it.
 */
function Arrived(props: { rows: HealthRow[]; then: () => void }): null {
  useLayoutEffect(() => {
    if (focus.current() === "set-health-again") {
      const first = startAt(props.rows);
      registerDrawn();
      // (already there: the page scrolls to where it is now)
      if (!first || !focus.set("set-fix-" + first.id)) focus.repeat();
    }
    props.then();
  }, []);
  return null;
}

/** What the checks found: what needs fixing in full, then what is fine. */
function Results(props: {
  rows: HealthRow[];
  state?: StoreState;
  refreshing: boolean;
  fix: (row: HealthRow) => void;
}): VNode {
  const bad = props.rows.filter((r) => !r.ok);
  const fine = props.rows.filter((r) => r.ok);
  const start = startAt(props.rows);
  // what a check that is fine found; the catalog's also says when
  const found = (r: HealthRow): string =>
    (r.id === "catalog" && catalogTime(props.state ?? null)) || healthText(r);
  return (
    <div>
      {bad.map((r) => (
        <div key={r.id} class="os-hr w">
          <Icon name="warn" size={36} />
          <div class="tx">
            <b>{healthTitle(r.id)}</b>
            <span class="d">
              {props.refreshing && r.id === "catalog" ? t("home.refreshing") : healthText(r)}
            </span>
          </div>
          {fixable(r) ? (
            <Button
              id={"set-fix-" + r.id}
              group="set-pane"
              kind="secondary"
              remembered={r === start}
              label={t("settings.health.fix." + String(r.fix))}
              onSelect={() => {
                props.fix(r);
              }}
            />
          ) : null}
        </div>
      ))}
      {bad.length === 0 ? (
        fine.map((r) => (
          <Fine key={r.id} id={r.id}>
            {found(r)}
          </Fine>
        ))
      ) : fine.length > 0 ? (
        <div class="os-hr">
          <Icon name="check" size={36} />
          <div class="tx">
            <b>{t("settings.health.alsoFine")}</b>
            <span class="d">{fine.map((r) => healthTitle(r.id)).join(isRtl() ? "، " : ", ")}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** How the check on the page goes, for the list beside it: how many things to fix it found. */
export type HealthPhase = "" | "run" | "failed" | number;

export function HealthPane(props: {
  api: Api | null;
  /** For the catalog's time. */
  state?: StoreState;
  rows?: HealthRow[];
  onPhase?: (phase: HealthPhase) => void;
}): VNode {
  const api = props.api;
  // the catalog row's Refresh: the catalog is downloaded, then the check runs again; the row
  // says so where the focus is
  const refresh = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  // the rows with the time they were checked at (`rows`: already checked, for the tests)
  const read = useMemo(
    () =>
      api
        ? () => {
            const first = refresh.current ? api.refreshCatalog() : Promise.resolve();
            refresh.current = false;
            const check = (): Promise<HealthRow[]> => api.health();
            return first.then(check, check).then((rows) => ({ rows, at: clock(new Date()) }));
          }
        : null,
    [api]
  );
  const load = useLoad(read, props.rows ? { rows: props.rows, at: clock(new Date()) } : undefined);
  const rows = load.value?.rows;
  const at = load.value ? load.value.at : "";
  // a check run again keeps the last rows; only the lines over them say that it runs
  const running = useShown(load.busy) === "shown";
  const phase = running
    ? "run"
    : rows
      ? rows.filter((r) => !r.ok).length
      : load.failed
        ? "failed"
        : "";
  const told = useRef(props.onPhase);
  told.current = props.onPhase;
  useEffect(() => {
    told.current?.(phase);
  }, [phase]);
  useEffect(() => () => told.current?.(""), []);
  useEffect(() => {
    if (!load.busy) setRefreshing(false);
  }, [load.busy]);
  const [message, run] = useAction();
  // the help codes of the rows that are not fine, in place of the rows: Close and Back return to
  // the button that opened them, as the view is drawn
  const [help, setHelp] = useState(false);
  const helpFocus = useRef<string | null>(null);
  const showHelp = (on: boolean): void => {
    helpFocus.current = on ? "set-health-help-close" : "set-health-help";
    focusComing(helpFocus.current);
    // every button of the pane goes: the focus waits on the pane's row, not on the nearest row of
    // the list, which would open that row's pane
    focus.set("set-li-health");
    setHelp(on);
  };
  useLayoutEffect(() => {
    if (helpFocus.current === null) return undefined;
    registerDrawn();
    focus.set(helpFocus.current);
    focusComing(null);
    helpFocus.current = null;
    // scrolled into view again once the pane's area has measured the new view (its
    // MutationObserver's task was queued as the view was drawn, so it runs first)
    void Promise.resolve().then(() => {
      focus.repeat();
    });
    return help ? router.pushBack(() => (showHelp(false), true)) : undefined;
  }, [help]);
  // drawn again once the rows are on screen: "Check again" is measured where they moved it
  const [, setArrived] = useState(false);
  const fix = (row: HealthRow): void => {
    if (row.fix === "refresh-catalog" && api) {
      if (load.busy) return;
      refresh.current = true;
      setRefreshing(true);
      load.reload();
    } else if (row.fix === "update-store" && api) {
      void run(() => api.update(SELF_ID).then(load.reload));
    }
  };
  // what can end without the store is asked again by itself, without a word, until the answer
  // changes; a restart takes the store with it, standby does not
  const said = JSON.stringify(rows?.map((r) => r.code));
  const faults = (rows ?? []).filter((r) => !r.ok).map((r) => r.id);
  const downloading = useRef(false);
  const askAgain = (): Promise<HealthRow[]> => {
    if (!api || load.busy) return Promise.reject(new Error("busy"));
    // (the check only tells how the last download went)
    if (faults.includes("catalog") && !downloading.current) {
      downloading.current = true;
      const ended = (): void => {
        downloading.current = false;
      };
      void api.retryCatalog().then(ended, ended);
    }
    return api.health();
  };
  useTvWatch(!!api && faults.some((id) => HEALS.includes(id)), askAgain, (now) => {
    if (JSON.stringify(now.map((r) => r.code)) !== said) load.reload();
  });
  const start = rows && startAt(rows);
  const bad = rows ? rows.filter((r) => !r.ok) : [];
  if (help && bad.length > 0)
    return (
      <div>
        <PaneHead title={t("help.scan")} lead={t("help.lead")} />
        <div class="hh-qrs">
          {bad.map((r) => (
            <div key={r.id} class="hh-qr">
              <HelpCode url={healthHelp(r.id)} size={296} quiet />
              <b>{healthTitle(r.id)}</b>
            </div>
          ))}
        </div>
        <div class="os-sacts">
          <Button
            id="set-health-help-close"
            group="set-pane"
            kind="secondary"
            remembered
            label={t("app.close")}
            onSelect={() => {
              showHelp(false);
            }}
          />
        </div>
      </div>
    );
  return (
    <div>
      <Loading busy={rows === undefined && !load.failed} skeleton={<Pending slow={load.slow} />}>
        {rows === undefined ? (
          <PaneHead
            warn
            title={t("settings.health.failed")}
            lead={t("settings.health.failedLead")}
          />
        ) : (
          <div>
            <PaneHead
              warn={!running && bad.length > 0}
              title={
                running
                  ? t("settings.health.checking")
                  : bad.length > 0
                    ? t("settings.health.fix", { n: bad.length })
                    : t("settings.health.fine")
              }
            />
            {running ? (
              <Running slow={load.slow} />
            ) : (
              <div class={"hc-s" + (load.failed ? " err" : "")}>
                {t(load.failed ? "settings.health.stale" : "settings.health.at", { time: at })}
              </div>
            )}
            {/* (keyed: the line over it changes its kind, and must not take the rows' box) */}
            <div key="rows" class="hc">
              <Results rows={rows} state={props.state} refreshing={refreshing} fix={fix} />
            </div>
            <Arrived
              rows={rows}
              then={() => {
                setArrived(true);
              }}
            />
          </div>
        )}
      </Loading>
      <div class={"os-sacts" + (rows ? " hc-a" : "")}>
        <Button
          id="set-health-again"
          group="set-pane"
          kind="secondary"
          icon="refresh"
          remembered={!start}
          label={t("settings.health.again")}
          onSelect={() => {
            // pressed while a check runs: that check's answer is the one wanted
            if (!load.busy) load.reload();
          }}
        />
        {bad.length > 0 ? (
          <Button
            id="set-health-help"
            // a group of its own: Left from Check again still reaches the list (a row of one
            // group keeps Left and Right inside it)
            group="set-help"
            kind="secondary"
            label={t("help.scan")}
            onSelect={() => {
              showHelp(true);
            }}
          />
        ) : null}
      </div>
      <Note text={message} />
    </div>
  );
}

const small = "font-size:" + String(typeScale.secondary) + "px";
addCss(
  [
    // the line under the answer: the time, or the running line, in the same room
    ".hc-s{display:flex;align-items:center;margin-top:14px;min-height:33px;" +
      small +
      ";line-height:1.35;color:" +
      ev.muted +
      "}",
    ".hc-s.err{color:" + ev.attention + "}",
    ".hc-s>*+*{margin-left:18px}",
    ".hc{margin-top:20px}",
    // a check: its sign, its name, then what it found at the row's end, or under the name when
    // there is something to do; ruled, no plates (the certificate and remove pages have rows so too)
    ".os-hr{display:flex;align-items:center;padding:18px 0;border-top:2px solid " +
      ev.hair +
      ";line-height:1.3}",
    ".os-hr:first-child{border-top:0}",
    ".os-hr>svg,.os-hr>.os-bone{flex:none;margin-right:24px}",
    ".os-hr>.tx{flex:1;min-width:0}",
    ".os-hr b{display:block;font-weight:600}",
    ".os-hr .d,.os-hr .e{display:block;" +
      small +
      ";line-height:1.35;color:" +
      ev.text2 +
      ";white-space:pre-line}",
    ".os-hr .e{max-width:640px;margin-left:24px;text-align:right}",
    ".os-hr.w>svg{color:" + ev.attention + "}",
    ".os-hr>.os-btn{flex:none;margin-left:24px}",
    ".hc-a{margin-top:0}"
  ].join("\n") + "\n"
);
addCss(
  ".hh-qrs{display:flex;flex-wrap:wrap;margin-top:40px}" +
    ".hh-qr{flex:0 0 auto;width:296px;margin-right:48px;margin-bottom:32px}" +
    ".hh-qr .ap-help{margin:0}" +
    ".hh-qr b{display:block;margin-top:20px;font-size:" +
    String(typeScale.body) +
    "px;font-weight:600;word-wrap:break-word}"
);
