// SPDX-License-Identifier: GPL-3.0-only
// The one invitation to the phone page, after the first start: its code, large enough for the
// other end of the room. The remote's way on has the focus. When a phone comes in, it is shown in
// the code's place, and Home follows.

import { h, type VNode } from "preact";
import { useEffect } from "preact/hooks";
import { addCss } from "../css";
import { listed } from "../entry-info";
import { addStrings, t } from "../i18n";
import { At, Button, Spoken } from "../kit";
import { Mark } from "../mark";
import { PhoneIn, useJoined } from "../phone-in";
import { registerScreen, router } from "../router";
import { phoneText, Qr } from "../search-qr";
import { Address, addressOf, phoneOf } from "../search-view";
import { useStore } from "../state";
import { TOP, ev } from "../tokens";

addStrings({
  "invite.title": "Choose on your phone",
  "invite.lead": "Point its camera at the code. Your phone must be on the same Wi-Fi.",
  "invite.code": "Code",
  "invite.remote": "Use the remote"
});

const CODE = 624;
const X = 1920 - ev.safe.x - CODE;

function Invite(): VNode | null {
  const store = useStore();
  const phone = store.state ? phoneOf(store.state) : null;
  const joined = useJoined(phone);
  useEffect(() => {
    // shown: never again
    if (store.api) void store.api.setSettings({ phoneInvited: true });
  }, []);
  useEffect(() => {
    if (joined === "out") router.go("home");
  }, [joined]);
  if (!store.state) return null;
  return (
    <div>
      <At x={ev.safe.x} y={58}>
        <Mark size={52} />
      </At>
      <At x={ev.safe.x} y={270} w={1000} class="iv">
        <h1>{t("invite.title")}</h1>
        <p>{t("invite.lead")}</p>
        <Button
          id="invite-remote"
          initial
          label={t("invite.remote")}
          onSelect={() => {
            router.go("home");
          }}
        />
      </At>
      {phone && joined === "" ? (
        <At x={X - 200} y={TOP} w={CODE + 200} class="iv-c">
          <Qr text={phoneText(phone)} size={CODE} radius={40} />
          <p>
            <Address address={addressOf(phone.url)} />
            <em>{t("invite.code")}</em>
            <b dir="ltr">{phone.code}</b>
          </p>
        </At>
      ) : null}
      <PhoneIn
        x={X}
        y={TOP}
        size={CODE}
        joined={joined}
        device={phone?.device ?? ""}
        apps={listed(store.state)}
      />
      <Spoken text={t("invite.title")} />
    </div>
  );
}

registerScreen({
  name: "invite",
  parent: "home",
  bare: true,
  render: function () {
    return <Invite />;
  }
});

addCss(
  [
    ".iv h1{margin:0;font-size:96px;font-weight:700;letter-spacing:-.035em;line-height:1.06}",
    ".iv>p{max-width:860px;margin:28px 0 40px;line-height:1.4;color:" + ev.text2 + "}",
    ".iv .os-btn{display:inline-flex;min-width:340px}",
    // (in the middle under the code; a longer line grows away from the frame's edge)
    ".iv-c svg{margin-left:auto}",
    ".iv-c p{display:table;min-width:" +
      String(CODE) +
      "px;margin-top:28px;margin-bottom:0;margin-left:auto;line-height:1.2;text-align:center;white-space:nowrap;color:" +
      ev.muted +
      "}",
    ".iv-c em{margin-left:28px;margin-right:12px;font-style:normal}",
    ".iv-c b{letter-spacing:.06em;color:" + ev.text + "}"
  ].join("\n") + "\n"
);
