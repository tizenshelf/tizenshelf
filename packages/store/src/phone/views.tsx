// SPDX-License-Identifier: GPL-3.0-only
// The phone page's screens: pairing, the catalog list, an app's page and the queue dock.
// Strings go through t() like the TV page; the look is all in css.ts.

import { h, type VNode } from "preact";
import { useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { hostGroups, textsOf, versionText } from "../page/entry-info";
import { addStrings, t } from "../page/i18n";
import { Icon, type IconName } from "../page/icons";
import { AppIcon } from "../page/kit";
import { Bone, RunLine, useShown } from "../page/loading";
import { versionOf, type PhoneJob, type PhoneState } from "./net";

addStrings({
  "phone.pairedWith": "Paired with TizenShelf",
  "phone.pairTitle": "Pair with your TV",
  "phone.pairBody": "Open TizenShelf on the TV and type the code it shows.",
  "phone.pair": "Pair",
  "phone.badCode": "That code is not right. Check the TV.",
  "phone.locked": "Too many tries. Wait a minute.",
  "phone.unreachable": "The TV does not answer. Is TizenShelf open?",
  "phone.search": "Search apps",
  "phone.apps": "{count} apps",
  "phone.noApps": "No app matches.",
  "phone.installOnTv": "Install on TV",
  "phone.installed": "Installed",
  "phone.queued": "Queued",
  "phone.installing": "Installing",
  "phone.removing": "Removing",
  "phone.now": "Now",
  "phone.by": "by {author}",
  "phone.size": "{size} MB",
  "phone.accessRemote": "Media keys on the remote",
  "phone.accessFiles": "Files on the TV",
  "phone.accessLaunch": "Can start other apps",
  "phone.accessProduct": "Reads the TV's model and ID",
  "phone.accessDebug": "Starts with DevTools open on your network",
  "phone.stopSource": "Source",
  "phone.stopPinned": "Pinned",
  "phone.stopReviewed": "Reviewed",
  "phone.stopTv": "Your TV",
  "phone.failed": "The TV could not add that app. Try again on the TV.",
  "phone.failed.INSTALL_REFUSED_AUTHOR":
    "An earlier TizenShelf installed this app. Update it on the TV.",
  "phone.failed.JOB_RUNNING": "That app is already on its way to the TV.",
  "phone.failed.UNKNOWN_ENTRY": "The TV's catalog does not offer that app right now.",
  "phone.failed.NOT_PAIRED": "This phone is no longer paired. Scan the code on the TV again.",
  "phone.failed.TOO_MANY": "Too many tries. Wait a minute, then try again.",
  "phone.failed.NETWORK": "The TV did not answer. Check that it is on and on this network.",
  "phone.back": "Back"
});

/** Why the TV did not queue an install, in words: a code the page has none for says it failed. */
export function failedText(code: string): string {
  const same: Record<string, string> = { NOT_AVAILABLE: "UNKNOWN_ENTRY", BAD_CODE: "NOT_PAIRED" };
  const key = "phone.failed." + (same[code] ?? code);
  const text = t(key);
  return text === key ? t("phone.failed") : text;
}

/** What became of the last install this phone asked for (`asked`), once it failed; else "". */
export function installFailed(state: PhoneState, asked: string): string {
  const code = state.failures?.[asked];
  return code === undefined || jobOf(state, asked) ? "" : failedText(code);
}

const KNOWN_ACCESS: Record<string, { icon: IconName; key: string }> = {
  "tv.inputdevice": { icon: "remote", key: "phone.accessRemote" },
  "filesystem.read": { icon: "info", key: "phone.accessFiles" },
  "filesystem.write": { icon: "info", key: "phone.accessFiles" },
  "application.launch": { icon: "play", key: "phone.accessLaunch" },
  productinfo: { icon: "info", key: "phone.accessProduct" }
};

/** What the entry can reach, one line each: its hosts, known privileges, the DevTools warning. */
function accessLines(
  entry: CatalogEntry
): { icon: IconName; text: string; warn?: boolean; hosts?: string[] }[] {
  const lines: { icon: IconName; text: string; warn?: boolean; hosts?: string[] }[] = [];
  hostGroups(entry).forEach((group) => {
    lines.push({ icon: "globe", text: group.title, hosts: group.hosts });
  });
  const seen: Record<string, boolean> = {};
  entry.privileges.forEach((privilege) => {
    const known = KNOWN_ACCESS[privilege.slice(privilege.lastIndexOf("/") + 1)] as
      (typeof KNOWN_ACCESS)[string] | undefined;
    if (known && !seen[known.key]) {
      seen[known.key] = true;
      lines.push({ icon: known.icon, text: t(known.key) });
    }
  });
  if (entry.debugStart) lines.push({ icon: "warn", text: t("phone.accessDebug"), warn: true });
  return lines;
}

export function jobOf(state: PhoneState, entryId: string): PhoneJob | undefined {
  return state.queue.find((job) => job.entryId === entryId);
}

export function InstallButton(props: {
  entry: CatalogEntry;
  state: PhoneState;
  big?: boolean;
  onInstall: (id: string) => void;
}): VNode {
  const { entry, state } = props;
  const job = jobOf(state, entry.id);
  const done = state.apps.some((app) => app.entryId === entry.id && app.status === "installed");
  const label = job
    ? t(
        job.state !== "running"
          ? "phone.queued"
          : job.kind === "remove"
            ? "phone.removing"
            : "phone.installing"
      )
    : done
      ? t("phone.installed")
      : t("phone.installOnTv");
  const idle = !job && !done;
  return (
    <button
      type="button"
      class={props.big ? "big" : "pb"}
      disabled={!idle}
      onClick={(event) => {
        event.stopPropagation();
        props.onInstall(entry.id);
      }}
    >
      {props.big && idle ? <Icon name="down" size={22} /> : null}
      {label}
    </button>
  );
}

export function PairView(props: {
  error: "bad" | "locked" | "error" | null;
  busy: boolean;
  onPair(code: string): void;
}): VNode {
  const [code, setCode] = useState("");
  const pairing = useShown(props.busy);
  const message = props.error
    ? t(
        props.error === "bad"
          ? "phone.badCode"
          : props.error === "locked"
            ? "phone.locked"
            : "phone.unreachable"
      )
    : "";
  return (
    <form
      class="pair"
      onSubmit={(event) => {
        event.preventDefault();
        if (code.length === 4) props.onPair(code);
      }}
    >
      <Icon name="mark" size={64} class="os-mark" />
      <h1>{t("phone.pairTitle")}</h1>
      <p>{t("phone.pairBody")}</p>
      <input
        type="text"
        value={code}
        maxLength={4}
        autocapitalize="characters"
        autoComplete="off"
        spellcheck={false}
        aria-label={t("phone.pairTitle")}
        onInput={(event) => {
          setCode(event.currentTarget.value.toUpperCase());
        }}
      />
      <button type="submit" class="big" disabled={code.length !== 4 || props.busy}>
        {t("phone.pair")}
      </button>
      {pairing === "shown" ? <RunLine width={220} class="os-ld" /> : null}
      {message ? <div class="err">{message}</div> : null}
    </form>
  );
}

export function Header(): VNode {
  return (
    <div class="hd">
      <Icon name="mark" size={36} class="os-mark" />
      <div>
        <b>{location.hostname}</b>
        <span>{t("phone.pairedWith")}</span>
      </div>
    </div>
  );
}

function matches(entry: CatalogEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  return (
    q === "" ||
    [entry.name, entry.summary, entry.author.name, entry.category].some((text) =>
      text.toLowerCase().includes(q)
    )
  );
}

export function ListView(props: {
  state: PhoneState;
  query: string;
  onQuery(query: string): void;
  onOpen(id: string): void;
  onInstall: (id: string) => void;
}): VNode {
  const entries = (props.state.catalog?.entries ?? []).filter((entry) =>
    matches(entry, props.query)
  );
  return (
    <div>
      <label class="in">
        <Icon name="search" size={20} />
        <input
          type="search"
          value={props.query}
          placeholder={t("phone.search")}
          aria-label={t("phone.search")}
          onInput={(event) => {
            props.onQuery(event.currentTarget.value);
          }}
        />
      </label>
      <div class="cap">{t("phone.apps", { count: entries.length })}</div>
      {entries.length === 0 ? <div class="empty">{t("phone.noApps")}</div> : null}
      <div class="lst">
        {entries.map((entry) => (
          <div
            class="row"
            key={entry.id}
            role="button"
            tabIndex={0}
            onClick={() => {
              props.onOpen(entry.id);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") props.onOpen(entry.id);
            }}
          >
            <AppIcon id={entry.id} name={entry.name} size={52} />
            <div class="tx">
              {/* the name's own direction, so a Latin name in a right-to-left page is cut at its end */}
              <b dir="auto">{entry.name}</b>
              <small>{t("common." + entry.badge)}</small>
            </div>
            <InstallButton entry={entry} state={props.state} onInstall={props.onInstall} />
          </div>
        ))}
      </div>
    </div>
  );
}

function Route(props: { entry: CatalogEntry }): VNode {
  // Source and pin are checked for every entry; the third stop only when a person reviewed it.
  const reviewed = props.entry.badge !== "community";
  const stops: [string, boolean][] = [
    ["phone.stopSource", true],
    ["phone.stopPinned", true],
    ["phone.stopReviewed", reviewed],
    ["phone.stopTv", false]
  ];
  return (
    <ul class="route">
      {stops.map(([key, passed]) => (
        <li class={passed ? "" : "o"} key={key}>
          {passed ? <Icon name="check" size={20} /> : <i />}
          {t(key)}
        </li>
      ))}
    </ul>
  );
}

export function DetailView(props: {
  entry: CatalogEntry;
  state: PhoneState;
  onBack: () => void;
  onInstall: (id: string) => void;
}): VNode {
  const { entry } = props;
  const source = entry.source;
  const repo = source.type === "npm" ? null : source.repo;
  const megabytes = (entry.artifact.size / (1024 * 1024)).toFixed(1);
  return (
    <div class="det">
      <button type="button" class="back" onClick={props.onBack}>
        <Icon name="chevron" size={20} />
        {t("phone.back")}
      </button>
      <div class="top">
        <AppIcon id={entry.id} name={entry.name} size={76} />
        <div>
          <h1>{entry.name}</h1>
          <div class="by">{t("phone.by", { author: entry.author.name })}</div>
          {repo ? <div class="by">{"github.com/" + repo}</div> : null}
        </div>
      </div>
      <div class="meta">
        <span class={"os-badge" + (entry.badge === "verified" ? " ok" : "")}>
          <Icon name={entry.badge === "verified" ? "shieldok" : "shield"} size={18} />
          {t("common." + entry.badge)}
        </span>
        <span>{versionText(versionOf(entry))}</span>
        <span>{t("phone.size", { size: megabytes })}</span>
      </div>
      <p>{textsOf(entry).summary}</p>
      <InstallButton entry={entry} state={props.state} big onInstall={props.onInstall} />
      <Route entry={entry} />
      <div class="acc">
        {accessLines(entry).map((line) => (
          <div class={line.warn ? "w" : ""} key={line.text}>
            <Icon name={line.icon} size={20} />
            <span>
              {line.text}
              {line.hosts?.length ? (
                <ul>
                  {line.hosts.map((host) => (
                    <li key={host}>{host}</li>
                  ))}
                </ul>
              ) : null}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Dock(props: { state: PhoneState }): VNode | null {
  const queue = props.state.queue;
  const job =
    queue.find((item) => item.state === "running") ?? (queue.length > 0 ? queue[0] : undefined);
  if (!job) return null;
  const entry = props.state.catalog?.entries.find((item) => item.id === job.entryId);
  // a running step that reports no percent (signing, installing) runs the line, not a stuck bar
  const percent =
    job.percent === undefined && job.state === "running"
      ? undefined
      : Math.max(0, Math.min(100, Math.round(job.percent ?? 0)));
  return (
    <div class="dock">
      <b>{t(job.state === "running" ? "phone.now" : "phone.queued")}</b>
      <div>
        <div style={{ fontWeight: 500 }}>{entry?.name ?? job.entryId}</div>
        {percent === undefined ? (
          <RunLine width="100%" class="pr" />
        ) : (
          <div class="pr">
            <i style={{ width: String(percent) + "%" }} />
          </div>
        )}
      </div>
      <span>{percent === undefined ? "" : String(percent) + "%"}</span>
    </div>
  );
}

/** The list as bones while the TV's first answer comes: header, search field, six rows. */
export function ListBones(): VNode {
  return (
    <div>
      <div class="sk-hd">
        <Bone w={36} h={36} class="ic" />
        <div>
          <Bone w="45%" h={16} />
          <Bone w="30%" h={12} />
        </div>
      </div>
      <Bone w="100%" h={56} class="sk-in" />
      <div class="lst">
        {[62, 48, 70, 54, 40, 58].map((w) => (
          <div class="sk-row" key={w}>
            <Bone w={52} h={52} class="ic" />
            <div>
              <Bone w={String(w) + "%"} h={16} />
              <Bone w="35%" h={12} />
            </div>
            <Bone w={92} h={40} class="bt" />
          </div>
        ))}
      </div>
    </div>
  );
}
