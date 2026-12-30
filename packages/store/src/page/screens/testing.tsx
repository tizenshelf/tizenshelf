// SPDX-License-Identifier: GPL-3.0-only
// Testing: the apps that wait for an answer in the catalog, those that are tried on this TV, and
// those that come from a computer. It looks as Home does: the app with the focus beside its large
// tile, a row of choices and the tiles. An app's page opens round the tile, in the same screen: the
// words stay, the check's line comes down to be its heading, and a field of the ground covers the
// tiles, which stay drawn under it. Only for who turned it on in Settings.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { jobOf, jobShare, useJobRoom, usePace } from "../app-progress";
import { FullShot } from "../app-shots";
import { afterArt, atRest, keepLetters, prefetchArt } from "../art";
import { addCss } from "../css";
import { focus } from "../focus";
import { Focusable, focusAt, registerDrawn } from "../focusable";
import { GRID } from "../home-tiles";
import { t } from "../i18n";
import { notInstalled } from "../install-problem";
import { At, iconState } from "../kit";
import { nextPart } from "../next-part";
import { RunLine, useShown } from "../loading";
import { setBarHidden } from "../rail";
import { setRoom, useAway, warmTiles } from "../room";
import { registerScreen, router } from "../router";
import { keepQr } from "../search-qr";
import { Address, addressOf, phoneOf } from "../search-view";
import { sharedStore, useStore, type LiveJob, type StoreView } from "../state";
import type { ComputerAsk, Refusal, StoreState, TestingState } from "../state-types";
import { openPage, useTesting } from "../testing-data";
import { useFollow, useLayer, type Follow } from "../testing-focus";
import {
  appWords,
  computerOf,
  computerWords,
  emptyWords,
  linesOf,
  removeAllWords,
  removeWords
} from "../testing-lines";
import {
  appsOf,
  arriving,
  choicesOf,
  nextOf,
  type Choice,
  searchable,
  type Lists,
  type TestApp
} from "../testing-model";
import { Acts, BuildPage, headed, pinned, PULLS, TrialPage } from "../testing-page";
import {
  Choices,
  closeRow,
  PcTile,
  Places,
  shiftFor,
  TestCheck,
  TestWords,
  Tiles,
  useStill,
  Veil
} from "../testing-parts";
import { buildText, refusalOf, verdictOf } from "../testing-words";
import { ev } from "../tokens";

addCss(
  [
    ".tg-cmd{font-size:68px;font-weight:600;letter-spacing:-.02em;line-height:1.2}",
    ".tg-els{margin-top:22px;font-size:24px;color:" + ev.muted + "}",
    ".tg-els b{font-weight:600;color:rgba(245,245,247,.92)}"
  ].join("\n")
);

/** The service opens an entry once the page has come in: its answer draws the page again. */
const PIN_MS = 450;
/** The service closes the way for a computer after ten minutes. */
const COMPUTER_MS = 5 * 60000;
/** After Allow, the app is waited for this long before the way to begin is shown again. */
const ALLOWED_MS = 30000;

/** What Testing showed last, for when it comes back (to the same store). */
const memo: { of?: object; pick: Choice | null; app: string; searched: boolean } = {
  pick: null,
  app: "",
  searched: false
};

const isBuild = (id: string): boolean => id.startsWith("dev-");
const quiet = (call: Promise<unknown> | undefined): void => {
  void call?.then(undefined, () => undefined);
};

/** Lets a computer ask for as long as its place is `open`. */
function useComputer(open: boolean, view: StoreView): void {
  const api = view.api;
  useEffect(() => {
    if (!open || !api) return;
    quiet(api.testingComputer(true));
    const timer = setInterval(() => {
      quiet(api.testingComputer(true));
    }, COMPUTER_MS);
    return () => {
      clearInterval(timer);
      quiet(api.testingComputer(false));
    };
  }, [open, api === null]);
}

