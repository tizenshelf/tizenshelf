// SPDX-License-Identifier: GPL-3.0-only
// Settings: health check rows with a fix button where the service offers one.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Api, HealthRow } from "../../api";
import { Button } from "../../kit";
import { extras } from "../../components/settings-extras";
import { Note, PaneHead, useAction, Warning } from "../../components/settings-parts";
import { addCss } from "../../css";
import { focus } from "../../focus";
import { focusComing, registerDrawn } from "../../focusable";
import { HelpCode, healthHelp } from "../../help-link";
import { router } from "../../router";
import { type as typeScale } from "../../tokens";
import { addStrings, language, t } from "../../i18n";
import { longDate } from "./certificate";
import { SELF_ID } from "../../board-model";
import { two } from "../../entry-info";
import { Icon } from "../../icons";
import { tvFromRows, useTvWatch } from "../../install-problem";
import { Bone, Loading, RunLine, useLoad, useShown } from "../../loading";

addStrings({
  "settings.health": "Health check",
  "settings.health.sum": "{ok} of {all} fine. Checked at {time}.",
  "settings.health.checking": "Checking…",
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
  // the shared copy reads as on the certificate pane
  const key = row.code === "shared" ? "settings.cert.shared" : "health." + row.code;
  const args: Record<string, string> = { ...(row.args ?? {}) };
  if (args.date) args.date = longDate(args.date + "T12:00:00", language());
  const text = t(key, args);
  if (text === key) return "";
  // Developer mode and the install service: the same steps as the TV's own screen
  if (row.code === "dev-off" || row.code === "no-answer")
    return text + " " + t("tv.step3") + " " + t("tv.step4");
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

/** The checks the service always runs, in its order: the skeleton names them while they run. */
const CHECKS = [
  "developer-mode",
  "install-service",
  "free-space",
  "certificate",
  "catalog",
  "shared-copy"
];
/** Detail widths of the skeleton rows, near the length of a typical answer. */
const DETAIL_W = [300, 180, 150, 330, 200, 420];

/** "Checking…" with the run line: the summary line while a check runs (after a refresh, if asked). */
function Running(props: { slow: boolean; refresh?: boolean }): VNode {
  return (
    <div class="os-sum run">
      <RunLine width={120} />
      <span>
        {t(
          props.refresh
            ? "home.refreshing"
            : props.slow
              ? "settings.health.slow"
              : "settings.health.checking"
        )}
      </span>
    </div>
  );
}

/** The rows as they will be, each check named, its result still a bone. */
function Pending(props: { slow: boolean }): VNode {
  return (
    <div>
      <Running slow={props.slow} />
      <div class="os-hc">
        {CHECKS.map((id, i) => (
          <div key={id} class="os-hr">
            <Bone w={36} h={36} round />
            <div class="tx">
              <b>{healthTitle(id)}</b>
              <span class="d os-clamp">
                <Bone w={DETAIL_W[i]} h={22} />
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A row's button: the installer renews a certificate, not the store. */
const fixable = (r: HealthRow): boolean => !!r.fix && r.fix !== "renew-certificate";

/** Where the pane is entered: the first fix that removes nothing, else Check again. */
const startAt = (rows: HealthRow[]): HealthRow | undefined =>
  rows.find((r) => fixable(r) && r.fix !== "remove-shared-copy");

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

export function HealthPane(props: { api: Api | null; rows?: HealthRow[] }): VNode {
  const api = props.api;
  // the catalog row's Refresh: the catalog is downloaded, then the check runs again; the row
  // says so where the focus is, and then how the download went, also when it failed
  const refresh = useRef(false);
  const [phase, setPhase] = useState<"" | "refresh" | "check">("");
  // the rows with the time they were checked at (`rows`: already checked, for the tests)
  const read = useMemo(
    () =>
      api
        ? () => {
            const refreshed = refresh.current;
            refresh.current = false;
            const done = (): Promise<HealthRow[]> => {
              if (refreshed) setPhase("check");
              return api.health();
            };
            const ended = (): void => {
              if (refreshed) setPhase("");
            };
            return (refreshed ? api.refreshCatalog().then(done, done) : done()).then(
              (r) => {
                ended();
                return { rows: r, at: clock(new Date()), refreshed: refreshed };
              },
              (e: unknown) => {
                ended();
                throw e;
              }
            );
          }
        : null,
    [api]
  );
  const load = useLoad(
    read,
    props.rows ? { rows: props.rows, at: clock(new Date()), refreshed: false } : undefined
  );
  const rows = load.value?.rows;
  const at = load.value ? load.value.at : "";
  // a check run again keeps the last rows; only the summary line says it runs
  const again = useShown(load.busy && rows !== undefined);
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
  // removing the shared copy stops TizenBrew Installer: the first press says so, the second removes it
  const [armed, setArmed] = useState(false);
  // armed only while the focus stays on it: an OK much later must not remove the copy
  useEffect(
    () =>
      focus.onChange((now) => {
        if (now !== "set-fix-shared-copy") setArmed(false);
      }),
    []
  );
  // drawn again once the rows are on screen: "Check again" is measured where they moved it
  const [, setArrived] = useState(false);
  const fix = (row: HealthRow): void => {
    if (row.fix === "refresh-catalog" && api) {
      if (load.busy) return;
      refresh.current = true;
      setPhase("refresh");
      load.reload();
    } else if (row.fix === "update-store" && api) {
      void run(() => api.update(SELF_ID).then(load.reload));
    } else if (row.fix === "remove-shared-copy") {
      if (!armed) setArmed(true);
      else {
        setArmed(false);
        const remove = extras.removeSharedCopy;
        void run(remove ? () => remove().then(load.reload) : undefined);
      }
    }
  };
  // the TV refuses the store: asked again by itself, without a word, until it takes it or the
  // reason changes; a restart takes the store with it, standby does not
  const said = JSON.stringify(rows?.map((r) => r.code));
  useTvWatch(
    !!api && !!rows && !tvFromRows(rows),
    () => (api && !load.busy ? api.health() : Promise.reject(new Error("busy"))),
    (now) => {
      if (JSON.stringify(now.map((r) => r.code)) !== said) load.reload();
    }
  );
  const good = rows ? rows.filter((r) => r.ok).length : 0;
  // the catalog row after Refresh: it says how the download went in the summary line's words
  const refreshed = load.value?.refreshed === true;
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
      <PaneHead title={t("settings.health")} />
      <Loading busy={rows === undefined && !load.failed} skeleton={<Pending slow={load.slow} />}>
        {rows === undefined ? (
          <Warning
            tone="err"
            title={t("settings.health.failed")}
            body={t("settings.health.failedLead")}
          />
        ) : (
          <div>
            {again !== "hidden" ? (
              <Running slow={load.slow} refresh={phase === "refresh"} />
            ) : load.failed ? (
              <div class="os-sum err">
                <Icon name="cross" size={26} />
                <span>{t("settings.health.stale", { time: at })}</span>
              </div>
            ) : (
              <div class="os-sum">
                {t("settings.health.sum", { ok: good, all: rows.length, time: at })}
                {bad.length > 0 ? " " + t("help.scanAll") : ""}
              </div>
            )}
            <div class="os-hc">
              {rows.map((r) => (
                <div key={r.id} class={"os-hr" + (r.ok ? "" : " w")}>
                  <span class={r.ok ? "ok" : "warn"}>
                    <Icon name={r.ok ? "check" : "warn"} size={36} />
                  </span>
                  <div class="tx">
                    <b>{healthTitle(r.id)}</b>
                    {phase && r.id === "catalog" ? (
                      <Running slow={false} refresh={phase === "refresh"} />
                    ) : refreshed && r.id === "catalog" ? (
                      <div class={"os-sum" + (r.ok ? "" : " err")}>{healthText(r)}</div>
                    ) : (
                      <span class="d">{healthText(r)}</span>
                    )}
                  </div>
                  {fixable(r) ? (
                    <Button
                      id={"set-fix-" + r.id}
                      group="set-pane"
                      kind={r.ok ? "secondary" : "primary"}
                      remembered={r === start}
                      label={
                        r.fix === "remove-shared-copy"
                          ? t(armed ? "common.remove" : "settings.cert.removeCopy")
                          : t("settings.health.fix." + String(r.fix))
                      }
                      onSelect={() => {
                        fix(r);
                      }}
                    />
                  ) : null}
                </div>
              ))}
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
      <div class="os-sacts">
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
      <Note text={armed ? t("settings.cert.removeWarn") : message} />
    </div>
  );
}

addCss(
  ".hh-qrs{display:flex;flex-wrap:wrap;margin-top:40px}" +
    ".hh-qr{flex:0 0 auto;width:296px;margin:0 48px 32px 0}" +
    ".hh-qr .ap-help{margin:0}" +
    ".hh-qr b{display:block;margin-top:20px;font-size:" +
    String(typeScale.body) +
    "px;font-weight:600;word-wrap:break-word}"
);
