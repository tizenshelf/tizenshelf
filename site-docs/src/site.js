// SPDX-License-Identifier: GPL-3.0-only
// The motion, the name of the visitor's system on the first button, and Send this page. Without
// this file every page is complete.

// A scene plays once, when its pictures are there and two fifths of it are on the screen.
for (const el of document.querySelectorAll("[data-play]")) {
  el.classList.add("set");
  const watcher = new IntersectionObserver(
    async ([entry]) => {
      if (!entry.isIntersecting) return;
      watcher.disconnect();
      // a picture that fails must not hold the scene
      await Promise.all([...el.querySelectorAll("img")].map((img) => img.decode().catch(() => {})));
      el.classList.add("play");
    },
    { threshold: 0.4 }
  );
  watcher.observe(el);
}

const NAMES = { android: "Android", windows: "Windows", mac: "Mac", linux: "Linux" };
const system = NAMES[document.documentElement.dataset.os];
const get = document.getElementById("get");
if (get && system) get.textContent = `Download for ${system}`;

for (const button of document.querySelectorAll(".get a")) {
  button.addEventListener("click", () => {
    const setup = button.closest(".system");
    setup.classList.add("got");
    setup.querySelector("[role=status]").textContent = "Your download has started";
  });
}

const send = document.getElementById("send");
send?.addEventListener("click", async () => {
  const page = { title: document.title, url: location.href };
  if (navigator.share) return navigator.share(page).catch(() => {});
  await navigator.clipboard.writeText(page.url);
  send.textContent = "Address copied";
});
