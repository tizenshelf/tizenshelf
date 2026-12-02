// One job at a time; a second request for an app that is already queued or running joins the first.
// Written for TizenShelf (GPL-3.0).

import type { Job, JobResult, StepEvent } from "./installer";

export type JobEvent =
  | { entryId: string; kind: Job["kind"]; step: "queued" | "done" }
  | { entryId: string; kind: Job["kind"]; step: "failed"; code: string; message: string }
  | ({ entryId: string; kind: Job["kind"] } & StepEvent);

export interface JobView {
  entryId: string;
  kind: Job["kind"];
  reason: Job["reason"];
  state: "queued" | "running";
  /** The step a running job is on. */
  step?: string;
  percent?: number;
}

export interface QueueDeps {
  run(job: Job, report: (event: StepEvent) => void): Promise<JobResult>;
}

export interface Queue {
  enqueue: (job: Job) => Promise<JobResult>;
  list(): JobView[];
  /** The job queued or running for an app, if any. */
  active(entryId: string): Job | null;
  onChange(listener: (event: JobEvent) => void): void;
}

interface Waiting {
  job: Job;
  promise: Promise<JobResult>;
  start(): Promise<void>;
  view: JobView;
}

function noop(): void {
  // The chain goes on whatever one job did.
}

export function createQueue(deps: QueueDeps): Queue {
  const waiting: Waiting[] = [];
  const listeners: ((event: JobEvent) => void)[] = [];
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
        return Promise.resolve({
          entryId: job.entryId,
          kind: job.kind,
          ok: false,
          code: "JOB_RUNNING",
          message: "Another job for that app is already waiting or running"
        });
      }
      const view: JobView = {
        entryId: job.entryId,
        kind: job.kind,
        reason: job.reason,
        state: "queued"
      };
      // Set by the promise's executor, which runs at once.
      let start!: () => Promise<void>;
      const promise = new Promise<JobResult>(function (resolve) {
        start = function () {
          view.state = "running";
          const stamp = { entryId: job.entryId, kind: job.kind };
          // A run that throws at once (not just one that rejects) is a failed job too.
          return Promise.resolve()
            .then(function () {
              return deps.run(job, function (event) {
                view.step = event.step;
                if (event.percent !== undefined) view.percent = event.percent;
                tell({ ...stamp, ...event });
              });
            })
            .then(
              function (result) {
                return result;
              },
              function (error: unknown) {
                const coded = error as { code?: unknown; message?: unknown };
                return {
                  ...stamp,
                  ok: false,
                  code: typeof coded.code === "string" ? coded.code : "INSTALL_FAILED",
                  message: typeof coded.message === "string" ? coded.message : "The job failed"
                };
              }
            )
            .then(function (result) {
              const at = waiting.indexOf(item);
              if (at >= 0) waiting.splice(at, 1);
              tell(
                result.ok
                  ? { ...stamp, step: "done" }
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
      const item: Waiting = { job: job, promise: promise, start: start, view: view };
      waiting.push(item);
      tell({ entryId: job.entryId, kind: job.kind, step: "queued" });
      tail = tail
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
