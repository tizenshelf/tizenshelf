# Translating TizenShelf

The store speaks the languages of TizenBrew's own interface. Every language is one JSON file in
`packages/store/src/page/lang/`, named as in TizenBrew's `src/lang`:

| File          | Language               | Code      |
| ------------- | ---------------------- | --------- |
| `en.json`     | English (the source)   | `en`      |
| `it.json`     | Italian                | `it`      |
| `ar-sa.json`  | Arabic (right to left) | `ar`      |
| `bs_BA.json`  | Bosnian                | `bs`      |
| `cat.json`    | Catalan                | `ca`      |
| `cs.json`     | Czech                  | `cs`      |
| `da.json`     | Danish                 | `da`      |
| `de.json`     | German                 | `de`      |
| `el.json`     | Greek                  | `el`      |
| `es.json`     | Spanish                | `es`      |
| `fi.json`     | Finnish                | `fi`      |
| `fr.json`     | French                 | `fr`      |
| `hr_HR.json`  | Croatian               | `hr`      |
| `hu.json`     | Hungarian              | `hu`      |
| `ja.json`     | Japanese               | `ja`      |
| `lt.json`     | Lithuanian             | `lt`      |
| `nl.json`     | Dutch                  | `nl`      |
| `pl.json`     | Polish                 | `pl`      |
| `pt-br.json`  | Portuguese (Brazil)    | `pt-BR`   |
| `pt-pt.json`  | Portuguese (Portugal)  | `pt-PT`   |
| `ru.json`     | Russian                | `ru`      |
| `sr_SP.json`  | Serbian, Cyrillic      | `sr`      |
| `sr_SR.json`  | Serbian, Latin         | `sr-Latn` |
| `th.json`     | Thai                   | `th`      |
| `tlh_KL.json` | Klingon (partial)      | `tlh`     |
| `tr.json`     | Turkish                | `tr`      |
| `vi.json`     | Vietnamese             | `vi`      |
| `zh.json`     | Chinese, Traditional   | `zh`      |

## How a file works

A file maps a key to the text shown on the TV:

```json
{
  "common.install": "Installa",
  "rail.myApps": "Le mie app"
}
```

- Keep the keys; translate the values. `en.json` is the reference: it lists every key with its English
  text. Do not edit `en.json` by hand, it is generated from the screens.
- Keep placeholders exactly as written: `{name}` is replaced by a value, and the name inside the braces
  is never translated. A test fails when a placeholder is missing, added or renamed.
- Counts use ICU plurals: `{count, plural, one {# app} other {# apps}}`. `#` is the number. Write the
  branches your language needs (`one`, `two`, `few`, `many`, `zero`, `other`; `=0` matches exactly 0)
  and always an `other` branch. English needs only `one` and `other`; Russian, Polish, Czech,
  Lithuanian, Arabic and others need more.
- Short is better. The text sits in fixed columns on a TV. The screen check tests the layout against the
  longest language. Prefer the common word on a remote-control app (Back, Settings) over a literal one.
- A key a file lacks shows the English text, so a gap never breaks the page.

## Adding or fixing strings

1. Edit the value in the language file.
2. Run `npm run build`, then `node packages/store/scripts/translate-missing.mjs`. It lists the keys each
   file still lacks (and exits 1 while any language is incomplete).
3. `npm test` runs the key-parity test: every file has every key of `en.json`, no unknown keys, same
   placeholders.

When a screen gains new English strings, run
`node packages/store/scripts/translate-missing.mjs --write-en` to refresh `en.json`, then
`translate-missing.mjs --json` to get what each language needs. Put the translations in a file of the
same shape (`{ "it.json": { "key": "text" } }`) and merge it with `translate-missing.mjs --apply <file>`.

## Choosing the language

The store follows the TV's language (read from the TV's system settings). Settings, Language overrides it.
The choice is saved as a code from the table, or `auto` for the TV's language.

## Right to left

Arabic mirrors the page: the rail moves to the right and rows run right to left. Numbers, versions and
times stay left to right inside their cells. Nothing to do in the translation, except to avoid
hard-coded arrows or punctuation that assume a direction.

## The installers

The installer on a computer and the Android installer use the same table of English text,
`packages/core/src/installer-strings.ts`. Each language of the table above has a file of the same name in
`packages/core/src/installer-lang/`. The installers follow the language of the computer or the phone.

- Keep the keys of the English table; a key a file lacks shows the English text.
- Keep `{1}` and `{2}` (values), `<b>...</b>` (bold) and keys of the remote such as `[123]`.
- Where the English text names the device (`{here}`, `{network}`), the value has one text for each
  device: `{ "computer": "...", "phone": "..." }`. Write the device out, in the grammatical case the
  sentence needs.
- `node --test packages/core/test/installer-lang.test.mjs` (after `npm run build`) checks every file.

## Native review

Every file except English, in the store and in the installers, is a first pass and still needs a
native speaker's review before it counts as done. Where a review matters most:

- Arabic (`ar-sa`): right-to-left wording, plural forms, and the mixed text with the name TizenShelf.
- Russian, Polish, Czech, Croatian, Bosnian, both Serbian files, Lithuanian: plural forms and grammatical
  gender of the trust labels (Verified, Reviewed).
- Japanese, Chinese (Traditional), Thai, Vietnamese: wording that fits a TV remote. For Chinese: is a
  Simplified file wanted too? TV locales `zh_CN` show the Traditional text today.
- Italian, German, French, Spanish, Catalan, Portuguese (both), Dutch, Danish, Finnish, Hungarian, Greek,
  Turkish: the same term (app, store, update) on every screen.
- Klingon (`tlh_KL`): only a handful of words are translated; the rest shows English. Corrections and
  additions are welcome from anyone who reads Klingon.

To review, open a pull request that changes only the values of one file. Add a line that names your
native language.
