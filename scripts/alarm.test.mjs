// The same cases as alarm.test.js in tizenshelf-catalog, which keeps an equal copy of alarm.cjs.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  cronPeriodHours,
  schedulePeriodHours,
  verdict,
  timestampVerdict,
  plan,
  sweep
} = require("./alarm.cjs");

const NOW = Date.parse("2026-12-05T12:00:00Z");
const at = (hoursAgo) => new Date(NOW - hoursAgo * 3600 * 1000).toISOString();
const run = (hoursAgo, conclusion, event = "schedule", minutes = 5) => ({
  event,
  status: "completed",
  conclusion,
  created_at: at(hoursAgo),
  updated_at: at(hoursAgo - minutes / 60),
  html_url: `https://example.test/runs/${hoursAgo}`
});

test("schedules read as their period", () => {
  assert.equal(cronPeriodHours("41 * * * *"), 1);
  assert.equal(cronPeriodHours("17 3,15 * * *"), 12);
  assert.equal(cronPeriodHours("41 4 * * *"), 24);
  assert.equal(cronPeriodHours("29 3 * * 0"), 168);
  assert.equal(
    schedulePeriodHours(
      "on:\n  schedule:\n    - cron: \"29 3 * * 0\"\n    - cron: '17 3,15 * * *'\n"
    ),
    12
  );
  assert.equal(schedulePeriodHours("on:\n  push:\n"), null);
});

test("the latest run that counts decides", () => {
  assert.equal(verdict([run(1, "success"), run(2, "failure")], 24, NOW).failing, false);
  for (const conclusion of ["failure", "timed_out", "startup_failure"]) {
    const state = verdict([run(1, conclusion, "push"), run(2, "success")], 24, NOW);
    assert.equal(state.failing, true);
    assert.match(state.reason, new RegExp(conclusion));
    assert.equal(state.url, "https://example.test/runs/1");
  }
  // A schedule: one failure that the run before did not share waits for the next run; two in a
  // row, or a run that could not start, are an alarm at once.
  assert.equal(verdict([run(1, "failure"), run(2, "success")], 24, NOW).failing, false);
  assert.equal(verdict([run(1, "failure")], 24, NOW, at(3)).failing, false);
  // Of a weekly schedule the next run is a week away: one failure is an alarm.
  assert.equal(verdict([run(1, "failure"), run(169, "success")], 168, NOW).failing, true);
  const twice = verdict(
    [run(1, "failure"), run(1.5, "success", "push"), run(2, "timed_out")],
    24,
    NOW
  );
  assert.equal(twice.failing, true);
  assert.equal(twice.url, "https://example.test/runs/1");
  assert.equal(verdict([run(1, "startup_failure"), run(2, "success")], 24, NOW).failing, true);
  // Running, skipped and failing pull request runs say nothing about the unattended runs.
  const running = { ...run(0, null), status: "in_progress" };
  assert.equal(
    verdict(
      [running, run(0.5, "skipped"), run(0.7, "failure", "pull_request"), run(1, "success")],
      24,
      NOW
    ).failing,
    false
  );
});

test("a push that passed does not hide a schedule that keeps failing", () => {
  const push = run(1, "success", "push");
  const twice = verdict([push, run(8, "failure"), run(32, "failure")], 24, NOW);
  assert.equal(twice.failing, true);
  assert.equal(twice.url, "https://example.test/runs/8");
  assert.equal(verdict([push, run(8, "failure"), run(32, "success")], 24, NOW).failing, false);
  assert.equal(verdict([push, run(60, "success")], 24, NOW).failing, true);
  // It does clear the push before it, and so does a run by hand.
  assert.equal(
    verdict([push, run(2, "failure", "push"), run(8, "success")], 24, NOW).failing,
    false
  );
  const byHand = run(1, "success", "workflow_dispatch");
  assert.equal(verdict([byHand, run(8, "failure"), run(32, "failure")], 24, NOW).failing, false);
});