/** The large tile, for the app it is about (none: a computer, or a question). */
function useTile(p: {
  app: TestApp | null;
  /** Nothing to show: the store's own mark, dim. */
  mark: boolean;
  view: StoreView;
  /** On its page, an app that cannot be tried is dark. */
  dark: boolean;
  away: boolean;
  /** The focus went on to another app: this one's picture leaves with its words. */
  out: boolean;
}): void {
  const { app, mark, out } = p;
  const away = useAway(p.away, out);
  const job = app ? jobOf(p.view, app.id) : undefined;
  const room = useJobRoom(app?.id ?? "", job, p.dark && !job, usePace(jobShare(job)));
  const going = job?.kind === "remove";
  useLayoutEffect(() => {
    // (no light in Testing: plain ground)
    if (app)
      setRoom({
        picture: app.entry,
        ...room,
        ...(going ? { cover: 0, ms: 320 } : {}),
        light: 0,
        away: away,
        out: out,
        back: 160
      });
    else setRoom({ picture: mark ? "mark" : null, dim: mark, light: 0 });
  }, [app?.id, app && iconState(app.id), mark, away, out, room.cover, going]);
}

function cannot(app: TestApp | null, view: StoreView, refused: Refusal | null): boolean {
  if (!app) return false;
  if (notInstalled(view.failed?.[app.id])) return isBuild(app.id) || !app.app;
  return !app.app && (refused !== null || !!app.row?.refused);
}

/** The large tiles of the first row, drawn while nothing else happens. */
function usePrefetch(apps: TestApp[]): void {
  const ready = apps.slice(0, GRID.cols).filter((a) => iconState(a.id) !== "wait");
  useEffect(() => {
    prefetchArt(
      ready.map((a) => a.entry),
      "tile"
    );
    // (and every small one: no tile is without its picture as a held key passes it)
    prefetchArt(
      apps.map((a) => a.entry),
      "card"
    );
  }, [ready.map((a) => a.id).join(), apps.length]);
}

/** Finds an app by its id, also once the store took it over while its page was open. */
function useFind(lists: Lists): (id: string) => TestApp | null {
  const store = useRef<Record<string, string>>({});
  const all = lists.waiting.concat(lists.here, lists.mine);
  all.forEach((a) => {
    const own = a.app?.trial?.id ?? a.row?.app?.id;
    if (own) store.current[a.id] = own;
  });
  return (id) =>
    all.find((a) => a.id === id) ??
    lists.here.find((a) => a.adopted !== undefined && a.id === store.current[id]) ??
    (isBuild(id) ? arriving(id) : null);
}

/**
 * The entry behind an open page: the service fetches it (its pictures, what it may do, and the
 * build that was looked at) once the page has come in. Returns why it could not, and a new try.
 */
function usePinned(
  page: string | null,
  app: TestApp | null,
  view: StoreView
): [Refusal | null, () => void] {
  const [refused, setRefused] = useState<{ id: string; why: Refusal } | null>(null);
  const row = page !== null ? app?.row : null;
  const pull = row?.pull;
  const blocked = !!row?.refused;
  const pin = (): void => {
    if (!view.api || page === null || pull === undefined || blocked) return;
    view.api.testingOpen(pull).then(
      () => {
        setRefused(null);
      },
      (e: unknown) => {
        setRefused({ id: page, why: refusalOf(e) });
      }
    );
  };
  useEffect(() => {
    if (pull === undefined) return;
    const timer = setTimeout(pin, PIN_MS);
    keepQr(PULLS + String(pull));
    return () => {
      clearTimeout(timer);
    };
  }, [page, pull, row?.commit, blocked]);
  const entry = page === null || !app ? null : pinned(view, page);
  // (a widget brings its own icon)
  const letters =
    entry !== null && entry.kind !== "wgt" && !entry.icon && iconState(entry.id) !== "wait";
  useEffect(() => {
    if (!app || !letters) return;
    return atRest(() => {
      keepLetters(app.entry);
    });
  }, [page, letters]);
  const again = (): void => {
    quiet(view.api?.testingRefresh());
    pin();
  };
  return [refused?.id === page ? refused.why : null, again];
}

