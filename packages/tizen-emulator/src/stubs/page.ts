// SPDX-License-Identifier: GPL-3.0-only
// The part of the Tizen web API a TV app's page sees: tizen.* and webapis.productinfo.

// Runs before the app's own scripts. Anything it does not know answers the way
// the TV does for something unsupported (an error callback), not with silence.

export interface PageConfig {
  appId: string;
  packageId: string;
  version: string;
  services: string[];
  control: string;
  profile: {
    tizen: string;
    model: string;
    firmware: string;
    viewport: { width: number; height: number };
    hardware: { cores: number; deviceMemoryGB: number };
  };
}

/** The script to add to every new document, with its configuration inlined. */
export function pageStubSource(config: PageConfig): string {
  return `(function (config) {
  "use strict";
  if (window.tizen) return;
  var profile = config.profile;
  [["hardwareConcurrency", profile.hardware.cores], ["deviceMemory", profile.hardware.deviceMemoryGB],
   ["webdriver", false]].forEach(function (entry) {
    Object.defineProperty(Navigator.prototype, entry[0], { configurable: true, get: function () { return entry[1]; } });
  });
  function later(callback, value) {
    if (typeof callback === "function") setTimeout(function () { callback(value); }, 0);
  }
  function webApiError(name, message) {
    var error = new Error(message);
    error.name = name;
    return error;
  }
  // Synchronous, as the TV's own file calls are.
  function control(action, body) {
    var request = new XMLHttpRequest();
    request.open("POST", config.control + "/" + action, false);
    request.setRequestHeader("Content-Type", "application/json");
    request.send(JSON.stringify(body || {}));
    return JSON.parse(request.responseText);
  }
  function ApplicationControl(operation, uri, mime, category, data) {
    this.operation = operation;
    this.uri = uri || null;
    this.mime = mime || null;
    this.category = category || null;
    this.data = data || [];
  }
  function launchService(appId, success, failure) {
    var answer = config.services.indexOf(appId) < 0 ? { ok: false } : control("service-start", { id: appId });
    if (answer.ok) later(success);
    else later(failure, webApiError("NotFoundError", "No application " + appId));
  }
  var appInfo = { id: config.appId, name: config.appId, packageId: config.packageId, version: config.version };
  var current = {
    appInfo: appInfo,
    contextId: "1",
    exit: function () { control("app-exit"); },
    hide: function () {},
    getRequestedAppControl: function () {
      return { appControl: new ApplicationControl("http://tizen.org/appcontrol/operation/default") };
    }
  };
  var KEYS = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13, Back: 10009,
    MediaPlayPause: 10252, MediaPlay: 415, MediaPause: 19, MediaStop: 413, ColorF0Red: 403,
    ColorF1Green: 404, ColorF2Yellow: 405, ColorF3Blue: 406, Info: 457, Exit: 10182 };
  function fileObject(path, isDirectory) {
    var file = {
      path: path, name: path.split("/").pop(), isDirectory: isDirectory, isFile: !isDirectory,
      toURI: function () { return "file://" + path; },
      readAsText: function (success) {
        var answer = control("fs", { op: "read", path: path });
        later(success, answer.text || "");
      },
      listFiles: function (success) {
        var answer = control("fs", { op: "list", path: path });
        later(success, (answer.names || []).map(function (name) { return fileObject(path + "/" + name, false); }));
      },
      createFile: function (name) { control("fs", { op: "write", path: path + "/" + name, text: "" }); return fileObject(path + "/" + name, false); },
      resolve: function (name) { return fileObject(path + "/" + name, false); },
      openStream: function (mode, success) {
        later(success, {
          read: function () { return control("fs", { op: "read", path: path }).text || ""; },
          write: function (text) { control("fs", { op: "write", path: path, text: String(text) }); },
          close: function () {}
        });
      }
    };
    return file;
  }
  window.tizen = {
    ApplicationControl: ApplicationControl,
    ApplicationControlData: function (key, value) { this.key = key; this.value = value; },
    application: {
      getCurrentApplication: function () { return current; },
      launch: launchService,
      launchAppControl: function (appControl, appId, success, failure) { launchService(appId, success, failure); },
      getAppInfo: function (appId) { return !appId || appId === config.appId ? appInfo : null; },
      getAppsContext: function (success) { later(success, [{ id: "1", appId: config.appId }]); }
    },
    tvinputdevice: {
      getSupportedKeys: function () {
        return Object.keys(KEYS).map(function (name) { return { name: name, code: KEYS[name] }; });
      },
      getKey: function (name) { return KEYS[name] ? { name: name, code: KEYS[name] } : null; },
      registerKey: function () {},
      unregisterKey: function () {},
      registerKeyBatch: function (names, success) { later(success); },
      unregisterKeyBatch: function (names, success) { later(success); }
    },
    filesystem: {
      openFile: function (location, mode) {
        var path = String(location);
        return {
          readString: function () { return control("fs", { op: "read", path: path }).text || ""; },
          writeString: function (text) { control("fs", { op: "write", path: path, text: String(text) }); },
          close: function () {}
        };
      },
      resolve: function (location, success, failure) {
        var answer = control("fs", { op: "stat", path: String(location) });
        if (answer.kind) later(success, fileObject(String(location), answer.kind === "dir"));
        else later(failure, webApiError("NotFoundError", "No file " + location));
      }
    },
    systeminfo: {
      getCapability: function (key) {
        if (key === "http://tizen.org/feature/screen.width") return profile.viewport.width;
        if (key === "http://tizen.org/feature/screen.height") return profile.viewport.height;
        if (key === "http://tizen.org/feature/platform.version") return profile.tizen;
        return null;
      },
      getPropertyValue: function (property, success, failure) {
        if (property === "BUILD") later(success, { model: profile.model, manufacturer: "Samsung", buildVersion: profile.firmware });
        else if (property === "DISPLAY") later(success, { resolutionWidth: profile.viewport.width, resolutionHeight: profile.viewport.height });
        else later(failure, webApiError("NotSupportedError", property + " is not emulated"));
      }
    }
  };
  window.webapis = {
    productinfo: {
      getVersion: function () { return profile.tizen; },
      getFirmware: function () { return profile.firmware; },
      getModel: function () { return profile.model; },
      getRealModel: function () { return profile.model; },
      isUdPanelSupported: function () { return true; }
    }
  };
})(${JSON.stringify(config)});`;
}
