// SPDX-License-Identifier: GPL-3.0-only
// Runs before the first paint. It names the visitor's system for the page's styles, and lets the
// card of an app travel between the list and the app's own page. A browser without view
// transitions between pages opens the page at once; with less motion the card stays where it is.
(() => {
  const agent = navigator.userAgent;
  // an iPad says that it is a Mac, but a Mac has no touch screen
  const touchMac = /Mac/.test(agent) && navigator.maxTouchPoints > 1;
  // in this order: Android and a TV say "Linux" too, and an iPhone says "Mac"
  const os =
    touchMac || /iPhone|iPad/.test(agent)
      ? "iphone"
      : ["Android", "Tizen", "Windows", "Mac", "Linux"].find((name) => agent.includes(name));
  if (os && os !== "Tizen") document.documentElement.dataset.os = os.toLowerCase();

  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  /** The app of an address: its own page, or its place in the list. */
  const appOf = (url) => /\/apps\/([a-z0-9-]+)\.html$/.exec(new URL(url).pathname)?.[1];
  const cardOf = (url) => {
    const app = url && appOf(url);
    return app && document.querySelector(`[data-app="${app}"] .art`);
  };
  const name = (card, transition) => {
    if (!card) return;
    card.style.viewTransitionName = "card";
    transition.finished.finally(() => (card.style.viewTransitionName = ""));
  };

  addEventListener("pageswap", (e) => {
    if (e.viewTransition)
      name(cardOf(e.activation?.entry?.url) ?? cardOf(location.href), e.viewTransition);
  });
  addEventListener("pagereveal", (e) => {
    if (!e.viewTransition) return;
    const from = globalThis.navigation?.activation?.from?.url;
    name(cardOf(location.href) ?? cardOf(from), e.viewTransition);
    // The browser's own move changes width and height in each frame, which is layout. The same
    // move as a transform is not.
    e.viewTransition.ready.then(() => {
      for (const move of document.getAnimations()) {
        if (move.effect.pseudoElement !== "::view-transition-group(card)") continue;
        const end = getComputedStyle(document.documentElement, move.effect.pseudoElement);
        const first = move.effect.getKeyframes()[0];
        const size = { width: end.width, height: end.height };
        const scale = parseFloat(first.width) / parseFloat(end.width);
        const target = move.effect.getKeyframes().at(-1).transform;
        move.effect.setKeyframes([
          { ...size, transform: `${first.transform} scale(${scale})` },
          { ...size, transform: target && target !== "none" ? target : end.transform }
        ]);
      }
    });
  });
})();