test("a run cut off at its limit fails; one replaced by a newer run does not", () => {
  const cutOff = verdict(
    [run(1, "cancelled", "schedule", 45), run(2, "cancelled", "schedule", 45)],
    1,
    NOW
  );
  assert.deepEqual([cutOff.failing, /time limit/.test(cutOff.reason)], [true, true]);
  const running = (hoursAgo) => ({ ...run(hoursAgo, null, "push"), status: "in_progress" });
  // Replaced: the newer run started while the older one still ran.
  assert.equal(verdict([running(1), run(1.01, "cancelled", "push", 30)], null, NOW).failing, false);
  // Not replaced: the newer run started after the older one had ended.
  assert.equal(
    verdict([running(0.2), run(1.01, "cancelled", "push", 30)], null, NOW).failing,
    true
  );
});

test("a pull request workflow counts its startup failures and its successes", () => {
  assert.equal(
    verdict([run(1, "startup_failure", "pull_request_target")], null, NOW).failing,
    true
  );
  assert.equal(
    verdict(
      [run(1, "success", "pull_request_target"), run(2, "startup_failure", "pull_request_target")],
      null,
      NOW
    ).failing,
    false
  );
  // With unattended runs, a pull request's success does not clear their failure.
  assert.equal(
    verdict([run(1, "success", "pull_request"), run(2, "failure")], 168, NOW).failing,
    true
  );
});

test("a release that waits over a day for its approval is named", () => {
  const waits = (hoursAgo) => ({ ...run(hoursAgo, null, "push"), status: "waiting" });
  assert.equal(verdict([waits(23), run(200, "success", "push")], null, NOW).failing, false);
  assert.deepEqual(verdict([waits(25), run(200, "success", "push")], null, NOW), {
    failing: true,
    reason:
      'A run from 2026-12-04 11:00 UTC waits for "Approve and deploy": approve it or reject it.',
    url: "https://example.test/runs/25"
  });
  // A failure says more than the wait.
  const failed = verdict([waits(25), run(30, "failure", "push")], null, NOW);
  assert.match(failed.reason, /ended failure/);
});

test("a schedule that has not succeeded within twice its period and three hours is stale", () => {
  const stale = verdict([run(30, "success")], 12, NOW);
  assert.equal(stale.failing, true);
  assert.match(stale.reason, /every 12 hours.*last 27/);
  assert.equal(stale.url, "https://example.test/runs/30");
  assert.equal(verdict([run(20, "success")], 12, NOW).failing, false);
  assert.deepEqual(verdict([], 24, NOW), {
    failing: true,
    reason: "It runs every 24 hours and has not succeeded in the last 51.",
    url: null
  });
  assert.equal(verdict([], null, NOW).failing, false);
  // An hourly schedule that GitHub starts two and a half hours apart is not stale.
  assert.equal(verdict([run(2.5, "success")], 1, NOW).failing, false);
  assert.equal(verdict([run(6, "success")], 1, NOW).failing, true);
  // A new schedule has two periods before it can be stale.
  assert.equal(verdict([], 168, NOW, at(100)).failing, false);
  assert.equal(verdict([], 168, NOW, at(400)).failing, true);
});

test("the timestamp alarms below its margin", () => {
  const expiring = (hours) => ({ signed: { expires: at(-hours) } });
  assert.equal(timestampVerdict(expiring(11), NOW, 10).failing, false);
  assert.match(timestampVerdict(expiring(9.5), NOW, 10).reason, /expires in 9\.5 hours/);
  assert.match(timestampVerdict(null, NOW, 10).reason, /no readable expiry/);
  assert.equal(timestampVerdict(null, NOW, 10).stops, undefined);
});

test("a low timestamp puts the time TVs stop installing first", () => {
  const low = timestampVerdict({ signed: { expires: "2026-12-06T03:17:00Z" } }, NOW, 20);
  const other = { failing: true, reason: "Broke.", url: null };
  const first =
    "TVs stop installing at 2026-12-06 03:17 UTC: the catalog's timestamp runs out then.";
  const [create] = plan(
    new Map([
      ["publish", other],
      ["timestamp expiry", low]
    ]),
    [],
    NOW
  );
  assert.equal(create.body.split("\n")[0], first);
  assert.match(
    create.body,
    /^- \*\*timestamp expiry\*\*: The live timestamp\.json expires in 15\.3/m
  );
  const issue = { number: 1, title: "Automation status", body: create.body, updated_at: at(13) };
  const [remind] = plan(
    new Map([
      ["publish", other],
      ["timestamp expiry", low]
    ]),
    [issue],
    NOW
  );
  assert.equal(remind.body.split("\n")[0], first);
  // Without it, nothing changes.
  const [plain] = plan(new Map([["publish", other]]), [], NOW);
  assert.match(plain.body, /^Failing now:/);
});

