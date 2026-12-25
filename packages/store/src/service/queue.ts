// SPDX-License-Identifier: GPL-3.0-only
// One job at a time; a second request for an app that is already queued or running joins the first.
// A job may be cancelled while it downloads: it ends with no failure, and the next job starts.

import type { Job, JobResult, StepEvent } from "./installer";

interface JobStamp {
  entryId: string;
  kind: Job["kind"];
  reason: Job["reason"];
}

export type JobEvent =
  | (JobStamp & { step: "queued" | "done" | "cancelled" })
  | (JobStamp & { step: "failed"; code: string; message: string })
  | (JobStamp & StepEvent);

export interface JobView {
  entryId: string;
  kind: Job["kind"];
  reason: Job["reason"];
  state: "queued" | "running";
  /** The step a running job is on. */
  step?: string;
  percent?: number;
}

/** The last job for an app that failed, until another job for that app is queued. */
export interface JobFailure {
  kind: Job["kind"];
  reason: Job["reason"];
  code: string;
}

export interface QueueDeps {
  /** Runs a job; a download stops and rejects with CANCELLED once `cancel` resolves. */
  run(job: Job, report: (event: StepEvent) => void, cancel: Promise<void>): Promise<JobResult>;
  /** Resolves when the next job may start; until then it waits in the queue. */
  free?: () => Promise<void>;
}

export interface Queue {
  enqueue: (job: Job) => Promise<JobResult>;
  list(): JobView[];
  /** The job queued or running for an app, if any. */
  active(entryId: string): Job | null;
  /**
   * Entry id to the last failed job, kept until another job for that app is queued: a page that
   * was not listening when it failed (closed, reconnecting, the phone's install) still learns why.
   */
  failures(): Record<string, JobFailure>;
  /** Tells the failure of a job that an earlier start of the store did not end. */
  fail(job: Job, code: string): void;
  /** Stops the app's job while it downloads; false when it is in any other step, or has none. */
  cancel: (entryId: string) => boolean;
  onChange(listener: (event: JobEvent) => void): void;
}

interface Waiting {
  job: Job;
  promise: Promise<JobResult>;
  start(): Promise<void>;
  stop(): void;
  view: JobView;
}

function noop(): void {
  // The chain goes on whatever one job did.
}

export function createQueue(deps: QueueDeps): Queue {
  const waiting: Waiting[] = [];
  const listeners: ((event: JobEvent) => void)[] = [];
  let failed: Record<string, JobFailure> = {};
  const forget = function (entryId: string): void {
    const rest: Record<string, JobFailure> = {};
    Object.keys(failed).forEach(function (id) {
      if (id !== entryId) rest[id] = failed[id];
    });
    failed = rest;
  };
  let tail: Promise<void> = Promise.resolve();
  const tell = function (event: JobEvent): void {
    listeners.forEach(function (listener) {
      try {
        listener(event);
      } catch {
        // A listener that throws (a closed event stream, a full disk) must not stop the queue.
      }
    });
  };
  return {
    enqueue: function (job) {
      const same = waiting.filter(function (item) {
        return item.job.entryId === job.entryId;
      });
      if (same.length) {
        // The same request joins the running one; a different one is refused, not dropped.
        if (same[0].job.kind === job.kind) return same[0].promise;
        const refused = {
          entryId: job.entryId,
          kind: job.kind,
          ok: false,
          code: "JOB_RUNNING",
          message: "Another job for that app is already waiting or running"
        };
        // A person who asked (Update all) is told; the store's own jobs just try again later.
        if (job.reason === "user") {
          tell({
            entryId: job.entryId,
            kind: job.kind,
            reason: job.reason,
            step: "failed",
            code: refused.code,
            message: refused.message
          });
        }
        return Promise.resolve(refused);
      }
      const view: JobView = {
        entryId: job.entryId,
        kind: job.kind,
        reason: job.reason,
        state: "queued"
      };
      // Set by the promises' executors, which run at once.
      let start!: () => Promise<void>;
      let stop!: () => void;
      const cancel = new Promise<void>(function (resolve) {
        stop = resolve;
      });
      const promise = new Promise<JobResult>(function (resolve) {
        start = function () {
          view.state = "running";
          const stamp = { entryId: job.entryId, kind: job.kind, reason: job.reason };
          // A run that throws at once (not just one that rejects) is a failed job too.
          return Promise.resolve()
            .then(function () {
              return deps.run(
                job,
                function (event) {
                  view.step = event.step;
                  view.percent = event.percent;
                  tell({ ...stamp, ...event });
                },
                cancel
              );
            })
            .then(
              function (result) {
                return result;
              },
              function (error: unknown) {
                const coded = error as { code?: unknown; message?: unknown };
                return {
                  entryId: job.entryId,
                  kind: job.kind,
                  ok: false,
                  code: typeof coded.code === "string" ? coded.code : "INSTALL_FAILED",
                  message: typeof coded.message === "string" ? coded.message : "The job failed"
                };
              }
            )
            .then(function (result) {
              const at = waiting.indexOf(item);
              if (at >= 0) waiting.splice(at, 1);
              const cancelled = result.code === "CANCELLED";
              if (!result.ok && !cancelled) {
                failed[job.entryId] = {
                  kind: job.kind,
                  reason: job.reason,
                  code: result.code ?? "INSTALL_FAILED"
                };
              }
              tell(
                result.ok || cancelled
                  ? { ...stamp, step: result.ok ? "done" : "cancelled" }
                  : {
                      ...stamp,
                      step: "failed",
                      code: result.code ?? "INSTALL_FAILED",
                      message: result.message ?? "The job failed"
                    }
              );
              resolve(result);
            });
        };
      });
      const item: Waiting = { job: job, promise: promise, start: start, stop: stop, view: view };
      waiting.push(item);
      forget(job.entryId);
      tell({ entryId: job.entryId, kind: job.kind, reason: job.reason, step: "queued" });
      tail = tail
        .then(deps.free)
        .then(function () {
          return item.start();
        })
        .then(noop, noop);
      return promise;
    },
    active: function (entryId) {
      const found = waiting.filter(function (item) {
        return item.job.entryId === entryId;
      });
      return found.length ? found[0].job : null;
    },
    cancel: function (entryId) {
      const found = waiting.filter(function (item) {
        return (
          item.job.entryId === entryId &&
          item.view.state === "running" &&
          item.view.step === "download"
        );
      });
      if (found.length) found[0].stop();
      return found.length > 0;
    },
    failures: function () {
      const copy: Record<string, JobFailure> = {};
      Object.keys(failed).forEach(function (id) {
        copy[id] = { ...failed[id] };
      });
      return copy;
    },
    fail: function (job, code) {
      const stamp = { entryId: job.entryId, kind: job.kind, reason: job.reason };
      failed = { ...failed, [job.entryId]: { kind: job.kind, reason: job.reason, code: code } };
      tell({ ...stamp, step: "failed", code: code, message: "The job did not end" });
    },
    list: function () {
      return waiting.map(function (item) {
        return { ...item.view };
      });
    },
    onChange: function (listener) {
      listeners.push(listener);
    }
  };
}
