---
name: change-a-store-screen
description: Use when a screen of the TizenShelf store changes in look, layout, text, focus or motion (packages/store/src/page), or when the screens check fails.
---

# Change a store screen

1. Read [docs/design.md](../../../docs/design.md). A new look needs a maintainer's yes before code: post
   a picture in the issue.
2. Find the files. A screen is in `packages/store/src/page/screens/`, its parts are beside that folder,
   its states are in `packages/store/test/fixtures/screens/<screen>.json`.
3. Make the pictures before the change, to compare:
   `npm run verify:screens -- <dir>/before --screens <screen> --locales en,ar --sizes 1920 --shots all`.
   It needs tv-harness next to the repository. Add `--scale 100` for a quick look.
4. Change it, with tokens from `tokens.ts`. New state: add it to the fixture, with the `keys` that bring
   the focus there. The header of `packages/store/scripts/verify-screens.mjs` tells every field.
5. New words: see the skill `translate-the-store`.
6. Make the pictures again and open them. Compare with before. Look at each focused item at 200 %: one
   ring or one plate, inside its box, with room on all sides.
7. Something moves or the page does more work: run
   `node packages/store/scripts/smooth.mjs <dir> --part warm,tabs --art showcase` before and after, with
   nothing else heavy on the computer. Report both tables.

A passed check says that nothing is cut or overlaps. It does not say that the screen is right. Do not
commit the pictures under `site/assets/screens/`: the release draws them.
