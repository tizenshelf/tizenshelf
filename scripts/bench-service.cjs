// Runs a built store or app service the way the TV's service host does, for scripts/bench.mjs:
// require the file, call onStart(). The TV's Tizen API is a stub whose private folder is <data>,
// the store's API port (2790) moves to <port> and its phone page port (2792) to any free one, so a
// bench never collides with a store or a screen check running on the same machine, and nothing
// beyond the machine is reachable. Prints {"required": ms} once the file is loaded, and after each
// flush to the disk {"disk": ms} for all of them so far.
// ES5 on purpose: it also runs on the TV's Node 4.4.3.
//
//   node bench-service.cjs <service.js> <data dir> <port>
"use strict";
var dns = require("dns");
var fs = require("fs");
var net = require("net");
var path = require("path");

var file = process.argv[2];
var dataDir = process.argv[3];
var apiPort = Number(process.argv[4]);
var started = Date.now();

// The service flushes each state file it writes, and waits for the disk meanwhile.
var flush = fs.fsyncSync;
var disk = 0;
fs.fsyncSync = function (fd) {
  var from = process.hrtime();
  flush(fd);
  var took = process.hrtime(from);
  disk += took[0] * 1e3 + took[1] / 1e6;
  console.log(JSON.stringify({ disk: disk }));
};

var listen = net.Server.prototype.listen;
net.Server.prototype.listen = function () {
  var args = Array.prototype.slice.call(arguments);
  var port = args[0] && typeof args[0] === "object" ? args[0].port : args[0];
  var moved = port === 2790 ? apiPort : port === 2792 ? 0 : port;
  if (args[0] && typeof args[0] === "object") args[0].port = moved;
  else args[0] = moved;
  return listen.apply(this, args);
};
// No sdbd here: a TV too slow to answer. (Refused, the store would open on the step that asks for
// Developer mode, not on Home.)
var connect = net.connect;
net.connect = function (options) {
  if (options && options.port === 26101) return new net.Socket();
  return connect.apply(net, arguments);
};
// Offline: names other than localhost never resolve (the catalog's mirrors), so only the
// loopback answers.
var lookup = dns.lookup;
dns.lookup = function (host, options, done) {
  if (host === "localhost" || net.isIP(host)) return lookup.apply(dns, arguments);
  var callback = typeof options === "function" ? options : done;
  process.nextTick(function () {
    var error = new Error("getaddrinfo ENOTFOUND " + host);
    error.code = "ENOTFOUND";
    callback(error);
  });
};

function later(fn, value) {
  setTimeout(function () {
    fn(value);
  }, 0);
}
global.tizen = {
  ApplicationControl: function () {},
  ApplicationControlData: function () {},
  application: {
    getCurrentApplication: function () {
      return {
        appInfo: { id: "bench.App", packageId: "bench" },
        getRequestedAppControl: function () {
          return { appControl: { data: [] } };
        },
        exit: function () {},
        hide: function () {}
      };
    },
    getAppsContext: function (ok) {
      later(ok, []);
    },
    getAppInfo: function () {
      return { packageId: "bench" };
    },
    launchAppControl: function (control, id, ok) {
      if (ok) later(ok);
    },
    launch: function (id, ok) {
      if (ok) later(ok);
    }
  },
  filesystem: {
    resolve: function (location, ok) {
      var dir = path.join(dataDir, String(location));
      if (!fs.existsSync(dir)) fs.mkdirSync(dir);
      later(ok, {
        toURI: function () {
          return "file://" + dir;
        }
      });
    }
  },
  systeminfo: {
    getCapability: function () {
      return "BENCH";
    },
    getPropertyValue: function (property, ok) {
      later(ok, { language: "en_US" });
    }
  },
  time: {
    getCurrentDateTime: function () {
      var now = new Date();
      return {
        getHours: function () {
          return now.getHours();
        },
        getMinutes: function () {
          return now.getMinutes();
        }
      };
    }
  }
};

var service = require(path.resolve(file));
console.log(JSON.stringify({ required: Date.now() - started }));
if (typeof service.onStart === "function") service.onStart();
if (typeof service.onRequest === "function") service.onRequest();
process.on("SIGTERM", function () {
  try {
    if (typeof service.onStop === "function") service.onStop();
  } finally {
    process.exit(0);
  }
});
