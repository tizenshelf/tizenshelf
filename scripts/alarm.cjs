// The alarm for runs nobody watches (alarm.yml runs it every hour). A failure inside a run cannot
// report itself when the run never starts (startup_failure) or is cut off at its time limit, and a
// schedule that stopped firing fails nothing at all; so this looks at every workflow's recent runs
// from the outside. A workflow fails when its latest run that counts failed (for a daily or faster
// schedule, its latest two), its schedule is switched off or has not succeeded within twice its
// period plus three hours (GitHub starts busy schedules late), or a run has waited over a day for a
// person's approval (a release's "Approve and deploy"). One issue per repository,
// "Automation status" (label ci-failure), lists what fails: opened when something fails, told when
// the list grows, reminded at most every 12 hours while it lasts, and closed once nothing fails.
// When the catalog's timestamp runs low, every message starts with the time TVs stop installing.
// The same file runs in tizenshelf and tizenshelf-catalog; keep the two copies equal.
"use strict";

const HOUR = 3600 * 1000;
// How late GitHub may start a scheduled run when it is busy.
const SCHEDULE_DELAY_HOURS = 3;
const LABEL = "ci-failure";
const TITLE = "Automation status";
const REMIND_HOURS = 12;
const APPROVAL_HOURS = 24;
// Runs nobody is waiting on. A failing pull request run is seen by its author; only its
// startup_failure (a broken workflow file) counts, and a pull request workflow's success.
const UNATTENDED = new Set(["schedule", "push", "workflow_dispatch", "workflow_run"]);
const NOT_A_RESULT = new Set(["skipped", "neutral", "stale", "action_required"]);

/** The period of a cron schedule in hours, for the forms used here (hourly, daily, weekly). */
function cronPeriodHours(cron) {
  const [, hour, , , weekday] = cron.trim().split(/\s+/);
  if (weekday !== "*") return 168 / weekday.split(",").length;
  if (hour === "*") return 1;
  return 24 / hour.split(",").length;
}

/** The shortest period among a workflow file's schedules, or null when it has none. */
function schedulePeriodHours(workflowText) {
  const periods = [...workflowText.matchAll(/^\s*-\s*cron:\s*["']([^"']+)["']/gm)].map((match) =>
    cronPeriodHours(match[1])
  );
  return periods.length ? Math.min(...periods) : null;
}

const time = (value) => Date.parse(value);

/** A cancelled run that a newer run of the same workflow replaced (concurrency) is no failure. */
function superseded(run, runs) {
  return runs.some(
    (other) =>
      time(other.created_at) > time(run.created_at) &&
      time(other.created_at) <= time(run.updated_at) + 60 * 1000
  );
}

/** Whether the scheduled run before `run` (newest first) also ended without success. */
function failedBefore(run, runs) {
  const before = runs
    .slice(runs.indexOf(run) + 1)
    .find(
      (other) =>
        other.event === "schedule" &&
        other.status === "completed" &&
        !NOT_A_RESULT.has(other.conclusion) &&
        !(other.conclusion === "cancelled" && superseded(other, runs))
    );
  return before !== undefined && before.conclusion !== "success";
}

/**
 * The state of one workflow from its runs (newest first): { failing: false } or
 * { failing: true, reason, url }. A cancelled run counts as failing unless a newer run replaced
 * it: a run cut off at its time limit ends as cancelled. `since` is when the workflow was made: a
 * schedule is not stale before its first two periods have passed.
 */
