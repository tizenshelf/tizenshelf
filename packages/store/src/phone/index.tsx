// SPDX-License-Identifier: GPL-3.0-only
// The phone page: lets the phone in with the code of the QR (or a typed one), then follows what the
// TV does. This file holds what is true now; stage.tsx shows it. Each place (an app, its question,
// the TV's page) is a step of the browser's Back.

import { h, render, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { isRtl, language, setLanguage } from "../page/i18n";
import {
  ask,
  listen,
  loadState,
  pair,
  readAddress,
  type PhoneJob,
  type PhoneState,
  type Refusal
} from "./net";
import { type Place, Stage } from "./stage";
import {
  CodePage,
  EndedPage,
  type Front,
  LockedPage,
  type Refused,
  WrongAddressPage
} from "./views";

/** Why the page shows no apps. "left": the phone disconnected itself. */
type Shut = Exclude<Refusal, { is: "lost" }> | { is: "left" };

/** The TV is tried again this long after it did not answer. */
const RETRY_MS = 1000;

/** The page's words while it shows no apps. */
const Door = (props: { name: string; text: VNode }): VNode => (
  <div class="f">
    <div class="v co" key={props.name}>
      {props.text}
    </div>
  </div>
);

function App(): VNode {
  const address = useRef(readAddress(location.hash));
  const [state, setState] = useState<PhoneState | null>(null);
  const [front, setFront] = useState<Front | null>(
    address.current.code.length === 4 ? "wait" : null
  );
  const [door, setDoor] = useState<Shut | null>(null);
  const [wrong, setWrong] = useState("");
  const [busy, setBusy] = useState(false);
  const [place, setPlace] = useState<Place>({});
  const [asked, setAsked] = useState<string[]>([]);
  const [refused, setRefused] = useState<Refused | null>(null);
  const [listening, setListening] = useState(false);
  const first = useRef(false);
  const now = useRef({ state, front, asks: 0 });
  now.current = { ...now.current, state, front };

  /** What the TV answered. A phone that is let in, or in again, hears "Connected" first. */
  const take = (answer: PhoneState | Refusal, joined: boolean): void => {
    if (!("is" in answer)) {
      const { front: before, state: had } = now.current;
      setState(answer);
      setDoor(null);
      setListening(true);
      if (!had) {
        const app = address.current.app ?? (history.state as Place | null)?.app;
        history.replaceState({}, "");
        if (app && answer.catalog?.entries.some((entry) => entry.id === app)) to({ app });
      }
      if (joined || before === "lost" || before === "closed") setFront("joined");
      else if (before === "wait") setFront(null);
      return;
    }
    setListening(false);
    if (answer.is !== "lost") {
      setState(null);
      setPlace({});
      setDoor(answer);
      return;
    }
    setDoor(null);
    if (now.current.front !== "closed") setFront("lost");
  };
  /** Reads the state; an answer that a later question overtook is dropped. */
  const refresh = async (joined = false, patience?: number): Promise<void> => {
    const mine = (now.current.asks += 1);
    const answer = await loadState(patience);
    if (mine === now.current.asks) take(answer, joined);
  };
  const enter = async (code: string): Promise<void> => {
    setBusy(true);
    const answer = await pair(code);
    if (answer === "ok") {
      first.current = true;
      setFront("wait");
      await refresh(true);
    } else if (answer === "bad") {
      setWrong(code);
      setDoor({ is: "code" });
    } else take(answer, false);
    setBusy(false);
  };
  const to = (next: Place): void => {
    history.pushState(next, "");
    setPlace(next);
  };
  const leaving = useRef(false);
  const back = (): void => {
    // (a second touch before the browser went back would leave the page)
    if (leaving.current || Object.keys((history.state as Place | null) ?? {}).length === 0) return;
    leaving.current = true;
    history.back();
  };

  useEffect(() => {
    const stepped = (event: PopStateEvent): void => {
      leaving.current = false;
      setPlace((event.state as Place | null) ?? {});
    };
    addEventListener("popstate", stepped);
    // the QR's code is used once, and is gone from the address
    if (location.hash) history.replaceState(history.state, "", location.pathname);
    if (address.current.code.length === 4) void enter(address.current.code);
    else void refresh();
    // (a phone that the TV knows sees the apps at once, or after a moment that the TV waits)
    const slow = setTimeout(() => {
      if (!now.current.state) setFront((is) => is ?? "wait");
    }, 300);
    return () => {
      clearTimeout(slow);
      removeEventListener("popstate", stepped);
    };
  }, []);

  useEffect(() => {
    if (!listening) return;
    return listen({
      job: (job: PhoneJob) => {
        setState((had) => {
          const at = had?.queue.find((one) => one.entryId === job.entryId);
          if (!had || !at) return had;
          const next: PhoneJob = { ...at, state: "running", step: job.step, percent: job.percent };
          return { ...had, queue: had.queue.map((one) => (one === at ? next : one)) };
        });
        // a step of a job that runs is all there is to know; else something began or ended
        const runs = now.current.state?.queue.some((one) => one.entryId === job.entryId);
        if (!runs || ["queued", "done", "failed", "cancelled"].includes(String(job.step)))
          void refresh();
      },
      state: () => void refresh(),
      tv: (tv) => {
        setState((had) => had && { ...had, tv });
      },
      end: (how) => {
        setListening(false);
        if (how === "forgotten") setDoor({ is: "ended" });
        else setFront(how === "closed" ? "closed" : "lost");
      }
    });
  }, [listening]);

  // the TV is away: asked again and again. It is back: "Connected", and then the page as it was.
  useEffect(() => {
    if (front === "joined") {
      const timer = setTimeout(
        () => {
          setFront(null);
        },
        first.current ? 1550 : 1300
      );
      return () => {
        clearTimeout(timer);
      };
    }
    if (front !== "lost" && front !== "closed") return;
    let here = true;
    const again = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      while (here) {
        if (!document.hidden) await refresh(false, RETRY_MS);
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
    };
    void again();
    return () => {
      here = false;
    };
  }, [front]);

  const install = async (id: string, agreed: boolean): Promise<void> => {
    setAsked((had) => had.concat(id));
    setRefused(null);
    const code = await ask("install", { entryId: id, agreed });
    if (code && code !== "NETWORK" && code !== "JOB_RUNNING" && code !== "NOT_PAIRED")
      setRefused({ id, code });
    await refresh();
    setAsked((had) => had.filter((one) => one !== id));
  };

  if (door) {
    const text =
      door.is === "code" ? (
        <CodePage wrong={wrong} busy={busy} onCode={(code) => void enter(code)} />
      ) : door.is === "locked" ? (
        <LockedPage
          // (locked again as the wait ended: a new wait)
          key={door}
          seconds={door.seconds}
          onOver={() => {
            setWrong("");
            void refresh();
          }}
        />
      ) : (
        <EndedPage here={door.is === "left"} />
      );
    return <Door name={door.is} text={text} />;
  }
  if (!state && !front) return <div class="f" />;
  return (
    <Stage
      state={state}
      front={front ?? (place.tv ? "tv" : null)}
      place={place}
      first={first}
      asked={asked}
      refused={refused}
      onOpen={to}
      onBack={back}
      onInstall={(id, agreed) => void install(id, agreed)}
      onStop={(id) => void ask("stop", { entryId: id }).then(() => refresh())}
      onLeave={() => {
        setListening(false);
        void ask("leave").then(() => {
          setState(null);
          setDoor({ is: "left" });
        });
      }}
    />
  );
}

const root = document.getElementById("root");
if (root) {
  setLanguage(navigator.language);
  document.documentElement.lang = language();
  document.documentElement.dir = isRtl() ? "rtl" : "ltr";
  // (the phone server sends an address typed wrong to /0/)
  const wrong = location.pathname === "/0/";
  render(wrong ? <Door name="address" text={<WrongAddressPage />} /> : <App />, root);
}
