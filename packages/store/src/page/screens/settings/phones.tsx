// SPDX-License-Identifier: GPL-3.0-only
// Settings: the phones that were let in, and the way to forget them all.

import { h, type VNode } from "preact";
import { useState } from "preact/hooks";
import type { Api, StoreState } from "../../api";
import { PaneHead } from "../../components/settings-parts";
import { focus } from "../../focus";
import { addStrings, t } from "../../i18n";
import { Button } from "../../kit";
import { phoneNames } from "../../phone-in";

addStrings({
  "settings.phones": "Phones",
  "settings.phones.none": "None",
  "settings.phones.lead": "A phone stays connected for 30 days after its last use.",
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
      {known.length === 0 ? null : (
        <div class="os-sacts">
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
        </div>
      )}
    </div>
  );
}