/** True for a while after a computer was allowed; its first build ends it. */
function useAllowed(): [boolean, (on: boolean) => void] {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (!allowed) return;
    const timer = setTimeout(() => {
      setAllowed(false);
    }, ALLOWED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [allowed]);
  return [allowed, setAllowed];
}

/** `enters`: it holds the focus until the choices come (a tab of the bar opens its own place). */
function Reading(props: { enters: boolean }): VNode {
  const waits = useShown(true);
  return (
    <div class="tg">
      <TestWords name={t("rail.testing")} summary="" />
      <div class={"os-ld" + (waits === "shown" ? "" : " wait")}>
        <At x={ev.safe.x} y={484} w={440}>
          <RunLine width={440} />
        </At>
        <At x={ev.safe.x} y={512} w={900} class="tg-els">
          <Focusable id="tg-reading" initial={props.enters} class="tg-rd">
            {t("testing.reading")}
          </Focusable>
        </At>
      </div>
      <Places />
    </div>
  );
}

/** The TV's address for a computer, whose way in is on the store's own port: the host is enough. */
function hostOf(state: StoreState): string {
  const phone = phoneOf(state);
  return phone ? addressOf(phone.url).replace(/[:/].*$/, "") : "";
}

// what a person types, the same in every language
const COMMAND = "tizenshelf dev";
const WHERE = "--tv ";

/** What to type on the computer. */
const Command = (props: { host: string; code: string }): VNode => (
  <At x={ev.safe.x} y={708} w={1728}>
    <div class="tg-cmd">
      <span dir="ltr">{COMMAND}</span>
    </div>
    <div class="tg-els">
      {t("pc.else")}{" "}
      <b dir="ltr">
        {WHERE}
        <Address address={props.host} />
        {" --code " + props.code}
      </b>
    </div>
  </At>
);

/** A row's height as drawn (Tiles measures it). */
const pitchNow = (): number =>
  Number(document.querySelector<HTMLElement>(".tg-ts")?.getAttribute("data-pitch") ?? GRID.pitch);

/** How far down the list the row with the focus is. */
const shiftNow = (follow: Follow): number => shiftFor(follow.row, pitchNow());

const moved = (shift: number, down: boolean): Record<string, string> | undefined =>
  down ? { transform: "translateY(-" + String(shift) + "px)" } : undefined;

function jobsOf(apps: TestApp[], view: StoreView): Record<string, LiveJob> {
  const jobs: Record<string, LiveJob> = {};
  apps.forEach((a) => {
    const job = jobOf(view, a.id);
    if (job) jobs[a.id] = job;
  });
  return jobs;
}

/** A computer asks while an app of that place is shown: the question takes its place. */
function useAsked(
  pick: Choice,
  page: string | null,
  answer: TestingState | null,
  uncover: () => void
): void {
  const asking = pick === "pc" && page !== null && !!answer?.computer.ask;
  useLayoutEffect(() => {
    if (asking) uncover();
  }, [asking]);
}

/** What covers the place: an app's page, a question over it, or its picture. */
function layerOf(shot: boolean, asked: boolean, page: boolean): string {
  if (shot) return "shot";
  if (asked) return "ask";
  return page ? "page" : "";
}

