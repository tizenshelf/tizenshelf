---
name: translate-the-store
description: Use when text in the TizenShelf store or installer is added, corrected or translated, or when the key-parity or installer-lang test fails.
---

# Translate the store

[docs/TRANSLATING.md](../../../docs/TRANSLATING.md) has the files and the rules for placeholders,
plurals and right-to-left text. The steps:

1. New English text goes into the screen's code, not into `en.json`. Then run `npm run build` and
   `node packages/store/scripts/translate-missing.mjs --write-en`.
2. `node packages/store/scripts/translate-missing.mjs --json` lists what each language lacks. Put the
   translations in one file of that shape and merge it with `--apply <file>`.
3. Read the sentences near the new one in the same file. Use the same word for the same thing.
4. The installer's text is in `packages/core/src/installer-strings.ts` and `installer-lang/`.
5. Run `npm test`. Then look at the screen in the longest languages and in Arabic:
   `npm run verify:screens -- <dir> --screens <screen> --locales de,ru,ar --sizes 1920 --shots all`.

Say in the pull request which languages a person who speaks them has read, and which nobody has.
