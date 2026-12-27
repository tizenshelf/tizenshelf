"use strict";

// Ported from the NuvioTVSmart fork (GPL-3.0).
// The updater page: starts its service and goes on with the store's update screen (updater.js),
// four tiles of it on the shelf; after a failure it offers Try again and the old store.
(function () {
  "use strict";
  // The second one is for Tizen 6.0, which blocks an id that is started between half a second and a
  // second after its service ended itself, until the TV restarts.
  var SERVICE_IDS = ["TizenShlfU.Svc", "TizenShlfU.Svc2"];
  var STATE_URL = "http://127.0.0.1:2791/state";
  // The service does only what this package's own page asks: the secret
  // is built into both by the store. As a query, not a header, so the
  // request needs no preflight.
  var TOKEN = ""; // @@TOKEN@@
  // The store's language, "auto" for the TV's.
  var LANGUAGE = "auto"; // @@LANGUAGE@@
  // What the store asked for, as the service will read and check it: only the words depend on it.
  var PLAN_URL = "file:///home/owner/share/tizenshelf-updater/plan.json";
  var RETRY_URL = "http://127.0.0.1:2791/retry?token=" + TOKEN;
  // A question on the TV's own loopback: asked often, so each step shows as soon as it begins.
  var POLL_MS = 250;
  // While the service does not answer, the next way to start it is tried this often (a started
  // service answers within 2 s on the TV), and the page gives up after so long without an answer.
  var START_RETRY_MS = 2500;
  var SILENT_GIVE_UP_MS = 30000;
  var TICK_MS = 500;
  // Longer than the install's own limit: a service that says nothing more by then never will.
  var STUCK_MS = 240000;
  var tag = LANGUAGE === "auto" ? navigator.language : LANGUAGE;
  var words = window.__osUpdater.words(tag);
  var screen = null;
  var failed = false;
  // The failure on screen is only that the service says nothing: its next answer takes it away.
  var gaveUp = false;
  var opened = false;
  // A removal took the store. The TV ends this page with the helper, which goes last.
  var storeGone = false;
  // "update" or "remove"; "" while it is not known: then the screen has no words.
  var kind = plannedKind();
  // For the store's log: when this script began, and each start of the service ("method.time"),
  // sent with every state question until the service has kept them.
  var times = "page=" + Date.now() + "&tried=";
  // How long the service has said nothing, and when in that time it is started again. Counted, not
  // read from the clock, which a TV may set meanwhile.
  var silent = 0;
  var nextStartAt = 0;
  var startIndex = 0;
  var serviceAnswered = false;
  // The time is the page's own, so a TV that sets its clock meanwhile changes nothing.
  var waited = 0;

  function plannedKind() {
    try {
      var xhr = new XMLHttpRequest();
      xhr.open("GET", PLAN_URL, false);
      xhr.send();
      return JSON.parse(xhr.responseText).kind === "remove" ? "remove" : "update";
    } catch (_) {
      return "";
    }
  }

  function title() {
    return (
      kind && words.say(kind === "remove" ? "updater.removing" : "updater.title", "TizenShelf")
    );
  }

  function line() {
    return kind && words.say(kind === "remove" ? "app.step.remove" : "app.step.install");
  }

  // The service says what it does: it is right, whatever the plan's file said.
  function know(what) {
    if (kind === what) return;
    kind = what;
    screen.title(title());
    screen.line(line());
    if (kind === "update") screen.tiles(4);
  }

  function draw() {
    if (screen) screen.remove();
    failed = false;
    gaveUp = false;
    opened = false;
    waited = 0;
    screen = window.__osUpdater.createScreen({
      title: title(),
      line: line(),
      // an update goes on where the store's own screen stopped
      landed: kind === "update" ? 4 : 0,
      rightToLeft: words.rightToLeft
    });
  }

  function render(state) {
    if (failed) return;
    if (state.step === "removing") know("remove");
    else if (state.step === "installing") know("update");
    else if (state.step === "removed") {
      // The helper uninstalls itself next, which ends this page; the TV's home comes back.
      if (!storeGone) {
        screen.done(words.say("updater.removed", "TizenShelf"), null, function () {});
      }
      storeGone = true;
    } else if (state.step === "failed" && storeGone) {
      draw();
      failed = true;
      screen.fail(
        words.fail(state.errorCode || ""),
        words.say("updater.notRemoved", "TizenShelf Updater"),
        [
          { label: words.say("start.retry"), act: retry },
          { label: words.say("offer.later"), act: exitApp }
        ]
      );
    } else if (state.step === "failed") {
      failed = true;
      screen.fail(
        words.fail(state.errorCode || ""),
        kind === "remove"
          ? words.say("updater.notRemoved", "TizenShelf")
          : words.say("updater.failed"),
        [
          { label: words.say("start.retry"), act: retry },
          { label: words.say("updater.store"), act: openStore }
        ]
      );
    } else if (state.step === "opening" || state.step === "done") {
      if (!opened) {
        know("update");
        screen.tiles(5);
        screen.line(words.say("updater.opening", "TizenShelf"));
      }
      opened = true;
      leaveIfCovered();
    }
  }

  function exitApp() {
    try {
      window.tizen.application.getCurrentApplication().exit();
    } catch (_) {
      window.close();
    }
  }

  // The helper stays installed between updates; once the store is open over it, it stops running.
  function leaveIfCovered() {
    if (opened && document.hidden) exitApp();
  }

  function tizenVersion() {
    var version = "";
    try {
      version = String(
        window.tizen.systeminfo.getCapability("http://tizen.org/feature/platform.version")
      );
    } catch (_) {
      version = (/Tizen[\s/]([0-9.]+)/i.exec(navigator.userAgent) || [])[1] || "";
    }
    var parts = version.split(".");
    return { major: Number(parts[0]) || 0, minor: Number(parts[1]) || 0 };
  }

  function webServiceSupported() {
    try {
      return Boolean(window.tizen.systeminfo.getCapability("http://tizen.org/feature/web.service"));
    } catch (_) {
      return null;
    }
  }

  function serviceClass() {
    var bridge = window.__TIZENSHELF_UPDATER_WRT_SERVICE__;
    var Service = bridge && (bridge.Service || (bridge.default && bridge.default.Service));
    return typeof Service === "function"
      ? function (id) {
          return new Service(id);
        }
      : null;
  }

  // Before Tizen 9 a service the Service class starts is
  // tied to the page .
  function hasServiceClass() {
    var major = tizenVersion().major;
    return Boolean(serviceClass()) && !(major > 0 && major < 9);
  }

  // The order that worked for the TizenShelf updater: Tizen 5.5 acknowledges a wrt:service
  // start without starting the service, so it is launched first there. Tizen 9 starts a service
  // by launch in a quarter of a second (measured on a TV, 9 December 2026), so launch comes first
  // there too and the Service class is the second way.
  function startMethods() {
    var version = tizenVersion();
    if (version.major === 5 && version.minor >= 5) return ["launch", "wrt"];
    if (hasServiceClass()) return ["launch", "wrt"];
    if (webServiceSupported() === true) return ["wrt", "app-control", "launch"];
    return ["launch", "wrt"];
  }

  // One way of starting the service `id`. The poll decides whether it came
  // up: an acknowledged start may still not have started it.
  function startWith(method, id) {
    var bridge = window.__TIZENSHELF_UPDATER_WRT_SERVICE__;
    try {
      if (method === "launch") {
        window.tizen.application.launch(id);
      } else if (method === "app-control") {
        window.tizen.application.launchAppControl(
          new window.tizen.ApplicationControl("http://tizen.org/appcontrol/operation/default"),
          id
        );
      } else if (bridge && typeof bridge.startService === "function") {
        bridge.startService(id);
      } else if (hasServiceClass()) {
        var started = serviceClass()(id).start();
        if (started && typeof started.catch === "function") started.catch(function () {});
      }
    } catch (_) {
      // The next method is tried on a later poll.
    }
  }

  function startNext() {
    var methods = startMethods();
    var method = methods[startIndex % methods.length];
    if (times.length < 200) times += (/=$/.test(times) ? "" : ",") + method + "." + Date.now();
    // (the other id once each way was tried with the first)
    var turn = tizenVersion().major === 6 ? Math.floor(startIndex / methods.length) % 2 : 0;
    startWith(method, SERVICE_IDS[turn]);
    startIndex += 1;
    nextStartAt = silent + START_RETRY_MS;
  }

  function tick() {
    silent += TICK_MS;
    setTimeout(tick, TICK_MS);
  }

  function restartService() {
    silent = 0;
    startIndex = 0;
    nextStartAt = 0;
  }

  function request(method, url, callback) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, url);
    xhr.timeout = 3000;
    xhr.onload = function () {
      var body = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch (_) {
        body = null;
      }
      callback(xhr.status === 200 ? body : null);
    };
    xhr.onerror = xhr.ontimeout = function () {
      callback(null);
    };
    xhr.send();
  }

  function poll() {
    request("GET", STATE_URL + (serviceAnswered ? "" : "?" + times), function (state) {
      serviceAnswered = Boolean(state);
      waited += POLL_MS;
      if (state) {
        silent = 0;
        nextStartAt = 0;
        if (gaveUp) draw();
        render(
          state.step !== "failed" && waited > STUCK_MS
            ? { step: "failed", errorCode: "SERVICE_UNAVAILABLE" }
            : state
        );
      } else if (storeGone && !failed) {
        // The helper is gone too, or ended itself.
        if (silent >= START_RETRY_MS) exitApp();
      } else if (silent > SILENT_GIVE_UP_MS) {
        if (!failed) {
          render({ step: "failed", errorCode: "SERVICE_UNAVAILABLE" });
          gaveUp = true;
        }
      } else if (silent >= nextStartAt) {
        startNext();
      }
      setTimeout(poll, POLL_MS);
    });
  }

  function openStore() {
    try {
      window.tizen.application.launch("TizenShelf.App", exitApp, exitApp);
    } catch (_) {
      exitApp();
    }
  }

  function retry() {
    // A service that never came up is started again, the same ways. One that did is asked first,
    // so its old failure is not shown again.
    if (!serviceAnswered) {
      draw();
      restartService();
      return;
    }
    request("POST", RETRY_URL, draw);
  }

  try {
    window.tizen.tvinputdevice.registerKey("Back");
  } catch (_) {
    // The remote's Back key still works through its default code.
  }
  document.addEventListener("visibilitychange", leaveIfCovered);
  draw();
  // The service is started at once: a first question to a service that is not there yet can take
  // seconds to fail on a TV.
  startNext();
  setTimeout(tick, TICK_MS);
  poll();
})();