/** The state and the ways of the place: what is chosen, whose page is open, what is asked. */
function usePlace(
  id: string | undefined,
  view: StoreView,
  answer: TestingState | null,
  lists: Lists
) {
  const api = view.api;
  const reading = answer === null || (answer.list.state === "loading" && !lists.waiting.length);
  const choices = choicesOf(lists, answer);
  const [picked, setPicked] = useState<Choice | null>(memo.pick);
  const pick = picked && choices.includes(picked) ? picked : choices[0];
  const apps = appsOf(lists, pick);
  const first = apps[0] as TestApp | undefined;
  const [at, setAt] = useState(memo.app);
  const [page, setPage] = useState<string | null>(id ?? null);
  const [details, setDetails] = useState(false);
  // the app's picture has the whole screen
  const [shot, setShot] = useState(false);
  // (on an app's page: about that app; else about all that is tried)
  const [asks, setAsks] = useState(false);
  const [allowed, setAllowed] = useAllowed();
  const find = useFind(lists);
  const shown = page !== null ? find(page) : (apps.find((a) => a.id === at) ?? first ?? null);
  const computer = page === null && pick === "pc" ? answer?.computer : undefined;
  const question: ComputerAsk | null = computer?.ask ?? null;
  memo.app = at;
  useLayoutEffect(() => {
    openPage.id = page ?? "";
    return () => {
      openPage.id = "";
    };
  }, [page]);
  const follow = useFollow({
    pick: pick,
    apps: apps,
    at: shown?.id ?? "",
    page: page !== null,
    onPick: (choice) => {
      memo.pick = choice;
      setPicked(choice);
      setAt("");
      setAllowed(false);
    },
    appsOf: (choice) => appsOf(lists, choice),
    onApp: setAt
  });
  const asked = asks || (question !== null && page === null);
  // (Up from the details goes back to the buttons, and the page with it)
  useLayoutEffect(
    () =>
      focus.onChange((to) => {
        if (to?.startsWith("tg-b-")) setDetails(false);
      }),
    []
  );
  const land = useLayer(layerOf(shot, asked, page !== null));

  const open = (to: string): void => {
    follow.stop();
    setAt(to);
    setPage(to);
  };
  // the button that asked has the focus again
  const asker = useRef<string | null>(null);
  const ask = (): void => {
    asker.current = focus.current();
    setAsks(true);
  };
  const keep = (): void => {
    land.current = asker.current;
    setAsks(false);
  };
  // where the removed app's tile was, so that the next one there takes the focus
  const gone = useRef(0);
  const close = (): void => {
    const own = apps.findIndex((a) => a.id === page);
    const i = own < 0 ? Math.min(gone.current, apps.length - 1) : own;
    land.current = i < 0 ? null : "tg-t-" + apps[i].id;
    follow.toTile(i);
    if (i >= 0) setAt(apps[i].id);
    setDetails(false);
    setAsks(false);
    setPage(null);
    if (own < 0) closing.current = i;
  };
  const closing = useRef(-1);
  useLayoutEffect(() => {
    if (closing.current >= 0) closeRow(apps, closing.current);
    closing.current = -1;
  }, [page]);
  const next = page !== null ? (nextOf(apps, page) ?? nextOf(lists.waiting, page)) : null;
  useEffect(() => (next ? warmTiles([next.entry]) : undefined), [next?.id]);
  const goNext = (): void => {
    if (!next) return;
    open(next.id);
    focus.set("tg-b-1");
  };
  const removing = useRef("");
  const remove = (app: TestApp): void => {
    keep();
    gone.current = Math.max(0, apps.indexOf(app));
    quiet(api?.remove(app.id));
    removing.current = app.id;
  };
  const here = shown !== null && shown.app !== null;
  useLayoutEffect(() => {
    // removed: its page closes from the list of what is here, before a frame shows it as one to
    // try, and stays where it can be tried again
    if (page === null || removing.current !== page || here || jobOf(view, page)) return;
    removing.current = "";
    if (pick === "here" || pick === "pc" || !next) close();
    // (the next app is what the person most likely wants now, not to try this one again)
    else {
      registerDrawn();
      focus.set("tg-b-2");
    }
  }, [here, page, view.jobs, view.state]);
  useEffect(() => {
    // it left the list, and is not here: nothing to show
    if (page !== null && !reading && shown === null) close();
  }, [page, reading, shown === null]);

  // a build from the computer opens its page by itself, while the person looks at that place
  const building = Object.keys(view.jobs).find((j) => isBuild(j) && view.jobs[j].kind !== "remove");
  useEffect(() => {
    if (!building || pick !== "pc" || page !== null) return;
    setAllowed(false);
    open(building);
  }, [building, pick]);

  useAsked(pick, page, answer, () => {
    setDetails(false);
    setAsks(false);
    setPage(null);
  });

  const respond = (yes: boolean): void => {
    if (!api || !question) return;
    if (yes) setAllowed(true);
    api.testingAnswer(question.id, yes).then(undefined, () => {
      setAllowed(false);
    });
  };
  // Back: the details, then the page, then the question; then the bar, as on every screen
  const back = useRef<() => boolean>(() => false);
  back.current = () => {
    if (details) setDetails(false);
    else if (asks) keep();
    else if (page !== null) {
      if (page === id && router.depth() > 1) return false;
      close();
    } else if (question) respond(false);
    // (from far down the list, the choices and Search are one press away)
    else if (follow.row > 0 && focus.current()?.startsWith("tg-")) {
      // (Down then starts at the first tile again, which is the one in the frame)
      follow.stop();
      setAt("");
      focus.set("tg-c-" + pick);
    } else return false;
    return true;
  };
  useLayoutEffect(() => router.pushBack(() => back.current()), []);
  return {
    reading,
    choices,
    pick,
    apps,
    shown,
    next,
    page: page !== null && shown !== null,
    details: details && shown !== null,
    asks,
    allowed,
    computer,
    question,
    follow,
    open,
    close,
    goNext,
    remove,
    respond,
    keep,
    turnDetails: () => {
      setDetails(!details);
    },
    shot,
    showShot: () => {
      setShot(true);
    },
    closeShot: () => {
      land.current = "tg-shot";
      setShot(false);
    },
    ask,
    removeAll: () => {
      setAsks(false);
      apps.forEach((a) => {
        quiet(api?.remove(a.id));
      });
    }
  };
}
type Place = ReturnType<typeof usePlace>;

