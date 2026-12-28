// SPDX-License-Identifier: GPL-3.0-only
// The number of a handoff (src/service/handoff.ts), over everything else: an installer gives this TV
// a certificate that it kept, and the person compares the number here with the one there. The answer
// is given there, so no key does anything here until the number goes.

import { h, type VNode } from "preact";
import { useEffect } from "preact/hooks";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { At, Spoken } from "./kit";
import { Mark } from "./mark";
import { TOP, ev } from "./tokens";

addStrings({
  "compare.title": "Compare the two numbers",
  "compare.body": "Does the installer show the same number? Answer there."
});

const SIZE = 624;

function hold(event: KeyboardEvent): void {
  event.stopPropagation();
  event.preventDefault();
}

/** `drawn` hears of a number that is on the screen: the installer asks the person only then. */
export function Compare(props: {
  number?: string | null;
  drawn: (number: string) => void;
}): VNode | null {
  const { number } = props;
  useEffect(() => {
    if (!number) return;
    const tell = (): void => {
      if (!document.hidden) props.drawn(number);
    };
    tell();
    document.addEventListener("visibilitychange", tell);
    window.addEventListener("keydown", hold, true);
    return () => {
      document.removeEventListener("visibilitychange", tell);
      window.removeEventListener("keydown", hold, true);
    };
  }, [number]);
  if (!number) return null;
  return (
    <div class="cmp ev" data-layer="1">
      <At x={ev.safe.x} y={58}>
        <Mark size={52} />
      </At>
      <At x={ev.safe.x} y={270} w={1000} class="iv">
        <h1>{t("compare.title")}</h1>
        <p>{t("compare.body")}</p>
      </At>
      <At x={1920 - ev.safe.x - SIZE} y={TOP} w={SIZE} h={SIZE} class="tg-pc">
        <b dir="ltr">{number}</b>
      </At>
      {/* (a digit at a time: nobody compares "four hundred thousand") */}
      <Spoken text={[t("compare.title"), number.split("").join(" ")].join(". ")} />
    </div>
  );
}

addCss(
  ".cmp{position:absolute;left:0;top:0;width:1920px;height:1080px;z-index:9;background:" +
    ev.ground +
    "}"
);
