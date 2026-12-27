// SPDX-License-Identifier: GPL-3.0-only
// What the store service's /state answers. The service builds it (service/state-view.ts) as this
// type, so a field renamed on one side fails the typecheck on the other.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";

export type Policy = "auto" | "ask" | "manual";

export interface AppView {
  entryId: string;
  packageId: string;
  version: string;
  /** The store's own record only: the version in its config.xml, as the TV knows it. */
  widget?: string;
  counter: number;
  status: "installed" | "installing";
  policy: Policy;
  installedAt: string;
  next?: { version: string; counter: number };
  /** Set while an undo is possible: the older version and when its kept package is deleted. */
  previous?: { version: string; counter: number; sha256: string; expires: string };
  /** The version the catalog offers as an update, or null. */
  updateVersion: string | null;
  /** The version whose update the person undid, while the catalog has no later one. */
  undone?: string;
  /** The catalog has a later version, which needs a newer TV than this one. */
  needsNewerTv?: boolean;
  /** Set when the person is to be asked about it; `why` when it is urgent. */
  ask?: { why?: string } | null;
  /** Neither the catalog nor the community list names it any more; the TV keeps it. */
  unlisted?: boolean;
  /** An earlier TizenShelf installed it: an update removes it first, with its data. */
  otherKey?: boolean;
  /** A development app, or one that is only tried. */
  dev?: boolean;
  /** Where a tried app is from, and what became of its pull request. */
  trial?: TrialView;
  /** The tile name the store kept for a development app. */
  name?: string;
  /** Why the catalog withdrew the version the TV runs, or null. */
  withdrawn?: string | null;
}
/** A tried app: the id of its entry, its pull request (none from a computer) and who opened that. */
export interface TrialView {
  id: string;
  pull?: number;
  author: string;
  commit?: string;
  sha256: string;
  /** The pull request was approved or closed, and when (ISO). */
  answer?: { what: "approved" | "closed"; at: string };
  /** The person read the answer and keeps the app. */
  kept?: true;
}
/** What the catalog's scan said of a waiting app; `kinds` null when the list does not say. */
export interface WaitingCard {
  findings: number;
  kinds: Record<string, number> | null;
  /** "clean", or anything else. */
  clamav: string;
  osv: string;
  yara: string;
  emulator: string;
  emulatorKinds: Record<string, number> | null;
  virustotal: { malicious: number; suspicious: number } | null;
  /** Up to six sentences on why a person must decide, in English and a stranger's: plain text. */
  reasons: string[];
}
/** An open pull request of the catalog. `card` and `app` are null when only its name is known. */
export interface WaitingRow {
  pull: number;
  title: string;
  author: string;
  /** ISO, "" when not known. */
  opened: string;
  draft: boolean;
  commit: string;
  change: "new" | "update";
  card: WaitingCard | null;
  app: {
    id: string;
    name: string;
    summary: string;
    author: string;
    category: string;
    kind: string;
    version: string;
    size: number;
    minTizen: string;
  } | null;
  /** The hash of its small picture: /icon/<hash> once `pictures` of the answer names it. */
  picture: string | null;
  /** Why the list has no entry of it: a code of the catalog's docs/waiting-list.md. */
  blocked: string | null;
}
/** Why an app cannot be tried: a code, and what its words need. */
export interface Refusal {
  code: string;
  args?: Record<string, string>;
}
export interface ComputerView {
  id: string;
  name: string;
  added: string;
  until: string;
}
/** A computer that asks: it shows the same `code`. */
export interface ComputerAsk {
  id: string;
  name: string;
  address: string;
  code: string;
  expires: string;
}
export interface LogLine {
  /** The app that said it. */
  app: string;
  at: string;
  level: string;
  text: string;
}
/** What the service's /testing answers. */
export interface TestingState {
  on: boolean;
  list: {
    /**
     * "old": the last list, more than 12 hours old or not fetched again. "names": no list, only
     * the names that GitHub gives. "offline": neither.
     */
    state: "loading" | "ok" | "old" | "names" | "offline";
    made: string | null;
    checked: string | null;
    /** Apps that wait and did not fit in the list. */
    left: number;
  };
  rows: (WaitingRow & { refused: Refusal | null; entryId: string })[];
  /** The hashes of the small pictures the TV has. */
  pictures: string[];
  /**
   * The apps on the TV that are tried or in development; `update`: the list has a new build.
   * `apart`: the catalog has an app of its id that cannot take its place: it is from another maker,
   * or this one has a package name of its own.
   */
  apps: { entryId: string; update: boolean; apart?: "maker" | "name" }[];
  computer: {
    open: boolean;
    /** Ten tries went wrong: closed until the page opens again. */
    ended: boolean;
    ask: ComputerAsk | null;
    known: ComputerView[];
  };
  log: LogLine[];
}
/** An entry of the catalog. `refuse`: this TV's Tizen is older than `tizen`, which the app needs. */
export interface ListedEntry extends CatalogEntry {
  refuse?: { tizen: string } | null;
}
/** A community row: a catalog entry nobody reviewed, with what the last scan of its file found. */
export interface CommunityView extends CatalogEntry {
  scan: { privileges: string[]; hosts: string[]; findings: number; rules: string[] };
  scannedAt: string;
}
export interface JobView {
  entryId: string;
  kind: string;
  reason: string;
  state: "queued" | "running";
  step?: string;
  percent?: number;
  /** The person asked for it just now and the service has not confirmed it yet (state.ts). */
  asked?: true;
}
export interface SettingsView {
  quietStart: string;
  quietEnd: string;
  unreviewed: boolean;
  language: string;
  earlyGroup: boolean;
  defaultPolicy: Policy;
  firstRunDone: boolean;
  /** The one invitation to scan the phone's code was shown (absent in an older store's state). */
  phoneInvited?: boolean;
  newShown: string;
  /** The place "Testing" is on. */
  testing: boolean;
}
export interface CertificateView {
  validUntil: string | null;
  deviceIds: string[];
  signsApps: boolean;
  sharedCopyPresent: boolean;
  present: boolean;
}
export interface HealthRow {
  id: string;
  ok: boolean;
  /** The page words it: its string `health.<code>` with `args`. */
  code: string;
  args?: Record<string, string>;
  fix?: "renew-certificate" | "refresh-catalog" | "update-store";
}
/** What the page has on the screen, for a phone to draw (service/api.ts, Showing). */
export interface Showing {
  page: "home" | "search" | "app" | "apps" | "settings" | "other";
  app: string;
  letters: string;
}
/**
 * Whether the TV takes the store's own connection. `code` names its refusal; `restart`: its address
 * is right, only the restart is missing; `address`: the TV's own on its network, for a phone's code.
 */