test("one issue lists what fails", () => {
  const broke = { failing: true, reason: "Broke.", url: "https://example.test/runs/9" };
  const stale = { failing: true, reason: "Stale.", url: null };
  const ok = { failing: false };
  const body = (...list) =>
    `Failing now:\n\n${list.join("\n")}\n\nThis issue closes itself once nothing fails.`;
  const a = "- **A**: Broke. https://example.test/runs/9";
  const b = "- **B**: Stale.";
  const issue = (hoursAgo, text) => ({
    number: 1,
    title: "Automation status",
    body: text,
    updated_at: at(hoursAgo)
  });
  const states = (...entries) => new Map(entries);
  // Opened when something fails; nothing when nothing does.
  assert.deepEqual(plan(states(["A", broke], ["B", stale], ["C", ok]), [], NOW), [
    { kind: "create", title: "Automation status", body: body(a, b) }
  ]);
  assert.deepEqual(plan(states(["C", ok]), [], NOW), []);
  // The same list: quiet, then reminded after 12 hours.
  assert.deepEqual(plan(states(["A", broke]), [issue(2, body(a))], NOW), []);
  assert.deepEqual(plan(states(["A", broke]), [issue(13, body(a))], NOW), [
    { kind: "comment", number: 1, body: `Still failing:\n\n${a}` }
  ]);
  // A longer list is told at once; a shorter one is rewritten quietly.
  assert.deepEqual(plan(states(["A", broke], ["B", stale]), [issue(2, body(a))], NOW), [
    { kind: "edit", number: 1, body: body(a, b) },
    { kind: "comment", number: 1, body: `Now failing:\n\n${b}` }
  ]);
  assert.deepEqual(plan(states(["A", broke]), [issue(20, body(a, b))], NOW), [
    { kind: "edit", number: 1, body: body(a) }
  ]);
  // Closed once nothing fails; an older alarm issue is closed for good.
  assert.deepEqual(
    plan(
      states(["A", ok]),
      [{ number: 3, title: "Unattended run failing: A" }, issue(2, body(a))],
      NOW
    ),
    [
      { kind: "close", number: 3, body: 'Replaced by "Automation status"; closing.' },
      { kind: "close", number: 1, body: "Nothing fails now; closing." }
    ]
  );
});