/** The place is about a computer, not about an app of it. */
const aboutComputer = ({ computer, allowed, apps }: Place): boolean =>
  !!computer && (!!computer.ask || allowed || computer.ended || !apps.length);

/**
 * The rows come one a frame: no frame has more than six tiles to make. A new choice has its first
 * row at once (its field is over it); as the list comes, the words and the choices are before it.
 * The rows below the frame (after the third) come while the remote rests, once their pictures are
 * drawn, unless the focus is about to reach them.
 */
function useRows(reading: boolean, pick: Choice, all: number, near: number): number {
  // (no choice yet: while the list is read `pick` is not the one that it opens on)
  const [drawn, setDrawn] = useState<{ pick: Choice | null; rows: number }>({
    pick: null,
    rows: 0
  });
  const rows = drawn.pick === pick || drawn.pick === null ? drawn.rows : 1;
  useEffect(() => {
    if (reading || rows >= all) return;
    const add = (): void => {
      setDrawn({ pick: pick, rows: rows + 1 });
    };
    return rows < near + 3 ? nextPart(add) : afterArt(add);
  }, [reading, pick, rows, all, rows < near + 3]);
  return near > 0 ? Math.max(rows, Math.min(near + 3, all)) : rows;
}

/** A question's two buttons: the one that changes nothing has the focus. */
function QuestionActs({ place }: { place: Place }): VNode {
  const two = (no: string, yes: string, onNo: () => void, onYes: () => void): VNode => (
    <Acts
      wide={false}
      acts={[
        { label: t(no), press: onNo },
        { label: t(yes), press: onYes }
      ]}
    />
  );
  return place.question
    ? two(
        "pc.notNow",
        "pc.allow",
        () => {
          place.respond(false);
        },
        () => {
          place.respond(true);
        }
      )
    : place.page && place.shown
      ? two("myApps.keep", "common.remove", place.keep, place.remove.bind(null, place.shown))
      : two("testing.keepThem", "testing.removeThem", place.keep, place.removeAll);
}

