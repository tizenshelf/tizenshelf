// SPDX-License-Identifier: GPL-3.0-only
// What a person wants to know before Install, in up to three short sentences under the summary:
// what the app may do that matters, who checked it and when, and who signs it. Built only from
// facts the catalog entry has; a fact it does not have gives no sentence. The detail stays on the
// second screen ("What it can reach", "How it was checked").

import { h, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { dayText, isPreview } from "./entry-info";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { accessFor } from "./privileges";
import { ev } from "./tokens";

addStrings({
  "trust.debugger": "Its debugger is open to your home network while it runs.",
  "trust.launch": "It can open other apps.",
  "trust.files": "It can save files on the TV.",
  "trust.anySite": "It can reach any site.",
  "trust.person": "A person checked this version on {date}.",
  "trust.nobody": "Not checked by a person.",
  "trust.signed": "Your TV signs it when it installs.",
  "trust.preview": "Not in the catalog: nobody checked this entry.",
  "trust.pull": "Not in the catalog: pull request #{n}, not approved yet."
});

/** The strong access a person is told first, strongest first: a privilege name and its sentence. */
const STRONG: [string, string][] = [
  ["application.launch", "trust.launch"],
  ["filesystem.write", "trust.files"]
];

/**
 * The access sentence: the debugger or a warned access (money, your own files) as a warning, else the
 * strongest access the entry asks for.
 */
function accessSentence(e: CatalogEntry): { text: string; warn: boolean } | null {
  if (e.debugStart) return { text: t("trust.debugger"), warn: true };
  if (e.effects?.includes("listens")) return { text: t("app.fx.listensDetail"), warn: true };
  const warned = e.privileges.map(accessFor).find((access) => access.warn);
  if (warned) return { text: warned.detail, warn: true };
  if (e.effects?.includes("comes-forward")) {
    return { text: t("app.fx.comes-forwardDetail"), warn: false };
  }
  const names = e.privileges.map((p) => p.replace(/^.*\/privilege\//, ""));
  const strong = STRONG.find(([name]) => names.includes(name));
  if (strong) return { text: t(strong[1]), warn: false };
  return e.hosts.includes("*") ? { text: t("trust.anySite"), warn: false } : null;
}

/** The sentences in order; `warn` marks the one shown as a warning. */
export function trustSentences(e: CatalogEntry): { text: string; warn: boolean }[] {
  const access = accessSentence(e);
  const signed = { text: t("trust.signed"), warn: false };
  // a preview's warning is that it is not in the catalog; what it may do follows in plain words
  if (isPreview(e)) {
    const not = e.pull ? t("trust.pull", { n: e.pull }) : t("trust.preview");
    return [{ text: not, warn: true }].concat(access ? [{ ...access, warn: false }] : [], signed);
  }
  const checked =
    e.badge !== "community" && e.rollout.approvedBy === "human"
      ? t("trust.person", { date: dayText(e.rollout.mergedAt) })
      : t("trust.nobody");
  const out = access ? [access] : [];
  return out.concat({ text: checked, warn: false }, signed);
}

addCss(
  ".ap-trust{max-width:1100px;margin:16px 0 0;line-height:1.4;color:" +
    ev.mutedLit +
    "}" +
    // the warning on a line of its own, the glyph beside its first word
    ".ap-trust .w{display:flex;align-items:center;color:" +
    ev.attention +
    "}" +
    ".ap-trust .w svg{flex:none;margin-right:12px}"
);

export function Trust(props: { entry: CatalogEntry }): VNode {
  const sentences = trustSentences(props.entry);
  const warning = sentences.find((s) => s.warn);
  // one text for the plain sentences: wrapped inline boxes would overlap line by line
  const plain = sentences
    .filter((s) => !s.warn)
    .map((s) => s.text)
    .join(" ");
  return (
    <div class="ap-trust">
      {warning ? (
        <span class="w">
          <Icon name="warn" size={30} />
          {warning.text}
        </span>
      ) : null}
      {plain}
    </div>
  );
}
