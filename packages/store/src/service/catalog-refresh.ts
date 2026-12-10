// SPDX-License-Identifier: GPL-3.0-only
// When the catalog is downloaded again: every 6 hours, soon again after a failure, when the page
// opens on a copy older than a quarter of an hour; and what the page hears after each download.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { StoreEvent } from "./api";
import type { CatalogSync, CatalogView } from "./catalog-sync";
import type { IconCache } from "./icons";

export const REFRESH_MS = 6 * 60 * 60 * 1000;
// The service outlives the page: a page opened later than this after the last download asks again,
// so a reopened store never shows a catalog hours old as the current one.
const OPEN_REFRESH_MS = 15 * 60 * 1000;
// A failed refresh (no network yet, a TV that has no time yet) is tried again soon, not in 6 hours.
export const REFRESH_RETRY_MS = [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000, 60 * 60 * 1000];

export interface CatalogRefreshDeps {
  catalog: CatalogSync;
  icons: IconCache;
  /** Every app the store can show. */
  shown: () => CatalogEntry[];
  emit: (event: StoreEvent) => void;
  /** The real clock. */
  now: () => Date;
  /** The store's clock (clock.ts). */
  storeNow: () => Date;
  log: (event: string, detail?: unknown) => void;
  /** Called after each download, good or stale. */
  refreshed: () => void;
  /** 0: no timed downloads (tests). */
  refreshMs: number;
  retryMs: number[];
}

export interface CatalogRefresh {
  /** What the page and the apps hear of a download that ended. */
  tell: (view: CatalogView) => void;
  refresh: () => Promise<void>;
  /** Downloads again when the saved copy is older than a quarter of an hour. */
  refreshOld: () => void;
  /** The first download and the timer of the next ones. */
  start: () => void;
  stop: () => void;
  /** True while the first download runs with no saved catalog. */
  loading: () => boolean;
  /** When the catalog was last refreshed, by the TV's own clock: the apps compare it with theirs. */
  checkedAt: () => number;
}

export function createCatalogRefresh(d: CatalogRefreshDeps): CatalogRefresh {
  let checkedAt = Date.parse(d.catalog.current()?.fetchedAt ?? "") || 0;
  // What the page last heard of the catalog, but for the time of the refresh.
  let lastView = "";
  let loading = false;
  let stopped = false;
  let retries = 0;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let interval: ReturnType<typeof setInterval> | null = null;

  // The page hears of a refresh that changed what it shows, and again once new icons are kept.
  // A refresh that found nothing new costs it no new state.
  const tell = function (view: CatalogView): void {
    const data = { fetchedAt: view.fetchedAt, stale: view.stale };
    const seen = JSON.stringify({ ...view, fetchedAt: "" });
    const changed = seen !== lastView;
    lastView = seen;
    if (changed) d.emit({ type: "catalog", data: data });
    if (!view.stale) checkedAt = d.now().getTime();
    d.refreshed();
    // each picture as soon as it is kept (the page reads the state once for a burst of them),
    // and at the end, for the icons given up
    const pictureKept = function (): void {
      d.emit({ type: "catalog", data: data });
    };
    void d.icons.sync(d.shown(), pictureKept).then(function () {
      if (changed) pictureKept();
    });
  };

  // After a refresh: a failed one (a stale view is the last good copy) is tried again shortly,
  // waiting longer each time, until one succeeds; the 6-hour interval goes on meanwhile.
  const settle = function (ok: boolean): void {
    if (retry) clearTimeout(retry);
    retry = null;
    if (ok) {
      retries = 0;
      return;
    }
    if (stopped) return;
    const wait = d.retryMs[Math.min(retries, d.retryMs.length - 1)];
    retries += 1;
    retry = setTimeout(function () {
      retry = null;
      void refresh();
    }, wait);
  };

  const refresh = function (): Promise<void> {
    return d.catalog.refresh().then(
      function (view) {
        tell(view);
        settle(!view.stale);
      },
      function (error: unknown) {
        d.log("catalog-refresh-failed", String((error as { code?: unknown }).code ?? error));
        settle(false);
      }
    );
  };

  return {
    tell: tell,
    refresh: refresh,
    refreshOld: function () {
      const view = d.catalog.current();
      const age = view ? d.storeNow().getTime() - Date.parse(view.fetchedAt) : 0;
      if (d.refreshMs > 0 && age >= OPEN_REFRESH_MS) void refresh();
    },
    start: function () {
      if (d.refreshMs <= 0) return;
      loading = true;
      void refresh().then(function () {
        loading = false;
        // A failed first download sends no catalog event: this one tells the page to stop waiting.
        d.emit({ type: "catalog", data: { settled: true } });
      });
      interval = setInterval(function () {
        void refresh();
      }, d.refreshMs);
    },
    stop: function () {
      stopped = true;
      if (retry) clearTimeout(retry);
      if (interval) clearInterval(interval);
    },
    loading: function () {
      return loading;
    },
    checkedAt: function () {
      return checkedAt;
    }
  };
}