test("the sweep reads every workflow and the timestamp, then acts on the issues", async () => {
  const calls = [];
  const workflows = [
    { id: 1, name: "release-pr", path: ".github/workflows/release-pr.yml", state: "active" },
    { id: 2, name: "timestamp", path: ".github/workflows/timestamp.yml", state: "active" },
    { id: 3, name: "old", path: ".github/workflows/old.yml", state: "disabled_manually" },
    { id: 4, name: "gone", path: ".github/workflows/gone.yml", state: "active" },
    { id: 5, name: "Dependabot", path: "dynamic/dependabot/dependabot-updates", state: "active" },
    {
      id: 6,
      name: "scan",
      path: ".github/workflows/scan.yml",
      state: "active",
      created_at: at(1000)
    },
    { id: 7, name: "rescan", path: ".github/workflows/rescan.yml", state: "disabled_inactivity" }
  ];
  const runs = {
    1: [run(1, "success", "push")],
    2: [run(30, "failure", "push")],
    4: [],
    6: [run(1, "success", "pull_request")]
  };
  // The last scheduled success is fetched apart: 6 has only pull request runs among the recent ones.
  const scheduled = {
    2: [{ ...run(30, "success"), id: 20 }],
    6: [{ ...run(100, "success"), id: 60 }]
  };
  const github = {
    paginate: async (method) =>
      method === "workflows"
        ? workflows
        : [
            { number: 1, title: "Unattended run failing: release-pr", updated_at: at(20) },
            { number: 2, title: "Automation status", body: "- **scan**: x", updated_at: at(1) }
          ],
    rest: {
      actions: {
        listRepoWorkflows: "workflows",
        listWorkflowRuns: async ({ workflow_id, event }) => ({
          data: { workflow_runs: event ? (scheduled[workflow_id] ?? []) : [...runs[workflow_id]] }
        })
      },
      issues: {
        listForRepo: "issues",
        create: async (args) => calls.push(["create", args.title, args.labels]),
        createComment: async (args) => calls.push(["comment", args.issue_number]),
        update: async (args) => calls.push(["update", args.issue_number, args.state ?? args.body])
      }
    }
  };
  const files = {
    ".github/workflows/timestamp.yml": '    - cron: "17 3,15 * * *"\n',
    ".github/workflows/scan.yml": '    - cron: "29 3 * * 0"\n',
    ".github/workflows/rescan.yml": '    - cron: "53 2 * * 3"\n',
    ".github/workflows/release-pr.yml": "on: push\n"
  };
  const fs = {
    readFileSync: (path) => {
      if (!(path in files)) throw new Error("ENOENT");
      return files[path];
    }
  };
  const context = { repo: { owner: "o", repo: "r" } };
  const env = {
    TIMESTAMP_URL: "https://example.test/timestamp.json",
    TIMESTAMP_MARGIN_HOURS: "10"
  };
  await sweep({
    github,
    context,
    fs,
    env,
    now: NOW,
    fetchJson: async () => ({ signed: { expires: at(-5) } })
  });
  const listed = [
    "TVs stop installing at 2026-12-05 17:00 UTC: the catalog's timestamp runs out then.",
    "",
    "Failing now:",
    "",
    "- **timestamp**: The latest push run ended failure. https://example.test/runs/30",
    "- **rescan**: It has a schedule, but it is switched off (disabled_inactivity).",
    "- **timestamp expiry**: The live timestamp.json expires in 5.0 hours (alarm below 10).",
    "",
    "This issue closes itself once nothing fails."
  ].join("\n");
  assert.deepEqual(calls.slice(0, 4), [
    ["comment", 1],
    ["update", 1, "closed"],
    ["update", 2, listed],
    ["comment", 2]
  ]);
  assert.equal(calls.length, 4);
  // An unreadable timestamp is an alarm too.
  calls.length = 0;
  await sweep({
    github,
    context,
    fs,
    env,
    now: NOW,
    fetchJson: async () => {
      throw new Error("offline");
    }
  });
  assert.match(calls[2][2], /timestamp expiry\*\*: The live timestamp.json has no readable expiry/);
});

test("another repository's workflows go into the same issue, by its name", async () => {
  const created = [];
  const asked = [];
  const cron = Buffer.from('    - cron: "41 3 * * 0"\n').toString("base64");
  const github = {
    paginate: async (method, { repo }) =>
      method === "workflows"
        ? [{ id: repo, name: "ci", path: ".github/workflows/ci.yml", state: "active" }]
        : [],
    rest: {
      actions: {
        listRepoWorkflows: "workflows",
        listWorkflowRuns: async ({ workflow_id, event }) => {
          asked.push([workflow_id, event]);
          return {
            data: { workflow_runs: [run(1, workflow_id === "r" ? "success" : "failure", "push")] }
          };
        }
      },
      repos: { getContent: async () => ({ data: { content: cron } }) },
      issues: {
        listForRepo: "issues",
        create: async (args) => created.push([args.repo, args.body])
      }
    }
  };
  await sweep({
    github,
    context: { repo: { owner: "o", repo: "r" } },
    fs: { readFileSync: () => "on: push\n" },
    env: { ALSO_REPOS: "other" },
    now: NOW
  });
  assert.equal(created.length, 1);
  assert.equal(created[0][0], "r");
  assert.match(created[0][1], /^- \*\*other ci\*\*: The latest push run ended failure\./m);
  assert.doesNotMatch(created[0][1], /^- \*\*ci\*\*/m);
  // its own workflow file, not this checkout's, says whether it has a schedule
  assert.deepEqual(
    asked.filter(([, event]) => event),
    [["other", "schedule"]]
  );
});

test("a workflow that no longer exists drops out of the list", () => {
  const gone = {
    number: 7,
    title: "Automation status",
    body: "- **Gone**: Broke.",
    updated_at: new Date(0).toISOString()
  };
  const steps = plan(new Map([["A", { failing: false }]]), [gone], Date.now());
  assert.deepEqual(steps, [{ kind: "close", number: 7, body: "Nothing fails now; closing." }]);
});