function verdict(runs, periodHours, now, since = 0) {
  const unattended = runs.filter((run) => UNATTENDED.has(run.event));
  const pullRequestOnly = unattended.length === 0;
  // A push that passed says nothing of what only the scheduled run checks (the nightly run's screens
  // in every language, for one): below it, a scheduled failure still counts.
  let pushed = false;
  for (const run of runs) {
    if (run.status !== "completed" || NOT_A_RESULT.has(run.conclusion)) continue;
    const counts =
      UNATTENDED.has(run.event) ||
      run.conclusion === "startup_failure" ||
      (pullRequestOnly && run.conclusion === "success");
    if (!counts || (pushed && run.event !== "schedule")) continue;
    if (run.conclusion === "success" && run.event !== "push") break;
    if (run.conclusion === "success") {
      pushed = true;
      continue;
    }
    if (run.conclusion === "cancelled" && superseded(run, runs)) continue;
    // One failed scheduled run is not yet an alarm: an outside service that refused it once is
    // cleared by the next run. Two in a row are (and a schedule with no success for twice its
    // period, below). A run that could not start does not clear itself: at once. So is one of a
    // schedule slower than daily, whose next run is days away.
    const once =
      run.event === "schedule" && run.conclusion !== "startup_failure" && !(periodHours > 24);
    if (once && !failedBefore(run, runs)) continue;
    const why =
      run.conclusion === "cancelled" ? "cancelled (likely its time limit)" : run.conclusion;
    return {
      failing: true,
      reason: `The latest ${run.event} run ended ${why}.`,
      url: run.html_url
    };
  }
  const waiting = runs.find(
    (run) => run.status === "waiting" && now - time(run.created_at) > APPROVAL_HOURS * HOUR
  );
  if (waiting) {
    const from = waiting.created_at.slice(0, 16).replace("T", " ");
    return {
      failing: true,
      reason: `A run from ${from} UTC waits for "Approve and deploy": approve it or reject it.`,
      url: waiting.html_url
    };
  }
  if (periodHours) {
    const success = unattended.find((run) => run.conclusion === "success" && run.event !== "push");
    // GitHub starts scheduled runs late when it is busy (hourly ones here often two hours
    // apart), so a schedule gets that delay on top of its two periods.
    const limit = 2 * periodHours + SCHEDULE_DELAY_HOURS;
    const from = success ? time(success.created_at) : time(since);
    if (now - from > limit * HOUR) {
      return {
        failing: true,
        reason: `It runs every ${periodHours} hours and has not succeeded in the last ${limit}.`,
        url: success ? success.html_url : null
      };
    }
  }
  return { failing: false };
}

/**
 * The live timestamp must keep more than `marginHours`, or TVs soon refuse the catalog: a failing
 * verdict says in `stops` when every TV stops installing, if the expiry can be read.
 */
function timestampVerdict(timestamp, now, marginHours) {
  const expires = time(timestamp && timestamp.signed && timestamp.signed.expires);
  const left = (expires - now) / HOUR;
  if (left > marginHours) return { failing: false };
  if (Number.isNaN(left)) {
    return { failing: true, reason: "The live timestamp.json has no readable expiry.", url: null };
  }
  return {
    failing: true,
    reason: `The live timestamp.json expires in ${left.toFixed(1)} hours (alarm below ${marginHours}).`,
    url: null,
    stops: expires
  };
}

/** The names an issue body lists, one "- **name**: reason" line each. */
const listed = (body) => [...(body || "").matchAll(/^- \*\*(.+?)\*\*:/gm)].map((match) => match[1]);

/** The failing entries as body lines. */
const lines = (failing) =>
  failing
    .map(([name, state]) => `- **${name}**: ${state.reason}${state.url ? ` ${state.url}` : ""}`)
    .join("\n");

/** The first line of a message: when TVs stop installing, if that is what fails. */
function headline(failing) {
  const stops = failing.map(([, state]) => state.stops).find((value) => value !== undefined);
  if (stops === undefined) return "";
  const when = new Date(stops).toISOString().slice(0, 16).replace("T", " ");
  return `TVs stop installing at ${when} UTC: the catalog's timestamp runs out then.\n\n`;
}

/**
 * What to do with the issues: `states` maps a name to a verdict; `issues` are the open ones with
 * the label. Any other open issue with the label (an older alarm) is closed. The body is rewritten
 * only when the list of names changes, so an unchanged list is reminded every 12 hours.
 */