/** The app's page, its picture over it, or the question. */
function Over(props: {
  place: Place;
  view: StoreView;
  testing: TestingState | null;
  refused: Refusal | null;
  onAgain: () => void;
  host: string;
}): VNode | null {
  const { place, view, testing } = props;
  const app = place.shown;
  if (place.question || place.asks) return <QuestionActs place={place} />;
  if (!app || !place.page) return null;
  const page = {
    app: app,
    view: view,
    testing: testing,
    next: place.next,
    refused: props.refused,
    onNext: place.goNext,
    onRemove: place.ask,
    details: place.details,
    onDetails: place.turnDetails,
    onShot: place.showShot,
    onBack: place.close,
    onAgain: props.onAgain
  };
  if (!isBuild(app.id))
    return (
      <div>
        <div data-held={place.shot ? "1" : undefined}>
          <TrialPage {...page} />
        </div>
        {place.shot ? (
          <FullShot
            entry={app.entry}
            shas={view.state?.screenshots?.[app.id] ?? []}
            index={0}
            onClose={place.closeShot}
          />
        ) : null}
      </div>
    );
  const pc = computerOf(testing);
  return <BuildPage {...page} host={props.host} connected={pc.here ? pc.name : ""} />;
}

/** The check's line over the choices, and as the heading of an app's page. */
function CheckLine(props: {
  place: Place;
  view: StoreView;
  testing: TestingState | null;
  refused: Refusal | null;
}): VNode {
  const { place, view, testing } = props;
  const { shown } = place;
  const said = shown ? linesOf(shown, testing) : { head: null, parts: [] };
  const heading =
    place.page &&
    shown !== null &&
    !isBuild(shown.id) &&
    headed({ app: shown, view, refused: props.refused });
  return (
    <TestCheck
      // (over what the check found stands its own line, also for an app that is on the TV)
      head={heading && shown.row ? verdictOf(shown.row) : said.head}
      parts={said.parts}
      page={place.page ? (heading ? (place.details ? "more" : "up") : "gone") : undefined}
      out={place.follow.out}
    />
  );
}