export interface TvRefusal {
  takes: false;
  code: string;
  restart: boolean;
  address: string | null;
}
export type TvAnswer = { takes: true } | TvRefusal;
/** The /state snapshot. */
export interface PhoneLink {
  url: string;
  code: string;
  paired: number;
  /** The kind of device that paired last: "android", "iphone", "ipad", or "" when not known. */
  device?: string;
  /** The kinds of the phones that have the page open now, "phone" when not known. */
  here?: string[];
  /** Those of all phones that were let in and not forgotten. */
  known?: string[];
}
export interface StoreState {
  /** Six digits for the person to compare with the installer's, while a handoff waits for that. */
  compare?: string | null;
  /** The phone page's address and pairing code; null while it is off. */
  phone?: PhoneLink | null;
  apps: AppView[];
  /** Apps that a cut install took from the TV and that nobody has installed or removed since. */
  lost?: AppView[];
  queue: JobView[];
  /** True while the service downloads its first catalog (none is saved yet). */
  catalogLoading?: boolean;
  catalog: {
    entries: ListedEntry[];
    fetchedAt: string;
    /** The signed catalog version, once the service has fetched one that says it. */
    version?: number;
    expires: string;
    stale: boolean;
    /** Empty unless Settings > Unreviewed apps is on. */
    community?: CommunityView[];
    /** The community rows while that switch is off: Search counts its matches among them. */
    hidden?: CommunityView[];
  } | null;
  /** Entries that are not in the catalog, shown before anyone approved them. */
  previews?: Preview[];
  /** The catalog's pull requests that wait for review. */
  pulls?: { number: number; title: string; user: string }[];
  /** Entry id to its kept icon's hash, "" when the store gave it up; on its way: left out. */
  icons?: Record<string, string>;
  /** Entry id to the SHA-256 of each kept screenshot, in the entry's order. */
  screenshots?: Record<string, string[]>;
  /** The page's drawings the store keeps (art.tsx's names). */
  made?: string[];
  settings: SettingsView;
  /** True for a store built from a release tag; a test build is not one. */
  release?: boolean;
  certificate: CertificateView;
  health: { ok: boolean; problems: number } | null;
  /** Null while it is not known (and left out by an older service). */
  tv?: TvAnswer | null;
  /** The apps with DevTools on: the port on the TV, and when they switch off (ISO). */
  devtools?: Record<string, { port: number; until: string }>;
  /** Entry id to its last job's failure, kept until another job for it starts. */
  failures?: Record<string, { kind: string; code: string }>;
}
/** An entry from a pull request (`pull`) or a computer, not in the catalog; `trial.id` is its own id. */
export type Preview = CatalogEntry & { preview: true; pull?: number; trial?: { id: string } };
