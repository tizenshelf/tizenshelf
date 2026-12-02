// The few lines the page runs in the browser: show the current view, send clicks, copy text.
// Written for TizenShelf (GPL-3.0).

export const CLIENT_SCRIPT = `(function () {
  var base = location.pathname.replace(/[^/]*$/, "");
  var app = document.getElementById("app");
  var last = "";
  function typing() {
    var field = document.querySelector("textarea");
    return !!field && (field.value !== "" || document.activeElement === field);
  }
  function refresh() {
    fetch(base + "view", { cache: "no-store" })
      .then(function (r) { return r.text(); })
      .then(function (html) {
        if (html === last || typing()) return;
        last = html;
        app.innerHTML = html;
      })
      .catch(function () {});
  }
  function send(action) {
    return fetch(base + "act", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(action)
    }).then(refresh, refresh);
  }
  document.addEventListener("click", function (event) {
    var target = event.target.closest("[data-copy],[data-act]");
    if (!target) return;
    if (target.hasAttribute("data-copy")) {
      var text = target.getAttribute("data-copy");
      if (navigator.clipboard) navigator.clipboard.writeText(text);
      target.textContent = "Copied";
      return;
    }
    var action = JSON.parse(target.getAttribute("data-act"));
    if (target.hasAttribute("data-text")) {
      var field = document.querySelector(target.getAttribute("data-text"));
      action.text = field ? field.value : "";
      if (field) field.value = "";
    }
    send(action);
  });
  setInterval(refresh, 1000);
  refresh();
})();`;