/** The words, the check's line and the choices: what stands over the tiles. */
function Head(props: {
  place: Place;
  view: StoreView;
  testing: TestingState | null;
  lists: Lists;
  refused: Refusal | null;
  about: boolean;
  enters: boolean;
  /** It is back from its Search. */
  searched: boolean;
  most: number;
}): VNode {
  const { place, view, testing, about } = props;
  const { shown, asks, follow, question } = place;
  const words = about
    ? computerWords(question, place.allowed, place.computer?.ended === true)
    : asks
      ? place.page && shown
        ? removeWords(shown)
        : removeAllWords(place.apps)
      : shown
        ? appWords(shown, pinned(view, shown.id)?.summary ?? "", testing)
        : emptyWords(place.pick, props.lists, testing);
  // the first frame has the words alone, unless the focus is to land here
  const first = props.most < 1 && !props.enters;
  const covered = place.page || asks || question !== null;
  return (
    <div class="tg-top" data-held={covered ? "1" : undefined}>
      <TestWords {...words} up={place.page && !asks} out={follow.out || place.details} />
      {about || asks || first ? null : (
        <CheckLine place={place} view={view} testing={testing} refused={props.refused} />
      )}
      {about ? <PcTile code={question?.code} out={follow.out} /> : null}
      {first ? null : (
        <Choices
          list={place.choices.map((c) => ({
            id: c,
            n: c === "pc" ? props.lists.mine.length || null : appsOf(props.lists, c).length
          }))}
          chosen={place.pick}
          enters={props.enters}
          look={place.page ? "gone" : covered ? "dim" : undefined}
          onSelect={follow.enter}
          searched={props.searched}
          onSearch={
            searchable(props.lists).length > 0
              ? () => {
                  follow.stop();
                  memo.searched = true;
                  router.push("find");
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

/** The tiles, or how to begin on a computer. */
function Low(props: {
  place: Place;
  view: StoreView;
  most: number;
  about: boolean;
  host: string;
  list: TestingState["list"];
}): VNode {
  const { place, view } = props;
  const { apps, pick, question } = place;
  const covered = place.page || question !== null;
  const phone = view.state && phoneOf(view.state);
  const begins = props.about && !question && !place.allowed && !place.computer?.ended;
  return (
    <div
      class={"tg-low" + (covered ? " off" : "")}
      data-held={covered || place.asks ? "1" : undefined}
    >
      <Tiles
        apps={apps}
        near={place.follow.near}
        row={place.follow.row}
        most={props.most}
        held={place.page ? shiftNow(place.follow) : 0}
        first={place.shown?.id ?? ""}
        jobs={jobsOf(apps, view)}
        under={
          pick === "pc"
            ? (a) => buildText(a.app?.counter ?? 1, a.app?.installedAt ?? "")
            : undefined
        }
        all={
          pick === "here" && apps.length > 0
            ? {
                label: t("testing.removeAll", { n: String(apps.length) }),
                onSelect: place.ask
              }
            : undefined
        }
        after={
          pick === "all" && props.list.left > 0
            ? t("testing.left", { n: props.list.left })
            : undefined
        }
        onOpen={(a) => {
          place.open(a.id);
        }}
      />
      {begins && phone ? <Command host={props.host} code={phone.code} /> : null}
    </div>
  );
}

/** Asks for the list as the place opens, and lets go of what was opened as it is left. */
function useVisit(view: StoreView, down: boolean): void {
  useLayoutEffect(() => {
    setBarHidden(down);
  }, [down]);
  useEffect(() => {
    // (the service fetches the list at most every 5 minutes)
    quiet(view.api?.testingRefresh());
  }, [view.api === null]);
  useEffect(
    () => () => {
      setBarHidden(false);
      quiet(sharedStore().view().api?.testingClose());
    },
    []
  );
}

/** Opened by its tab in the bar: it starts at the top. Back and its Search come to where one was. */
function useFromBar(): boolean {
  const [fromBar] = useState(() => {
    const bar = focusAt() === "rail-testing";
    if (bar) memo.app = "";
    return bar;
  });
  return fromBar;
}

function Testing(props: { id?: string }): VNode | null {
  if (memo.of !== sharedStore()) {
    memo.of = sharedStore();
    memo.pick = null;
    memo.app = "";
  }
  const fromBar = useFromBar();
  const view = useStore();
  const { answer, lists } = useTesting(view);
  const place = usePlace(props.id, view, answer, lists);
  const { reading, pick, apps, shown, follow, question, asks } = place;
  const [refused, again] = usePinned(place.page ? (shown?.id ?? null) : null, shown, view);
  const most = useRows(reading, pick, Math.floor(apps.length / GRID.cols) + 1, follow.near);
  // (its tab in the bar keeps the focus that opened it, also when the list comes later)
  const [enters] = useState(() => !fromBar && props.id === undefined);
  const [searched] = useState(() => memo.searched && enters);
  useEffect(() => {
    if (searched) memo.searched = false;
  }, []);
  // the frame is about a computer, not an app
  const about = aboutComputer(place);
  const down = !place.page && follow.row > 0 && !asks;
  const shift = shiftNow(follow);
  useStill(place.page, shift);

  useComputer(!reading && pick === "pc", view);
  useTile({
    app: about || (asks && !place.page) || place.details ? null : shown,
    mark: (reading || shown === null) && !about,
    view: view,
    dark: place.page && cannot(shown, view, refused),
    away: down,
    out: follow.out
  });
  usePrefetch(apps);
  useVisit(view, down);
  if (!view.state) return null;
  if (reading || answer === null) return <Reading enters={enters} />;

  const host = hostOf(view.state);
  const covered = place.page || question !== null;
  return (
    <div>
      <div class={"tg" + (down ? " down" : "")} style={moved(shift, down)}>
        <Low place={place} view={view} most={most} about={about} host={host} list={answer.list} />
        <Veil
          look={covered || follow.veil !== null ? "on" : asks ? "dim" : ""}
          from={covered ? 0 : (follow.veil ?? 0)}
        />
        <Head
          place={place}
          view={view}
          testing={answer}
          lists={lists}
          refused={refused}
          about={about}
          enters={enters}
          searched={searched}
          most={most}
        />
      </div>
      <Over
        place={place}
        view={view}
        testing={answer}
        refused={refused}
        onAgain={again}
        host={host}
      />
    </div>
  );
}

registerScreen({
  name: "testing",
  parent: "home",
  rail: "testing",
  room: true,
  still: true,
  render: function (params) {
    return <Testing id={params.id} />;
  }
});
