// SPDX-License-Identifier: GPL-3.0-only
// Settings: the code that lets a phone in, the phones that are in, and the way to forget them all.

import { h, type VNode } from "preact";
import { useState } from "preact/hooks";
import type { Api, StoreState } from "../../api";
import { PaneHead } from "../../components/settings-parts";
import { addCss } from "../../css";
import { focus } from "../../focus";
import { addStrings, t } from "../../i18n";
import { Button } from "../../kit";
import { PhoneIn, phoneNames, useJoined } from "../../phone-in";
import { phoneText, Qr } from "../../search-qr";
import { listed } from "../../entry-info";
import { ev } from "../../tokens";
import { Moves } from "../../row-moves";
import { Address, addressOf, phoneOf } from "../../search-view";

addStrings({
  "settings.phones": "Phones",
  "settings.phones.none": "None",
  "settings.phones.lead":
    "Find and install apps from your phone. A phone stays connected for 30 days after its last use.",
  "settings.phones.forget": "Forget phones",
  "settings.phones.ask": "Forget all phones?",
  "settings.phones.askLead": "To come back, a phone must scan the new code.",
  "settings.phones.yes": "Forget"
});

/** Which phones were let in; "" while the phone page is off. */
export function phonesAnswer(state: StoreState): string {
  const known = state.phone?.known;
  return known ? phoneNames(known) || t("settings.phones.none") : "";
}

/** The code to scan, with what to type beside it; the phone that came in stands in its place. */
function Pair(props: { state: StoreState }): VNode | null {
  const phone = phoneOf(props.state);
  const joined = useJoined(phone);
  if (!phone) return null;
  return (
    <div class="ph-c">
      <div>
        {joined === "" ? <Qr text={phoneText(phone)} size={ev.tile} /> : null}
        <PhoneIn
          x={0}
          y={0}
          size={ev.tile}
          joined={joined}
          device={phone.device ?? ""}
          apps={listed(props.state)}
        />
      </div>
      <p>
        <b>{t("link.scan")}</b>
        <Address address={addressOf(phone.url)} />
        <span>
          {t("invite.code")} <b dir="ltr">{phone.code}</b>
        </span>
      </p>
    </div>
  );
}

export function PhonesPane(props: { state: StoreState; api: Api | null }): VNode {
  const [asks, setAsks] = useState(false);
  const known = props.state.phone?.known ?? [];
  const ask = asks && known.length > 0;
  return (
    <div>
      <PaneHead
        title={ask ? t("settings.phones.ask") : phoneNames(known) || t("settings.phones")}
        lead={t(ask ? "settings.phones.askLead" : "settings.phones.lead")}
      />
      {ask ? null : <Pair state={props.state} />}
      {known.length === 0 ? null : (
        <Moves class="os-sacts" drawn={String(ask)}>
          <Button
            id="phones-first"
            group="set-pane"
            remembered
            kind="secondary"
            label={t(ask ? "community.cancel" : "settings.phones.forget")}
            onSelect={() => {
              setAsks(!ask);
            }}
          />
          {ask ? (
            <Button
              id="phones-yes"
              group="set-pane"
              label={t("settings.phones.yes")}
              onSelect={() => {
                // (its button goes with the last phone)
                focus.set("set-li-phones");
                setAsks(false);
                if (props.api) void props.api.forgetPhones();
              }}
            />
          ) : null}
        </Moves>
      )}
    </div>
  );
}

addCss(
  [
    ".ph-c{display:flex;align-items:center;margin-top:36px}",
    ".ph-c>div{position:relative;flex:none;width:" +
      String(ev.tile) +
      "px;height:" +
      String(ev.tile) +
      "px}",
    ".ph-c p{min-width:0;margin:0 48px;line-height:1.5;color:" + ev.muted + "}",
    ".ph-c p>*{display:block}",
    ".ph-c b{font-weight:700;color:" + ev.text + "}",
    ".ph-c p>b{margin-bottom:12px;line-height:1.2}",
    ".ph-c span b{letter-spacing:.06em}"
  ].join("\n") + "\n"
);
