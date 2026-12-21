// SPDX-License-Identifier: GPL-3.0-only
// The phone page's entry: pairs with the TV (code from the QR's #fragment or typed), then shows the
// catalog and the queue, or the one app an app page's QR named. State is the phone server's
// trimmed /state plus its queue events.

import { h, render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { iconAddresses } from "../page/entry-info";
import { isRtl, setLanguage } from "../page/i18n";
import { setIconSources } from "../page/kit";
import { install, loadState, pair, readAddress, type PairResult, type PhoneState } from "./net";
import { Loading } from "../page/loading";
import {
  DetailView,
  Dock,
  failedText,
  Header,
  installFailed,
  ListBones,
  ListView,
  PairView
} from "./views";

export function App(): ReturnType<typeof h> {
  const [state, setState] = useState<PhoneState | "unpaired" | "loading" | "unreachable">(
    "loading"
  );
  const [pairError, setPairError] = useState<Exclude<PairResult, "ok"> | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const fromAddress = readAddress(location.hash);
  const [open, setOpen] = useState<string | null>(fromAddress.app);
  const [notice, setNotice] = useState("");
  const [asked, setAsked] = useState("");

  const refresh = async (): Promise<void> => {
    const next = await loadState();
    // Relative to the page, under the phone server's random path.
    if (next && next !== "unpaired") setIconSources(iconAddresses("icon/", next.icons));
    setState(next === null ? "unreachable" : next);
  };
  const doPair = async (code: string): Promise<void> => {
    setBusy(true);
    const result = await pair(code);
    setBusy(false);
    setPairError(result === "ok" ? null : result);
    // after a refused code too: a code from the QR that fails leaves the page on its bones otherwise
    await refresh();
  };

  useEffect(() => {
    // The QR carries the code after the #; use it once and drop it from the address bar.
    const fromQr = fromAddress.code;
    if (fromQr.length === 4) {
      history.replaceState(null, "", location.pathname);
      void doPair(fromQr).then(() => undefined);
    } else {
      void refresh();
    }
  }, []);

  const paired = typeof state === "object";
  useEffect(() => {
    if (!paired) return;
    const stream = new EventSource("events");
    stream.addEventListener("queue", () => {
      void refresh();
    });
    return () => {
      stream.close();
    };
  }, [paired]);

  // What the TV answered: pairing, or the list and an app's page.
  const page = (current: Exclude<typeof state, "loading">): ReturnType<typeof h> => {
    if (typeof current !== "object") {
      return (
        <PairView
          error={current === "unreachable" ? "error" : pairError}
          busy={busy}
          onPair={(code) => void doPair(code)}
        />
      );
    }
    const onInstall = (id: string): void => {
      setAsked("");
      void install(id).then(async (code) => {
        setNotice(code === "" ? "" : failedText(code));
        // (the state read first: it has no failure of an earlier try any more)
        await refresh();
        if (code === "") setAsked(id);
      });
    };
    const said = notice || installFailed(current, asked);
    const entry = open ? current.catalog?.entries.find((item) => item.id === open) : undefined;
    return (
      <div>
        <Header />
        {said ? <div class="msg">{said}</div> : null}
        {entry ? (
          <DetailView
            entry={entry}
            state={current}
            onBack={() => {
              setOpen(null);
            }}
            onInstall={onInstall}
          />
        ) : (
          <ListView
            state={current}
            query={query}
            onQuery={setQuery}
            onOpen={setOpen}
            onInstall={onInstall}
          />
        )}
        <Dock state={current} />
      </div>
    );
  };
  // Bones until the first answer comes (none at all when it comes at once), then the page.
  return (
    <Loading busy={state === "loading"} skeleton={<ListBones />}>
      {state === "loading" ? null : page(state)}
    </Loading>
  );
}

const root = document.getElementById("root");
if (root) {
  setLanguage(navigator.language);
  document.documentElement.lang = navigator.language;
  document.documentElement.dir = isRtl() ? "rtl" : "ltr";
  render(
    <div>
      <App />
    </div>,
    root
  );
}
