// SPDX-License-Identifier: GPL-3.0-only
// Settings: language. Automatic first, then every shipped language by its own name.

import { h, type VNode } from "preact";
import type { Api, StoreState } from "../../api";
import { Focusable } from "../../focusable";
import { PaneHead } from "../../components/settings-parts";
import { addStrings, applyLanguage, language, pickLanguage, t } from "../../i18n";
import { LANGUAGES } from "../../lang";
import { Icon } from "../../icons";
import { Label } from "../../kit";

addStrings({
  "settings.language": "Language",
  "settings.language.auto": "Automatic (TV language)",
  "settings.language.tv": "TV language",
  "settings.language.lead": "The store changes at once. Apps keep their own language."
});

/** The language's own name for the list row's value; "auto" is the TV's language (one short line). */
export function languageName(code: string): string {
  if (!code || code === "auto") return t("settings.language.tv");
  // pickLanguage only gives codes of LANGUAGES
  const picked = pickLanguage(code);
  let name = picked;
  for (const l of LANGUAGES) if (l.code === picked) name = l.name;
  return name;
}

/** The shipped languages by their own names, in the order of those names. */
function byName(): { code: string; name: string }[] {
  return LANGUAGES.slice().sort((a, b) => a.name.localeCompare(b.name));
}

export function LanguagePane(props: { state: StoreState; api: Api | null }): VNode {
  const saved = props.state.settings.language;
  const current = !saved || saved === "auto" ? "auto" : pickLanguage(saved);
  // the tick is on the language the page speaks, also when the TV chose it
  const now = language();
  const row = (l: { code: string; name: string }): VNode => (
    <Focusable
      key={l.code}
      id={"set-lang-" + l.code}
      group="set-pane"
      remembered={l.code === current}
      class={"os-row os-lang" + (l.code === "auto" ? " auto" : "")}
      onSelect={() => {
        applyLanguage(l.code);
        if (props.api) void props.api.setSettings({ language: l.code });
      }}
    >
      <Label text={l.name} />
      {l.code === now ? <Icon name="check" size={26} /> : null}
    </Focusable>
  );
  return (
    <div>
      <PaneHead title={languageName(now)} lead={t("settings.language.lead")} />
      <div class="os-langs">
        {row({ code: "auto", name: t("settings.language.auto") })}
        {byName().map(row)}
      </div>
    </div>
  );
}
