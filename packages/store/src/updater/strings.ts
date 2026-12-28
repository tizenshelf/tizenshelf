// SPDX-License-Identifier: GPL-3.0-only
// The English of the update screen, of the offer in an app and of an app's start screen. None
// carries it this way: each gets its words, in every language, from the language files
// (runtime/scripts/words.mjs). This is where those files' English comes from
// (translate-missing.mjs).

import { addStrings } from "../page/i18n";

addStrings({
  "updater.title": "Updating {name}",
  // the store's card for one update ({name} is the app's name and the new version)
  "app.ready": "{name} is ready",
  // while the small app that installs the store's update is put on the TV
  "updater.ready": "Getting ready",
  "updater.opening": "Opening {name}",
  "updater.dark": "The screen goes dark for a moment while the TV changes over.",
  "updater.done": "{name} is up to date",
  "updater.failed": "The update did not finish",
  "updater.store": "Open TizenShelf",
  "updater.removing": "Removing {name}",
  "updater.removed": "{name} is removed",
  "updater.notRemoved": "{name} was not removed",
  // the store's update was installed but did not start, so the store put back the version before it
  "fail.UPDATE_ROLLED_BACK": "The new version did not start. The previous version is back.",
  "offer.title": "TizenShelf has an update for {name}",
  "offer.text": "{name} closes, updates and opens again.",
  // the offer when a key was pressed before it came: it has no buttons, and nothing happens by itself
  "offer.note": "You can update it in TizenShelf, in My apps.",
  "offer.now": "Update now",
  "offer.later": "Later",
  // the store's own card: two or more updates ({name} is how many), and their button
  "ask.several": "{name} updates are ready",
  "ask.all": "Update all",
  // under one update's name; My apps is the tab's name (rail.myApps)
  "ask.later": "You can also update it later in My apps.",
  "ask.urgent": "Important update for {name}",
  // an app's own start screen ({name} is the app's name)
  "start.app.failed": "{name} could not start",
  "start.app.retry": "Press OK to try again.",
  // the start screen of an app that is only a background service
  "start.app.running": "{name} is running. You can leave this screen."
});
