// SPDX-License-Identifier: GPL-3.0-only
// Settings: health check rows with a fix button where the service offers one.

import { h, type VNode } from "preact";
import { useMemo, useState } from "preact/hooks";
import type { Api, HealthRow } from "../../api";
import { Button } from "../../kit";
import { extras } from "../../components/settings-extras";
import { Note, PaneHead, useAction, Warning } from "../../components/settings-parts";
import { addStrings, t } from "../../i18n";
import { two } from "../../board-model";
import { Icon } from "../../icons";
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
  "settings.health.fix.refresh-catalog": "Refresh",
  "settings.health.again": "Check again",
  "settings.health.toFix": "{n} to fix"
});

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

/** "Checking…" with the run line: the summary line while a check runs. */
function Running(props: { slow: boolean }): VNode {
  return (
    <div class="os-sum run">
      <RunLine width={120} />
      <span>{t(props.slow ? "settings.health.slow" : "settings.health.checking")}</span>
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
              <span class="d">
                <Bone w={DETAIL_W[i]} h={22} />
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function HealthPane(props: { api: Api | null; rows?: HealthRow[] }): VNode {
  const api = props.api;
  // the rows with the time they were checked at (`rows`: already checked, for the tests)
  const read = useMemo(
    () => (api ? () => api.health().then((r) => ({ rows: r, at: clock(new Date()) })) : null),
    [api]
  );
  const load = useLoad(read, props.rows ? { rows: props.rows, at: clock(new Date()) } : undefined);
  const rows = load.value?.rows;
  const at = load.value ? load.value.at : "";
  // a check run again keeps the last rows; only the summary line says it runs
  const again = useShown(load.busy && rows !== undefined);
  const [message, run] = useAction();
  // removing the shared copy stops TizenBrew Installer: the first press says so, the second removes it
  const [armed, setArmed] = useState(false);
  const fix = (row: HealthRow): void => {
    if (row.fix === "refresh-catalog" && api) {
      void run(() => api.refreshCatalog().then(load.reload));
    } else if (row.fix === "remove-shared-copy") {
      if (!armed) setArmed(true);
      else {
        setArmed(false);
        const remove = extras.removeSharedCopy;
        void run(remove ? () => remove().then(load.reload) : undefined);
      }
    }
  };
  const good = rows ? rows.filter((r) => r.ok).length : 0;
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
              <Running slow={load.slow} />
            ) : load.failed ? (
              <div class="os-sum err">
                <Icon name="cross" size={26} />
                <span>{t("settings.health.stale", { time: at })}</span>
              </div>
            ) : (
              <div class="os-sum">
                {t("settings.health.sum", { ok: good, all: rows.length, time: at })}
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
                    <span class="d" data-trunc="1">
                      {r.fix === "renew-certificate"
                        ? r.detail + " " + t("settings.cert.renewHow")
                        : r.detail}
                    </span>
                  </div>
                  {/* a certificate is renewed by the installer: the row says so, no button */}
                  {r.fix && r.fix !== "renew-certificate" ? (
                    <Button
                      id={"set-fix-" + r.id}
                      group="set-pane"
                      kind={r.ok ? "secondary" : "primary"}
                      label={
                        r.fix === "remove-shared-copy"
                          ? t(armed ? "myApps.confirmRemove" : "settings.cert.removeCopy")
                          : t("settings.health.fix." + r.fix)
                      }
                      onSelect={() => {
                        fix(r);
                      }}
                    />
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        )}
      </Loading>
      <div class="os-sacts">
        <Button
          id="set-health-again"
          group="set-pane"
          kind="secondary"
          icon="refresh"
          label={t("settings.health.again")}
          onSelect={() => {
            // pressed while a check runs: that check's answer is the one wanted
            if (!load.busy) load.reload();
          }}
        />
      </div>
      <Note text={armed ? t("settings.cert.removeWarn") : message} />
    </div>
  );
}
