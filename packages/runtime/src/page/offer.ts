// SPDX-License-Identifier: GPL-3.0-only
// The update offer inside an app, loaded by the shim only once there is something to offer.

// "Update now" opens the store with this app's package id and leaves: the TV does not update an
// app that runs. The store believes nothing of it: it updates only what asks for itself, and only
// to what its own signed catalog offers.

import { showCard, type Keys } from "./card";
import { isRightToLeft, say, wordsFor } from "./words";

/** What the shim leaves for this script, as window.__tizenshelfOffer. */
export interface Offer {
  /** Where the card shows: this page's document, or the site's window's first one. */
  doc?: Document;
  base: string;
  icon: string;
  name: string;
  packageId: string;
  version: string;
  /** The store's language, or "auto" for the TV's. */
  language: string;
  keys: Keys;
  /** Called when the app goes on as it is. */
  later(): void;
}

/** Every language's words, as JSON (the build puts them in). */
declare const TIZENSHELF_WORDS: Record<string, string>;

const STORE_APP = "TizenShelf.App";

function openStore(offer: Offer): void {
  try {
    if (typeof tizen === "undefined") throw new Error("no tizen");
    const app = tizen.application.getCurrentApplication();
    tizen.application.launchAppControl(
      new tizen.ApplicationControl("http://tizen.org/appcontrol/operation/view", null, null, null, [
        new tizen.ApplicationControlData("update", [offer.packageId])
      ]),
      STORE_APP,
      function () {
        app.exit();
      },
      function () {
        offer.later();
      }
    );
  } catch {
    offer.later();
  }
}

const holder = window as unknown as { __tizenshelfOffer?: Offer };
const offer = holder.__tizenshelfOffer;
if (offer) {
  delete holder.__tizenshelfOffer;
  const tag = offer.language === "auto" || !offer.language ? navigator.language : offer.language;
  const words = wordsFor(TIZENSHELF_WORDS, tag);
  showCard({
    doc: offer.doc,
    base: offer.base,
    icon: offer.icon,
    title: say(words, "app.ready", offer.name + " " + offer.version.replace(/^v(?=\d)/, "")),
    text: say(words, "offer.text", offer.name),
    note: say(words, "offer.note"),
    now: say(words, "offer.now"),
    later: say(words, "offer.later"),
    rightToLeft: isRightToLeft(tag),
    keys: offer.keys,
    done: function (now) {
      if (now) openStore(offer);
      else offer.later();
    }
  });
}
