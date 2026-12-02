"use strict";

// Ported from the NuvioTVSmart fork (GPL-3.0).
// The updater page: starts its service, shows the install, offers Try again and Close after a failure.
(function () {
  "use strict";
  var SERVICE_ID = "TizenShlfU.Svc";
  var STATE_URL = "http://127.0.0.1:2791/state";
  // The service does only what this package's own page asks: the secret
  // is built into both by the store. As a query, not a header, so the
  // request needs no preflight.
  var TOKEN = ""; // @@TOKEN@@
  var RETRY_URL = "http://127.0.0.1:2791/retry?token=" + TOKEN;
  var CLOSE_URL = "http://127.0.0.1:2791/close?token=" + TOKEN;
  var POLL_MS = 700;
  // While the service does not answer, the next way to start it is
  // tried this often, and the page gives up after the last one.
  var START_RETRY_MS = 4000;
  var START_GIVE_UP_MS = 30000;
  var strings = {
    title: "Updating TizenShelf",
    titleFailed: "The update did not finish",
    starting: "Getting ready\u2026",
    installing: "Installing the new version. This takes about a minute.",
    opening: "Opening TizenShelf\u2026",
    failed: "The TV refused the update. Try again, or install TizenShelf again from your phone.",
    retry: "Try again",
    close: "Close"
  };
  var errors = {
    SERVICE_UNAVAILABLE: "The updater could not start. Try again.",
    DAMAGED_PACKAGE: "The downloaded update was changed on the way and was not installed.",
    PLAN_MISSING: "The updater has nothing to install. Close it and update again.",
    INSTALL_REFUSED_AUTHOR: "The TV says this update was signed by someone else.",
    INSTALL_REFUSED_CERT: "The TV refused the certificate. Renew it and update again.",
    INSTALL_STAGING_FAILED: "The TV could not read the update. Free some space and try again."
  };
  var root = document.getElementById("updater");
  var title = document.getElementById("title");
  var subtitle = document.getElementById("subtitle");
  var buttons = [document.getElementById("retry"), document.getElementById("close")];
  var focusIndex = 0;
  var failed = false;
  var startedAt = Date.now();
  var nextStartAt = 0;
  var startIndex = 0;
  var serviceAnswered = false;

  function text(key) {
    return strings[key] || "";
  }

  function render(state) {
    failed = state.step === "failed";
    root.className = "updater" + (failed ? " updater-failed" : "");
    title.textContent = failed ? text("titleFailed") : text("title");
    subtitle.className = "updater-subtitle" + (failed ? " updater-error" : "");
    subtitle.textContent = failed
      ? errors[state.errorCode] || text("failed")
      : text(state.step === "done" ? "opening" : state.step) || text("starting");
    buttons[0].textContent = text("retry");
    buttons[1].textContent = text("close");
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
  // start without starting the service, so it is launched first there,
  // and the Service class is only used from Tizen 9 on.
  function startMethods() {
    var version = tizenVersion();
    if (version.major === 5 && version.minor >= 5) return ["launch", "wrt"];
    if (hasServiceClass()) return ["wrt", "launch"];
    if (webServiceSupported() === true) return ["wrt", "app-control", "launch"];
    return ["wrt", "launch"];
  }

  // One way of starting the service. The poll decides whether it came
  // up: an acknowledged start may still not have started it.
  function startWith(method) {
    var bridge = window.__TIZENSHELF_UPDATER_WRT_SERVICE__;
    try {
      if (method === "launch") {
        window.tizen.application.launch(SERVICE_ID);
      } else if (method === "app-control") {
        window.tizen.application.launchAppControl(
          new window.tizen.ApplicationControl("http://tizen.org/appcontrol/operation/default"),
          SERVICE_ID
        );
      } else if (bridge && typeof bridge.startService === "function") {
        bridge.startService(SERVICE_ID);
      } else if (hasServiceClass()) {
        var started = serviceClass()(SERVICE_ID).start();
        if (started && typeof started.catch === "function") started.catch(function () {});
      }
    } catch (_) {
      // The next method is tried on a later poll.
    }
  }

  function startNext() {
    var methods = startMethods();
    startWith(methods[startIndex % methods.length]);
    startIndex += 1;
    nextStartAt = Date.now() + START_RETRY_MS;
  }

  function restartService() {
    startedAt = Date.now();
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
    request("GET", STATE_URL, function (state) {
      serviceAnswered = Boolean(state);
      if (state) {
        render(state);
      } else if (Date.now() - startedAt > START_GIVE_UP_MS) {
        if (!failed) render({ step: "failed", errorCode: "SERVICE_UNAVAILABLE" });
      } else if (Date.now() >= nextStartAt) {
        startNext();
      }
      if (!state || state.step !== "done") setTimeout(poll, POLL_MS);
    });
  }

  function focus(index) {
    focusIndex = Math.max(0, Math.min(buttons.length - 1, index));
    buttons.forEach(function (button, i) {
      button.className = "updater-button" + (i === focusIndex ? " focused" : "");
    });
  }

  function exit() {
    try {
      window.tizen.application.getCurrentApplication().exit();
    } catch (_) {
      window.close();
    }
  }

  // Close tells the service first.
  function close() {
    if (!serviceAnswered) {
      exit();
      return;
    }
    request("POST", CLOSE_URL, exit);
  }

  function activate() {
    if (focusIndex === 1) {
      close();
      return;
    }
    failed = false;
    render({ step: "starting" });
    // A service that never came up is started again, the same ways.
    if (!serviceAnswered) restartService();
    else request("POST", RETRY_URL, function () {});
  }

  try {
    window.tizen.tvinputdevice.registerKey("Back");
  } catch (_) {
    // The remote's Back key still works through its default code.
  }
  document.addEventListener("keydown", function (event) {
    var key = event.keyCode;
    // Back (10009) and Escape close only after a failure: closing during
    // an install would hide the progress of an install that continues.
    if (key === 10009 || key === 27) {
      event.preventDefault();
      if (failed) close();
    } else if (failed && (key === 37 || key === 39)) {
      focus(focusIndex + (key === 39 ? 1 : -1));
    } else if (failed && key === 13) {
      activate();
    }
  });
  buttons.forEach(function (button, index) {
    button.addEventListener("click", function () {
      focus(index);
      activate();
    });
  });

  render({ step: "starting" });
  poll();
})();
