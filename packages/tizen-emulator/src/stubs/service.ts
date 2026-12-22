// SPDX-License-Identifier: GPL-3.0-only
// The script that runs one Tizen web service in its own Node process.

// Like the TV's service host: require the service file, call onStart(), call
// onStop() when it is told to stop. On top of that it shifts the clock (also inside every vm
// context a service makes), reports every outgoing connection and its CPU time
// to the emulator, and, when asked, refuses connections beyond the machine.

/** The runner as a CommonJS file's text; TV_* environment variables configure it. */
export const SERVICE_RUNNER = `"use strict";
// The configuration arrives as a message, not in the environment, so the service sees only PATH.
process.once("message", function (config) {
  var vm = require("vm");
  var net = require("net");
  var clock = config.clock || "";
  var offline = config.offline === true;
  var appId = config.appId || "";
  var packageId = config.packageId || "";
  if (clock) {
    vm.runInThisContext(clock);
    var createContext = vm.createContext;
    vm.createContext = function () {
      var context = createContext.apply(vm, arguments);
      vm.runInContext(clock, context);
      return context;
    };
    // The other ways into a new context go through the same door.
    ["runInNewContext"].forEach(function (name) {
      var original = vm[name];
      vm[name] = function (code, sandbox, options) {
        var context = vm.createContext(sandbox || {});
        return vm.runInContext(code, context, options);
      };
      void original;
    });
  }
  var send = process.send.bind(process);
  function report(message) {
    send(message);
  }
  var loopback = /^(localhost|127\\.\\d+\\.\\d+\\.\\d+|::1|\\[::1\\])$/;
  var connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function () {
    var args = arguments[0];
    if (Array.isArray(args)) args = args[0];
    var host;
    var port;
    if (args && typeof args === "object") {
      if (args.path) return connect.apply(this, arguments);
      host = args.host || "localhost";
      port = args.port;
    } else {
      port = args;
      host = typeof arguments[1] === "string" ? arguments[1] : "localhost";
    }
    var self = this;
    var first = arguments[0];
    var opts = Array.isArray(first) ? first[0] : first;
    if (opts && typeof opts === "object" && typeof opts.lookup === "function") {
      // A custom lookup can send "localhost" anywhere: what it answers is what counts.
      var original = opts.lookup;
      opts.lookup = function () {
        var rest = Array.prototype.slice.call(arguments);
        var done = rest[rest.length - 1];
        rest[rest.length - 1] = function (err, address) {
          if (!err && typeof address === "string") {
            report({ type: "connected", host: String(host), port: Number(port), address: address });
            if (offline && !loopback.test(address)) return done(new Error("connect ENETUNREACH " + address));
          }
          return done.apply(this, arguments);
        };
        return original.apply(this, rest);
      };
    }
    // What was asked for, and (once connected) where the connection really went.
    report({ type: "request", host: String(host), port: Number(port) });
    self.once("connect", function () {
      report({ type: "connected", host: String(host), port: Number(port), address: self.remoteAddress });
      if (offline && !loopback.test(String(self.remoteAddress))) self.destroy();
    });
    if (offline && !loopback.test(String(host))) {
      var error = new Error("connect ENETUNREACH " + host + ":" + port);
      error.code = "ENETUNREACH";
      setImmediate(function () { self.destroy(error); });
      return this;
    }
    return connect.apply(this, arguments);
  };
  var dns = require("dns");
  ["lookup", "resolve", "resolve4", "resolve6", "resolveAny", "resolveTxt"].forEach(function (name) {
    var original = dns[name];
    dns[name] = function (host) {
      if (typeof host === "string") report({ type: "request", host: host, port: 53, method: "DNS" });
      return original.apply(dns, arguments);
    };
  });
  var dgram = require("dgram");
  var sendTo = dgram.Socket.prototype.send;
  dgram.Socket.prototype.send = function () {
    var a = Array.prototype.slice.call(arguments);
    var strings = a.filter(function (x) { return typeof x === "string"; });
    var numbers = a.filter(function (x) { return typeof x === "number"; });
    report({ type: "request", host: strings[strings.length - 1] || "unknown", port: numbers[numbers.length - 1] || 0, method: "UDP" });
    return sendTo.apply(this, arguments);
  };
  global.tizen = {
    ApplicationControl: function (operation, uri, mime, category, data) {
      this.operation = operation; this.uri = uri || null; this.mime = mime || null;
      this.category = category || null; this.data = data || [];
    },
    application: {
      getCurrentApplication: function () {
        return { appInfo: { id: appId, packageId: packageId }, exit: function () {}, hide: function () {} };
      },
      getAppsContext: function (success) { setTimeout(function () { success([{ id: "1", appId: appId }]); }, 0); },
      launchAppControl: function (control, id, success) { if (success) setTimeout(success, 0); },
      launch: function (id, success) { if (success) setTimeout(success, 0); }
    }
  };
  var service = require(config.file);
  if (typeof service.onStart === "function") service.onStart();
  process.once("message", function () {
    try {
      if (typeof service.onStop === "function") service.onStop();
    } finally {
      process.exit(0);
    }
  });
  // Waiting for that keeps no service alive that has ended.
  process.channel.unref();
});
`;
