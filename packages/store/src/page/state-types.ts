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
  /** Set when the person is to be asked about it; `why` when it is urgent. */
  ask?: { why?: string } | null;
  /** Neither the catalog nor the community list names it any more; the TV keeps it. */
  unlisted?: boolean;
  /** An earlier TizenShelf installed it: an update removes it first, with its data. */
  otherKey?: boolean;
  /** A development app installed from a computer. */
  dev?: boolean;
  /** The tile name the store kept for a development app. */
  name?: string;
  /** Why the catalog withdrew the version the TV runs, or null. */
  withdrawn?: string | null;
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
  newShown: string;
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
  fix?: "renew-certificate" | "refresh-catalog" | "remove-shared-copy" | "update-store";
}
/** The /state snapshot. */
export interface PhoneLink {
  url: string;
  code: string;
  paired: number;
  /** The kind of device that paired last: "android", "iphone", "ipad", or "" when not known. */
  device?: string;
}
export interface StoreState {
  /** The phone page's address and pairing code; null while it is off. */
  phone?: PhoneLink | null;
  apps: AppView[];
  queue: JobView[];
  /** True while the service downloads its first catalog (none is saved yet). */
  catalogLoading?: boolean;
  catalog: {
    entries: CatalogEntry[];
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
  /** `tv` false: the TV refuses the store's own connection (Developer Mode points elsewhere). */
  health: { ok: boolean; problems: number; tv?: boolean; restart?: boolean } | null;
  /** App ids with DevTools on and when each switches off (ISO). */
  devtools?: Record<string, string>;
  /** Entry id to its last job's failure, kept until another job for it starts. */
  failures?: Record<string, { kind: string; code: string }>;
}
/** An entry from a pull request (`pull`) or a computer, not in the catalog. */
export type Preview = CatalogEntry & { preview: true; pull?: number };
