// SPDX-License-Identifier: GPL-3.0-only
// The English of the update screen and of the offer in an app. Neither carries it this way: both
// get their words, in every language, from the language files (runtime/scripts/words.mjs). This
// is where those files' English comes from (translate-missing.mjs).

import { addStrings } from "../page/i18n";

addStrings({
  "updater.title": "Updating {name}",
  // while the small app that installs the store's update is put on the TV
  "updater.ready": "Getting ready",
  "updater.opening": "Opening {name}",
  "updater.dark": "The screen goes dark for a moment while the TV changes over.",
  "updater.done": "{name} is up to date",
  "updater.failed": "The update did not finish",
  "updater.store": "Open TizenShelf",
  "offer.text": "{name} closes, updates and opens again.",
  "offer.now": "Update now",
  "offer.later": "Later"
});