function plan(states, issues, now) {
  const steps = [];
  const issue = issues.find((open) => open.title === TITLE);
  for (const other of issues) {
    if (other !== issue) {
      steps.push({ kind: "close", number: other.number, body: `Replaced by "${TITLE}"; closing.` });
    }
  }
  const failing = [...states].filter(([, state]) => state.failing);
  const names = failing.map(([name]) => name);
  const head = headline(failing);
  const body = `${head}Failing now:\n\n${lines(failing)}\n\nThis issue closes itself once nothing fails.`;
  if (!issue) {
    if (failing.length) steps.push({ kind: "create", title: TITLE, body });
    return steps;
  }
  if (!failing.length) {
    steps.push({ kind: "close", number: issue.number, body: "Nothing fails now; closing." });
    return steps;
  }
  const before = listed(issue.body);
  const added = names.filter((name) => !before.includes(name));
  if (added.length || before.length !== names.length) {
    steps.push({ kind: "edit", number: issue.number, body });
  }
  if (added.length) {
    steps.push({
      kind: "comment",
      number: issue.number,
      body: `${head}Now failing:\n\n${lines(failing.filter(([name]) => added.includes(name)))}`
    });
  } else if (
    before.length === names.length &&
    now - time(issue.updated_at) >= REMIND_HOURS * HOUR
  ) {
    steps.push({
      kind: "comment",
      number: issue.number,
      body: `${head}Still failing:\n\n${lines(failing)}`
    });
  }
  return steps;
}

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

/**
 * The sweep, from github-script in alarm.yml, with the checkout as the working directory.
 * ALSO_REPOS names the owner's other public repositories to look at too, for this one issue.
 */
async function sweep({
  github,
  context,
  fs = require("node:fs"),
  fetchJson = getJson,
  env = process.env,
  now = Date.now()
}) {
  const { owner, repo } = context.repo;
  const states = new Map();
  const others = (env.ALSO_REPOS ?? "").split(" ").filter(Boolean);
  for (const from of [repo, ...others]) {
    const at = { owner, repo: from };
    const workflows = await github.paginate(github.rest.actions.listRepoWorkflows, {
      ...at,
      per_page: 100
    });
    for (const workflow of workflows) {
      const { path } = workflow;
      if (!path.startsWith(".github/workflows/")) continue;
      let text = "";
      try {
        text =
          from === repo
            ? fs.readFileSync(path, "utf8")
            : Buffer.from(
                (await github.rest.repos.getContent({ ...at, path })).data.content,
                "base64"
              ).toString();
      } catch {
        // a workflow not on this checkout (deleted since): no schedule to keep
      }
      const period = schedulePeriodHours(text);
      const name = from === repo ? workflow.name : `${from} ${workflow.name}`;
      if (workflow.state !== "active") {
        // GitHub switches a schedule off by itself after 60 quiet days.
        const reason = `It has a schedule, but it is switched off (${workflow.state}).`;
        if (period) states.set(name, { failing: true, reason, url: null });
        continue;
      }
      const list = (query) =>
        github.rest.actions.listWorkflowRuns({ ...at, workflow_id: workflow.id, ...query });
      const runs = (await list({ per_page: 100 })).data.workflow_runs;
      if (period) {
        // Pull request runs can push the last scheduled success out of the recent ones.
        const [last] = (await list({ event: "schedule", status: "success", per_page: 1 })).data
          .workflow_runs;
        if (last && !runs.some((run) => run.id === last.id)) runs.push(last);
      }
      states.set(name, verdict(runs, period, now, workflow.created_at));
    }
  }
  if (env.TIMESTAMP_URL) {
    let timestamp = null;
    try {
      timestamp = await fetchJson(env.TIMESTAMP_URL);
    } catch {
      // unreadable counts as expired below
    }
    states.set(
      "timestamp expiry",
      timestampVerdict(timestamp, now, Number(env.TIMESTAMP_MARGIN_HOURS))
    );
  }
  const issues = await github.paginate(github.rest.issues.listForRepo, {
    owner,
    repo,
    state: "open",
    labels: LABEL,
    per_page: 100
  });
  const steps = plan(states, issues, now);
  for (const step of steps) {
    const issue = { owner, repo, issue_number: step.number };
    if (step.kind === "create") {
      await github.rest.issues.create({
        owner,
        repo,
        title: step.title,
        body: step.body,
        labels: [LABEL]
      });
    } else if (step.kind === "edit") {
      await github.rest.issues.update({ ...issue, body: step.body });
    } else {
      await github.rest.issues.createComment({ ...issue, body: step.body });
      if (step.kind === "close") await github.rest.issues.update({ ...issue, state: "closed" });
    }
  }
  return steps;
}

module.exports = { cronPeriodHours, schedulePeriodHours, verdict, timestampVerdict, plan, sweep };
