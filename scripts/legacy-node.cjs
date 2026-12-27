"use strict";

// Runs the core's smoke checks on Node 4.4.3 (ES5 only in this file).
var fs = require("fs");
var path = require("path");
var core = require(path.join(__dirname, "..", "packages", "core", "dist", "index.js"));

// Node 4 has no fs.mkdtempSync, nor a recursive remove: the folders are removed on exit.
var made = [];
function tempDir() {
  // Random, not the clock: two folders made in the same millisecond would collide (EEXIST).
  var name = "os-legacy-" + process.pid + "-" + require("crypto").randomBytes(8).toString("hex");
  var dir = path.join(require("os").tmpdir(), name);
  fs.mkdirSync(dir);
  made.push(dir);
  return dir;
}
function removeTree(p) {
  if (fs.lstatSync(p).isDirectory()) {
    fs.chmodSync(p, 448); // 0o700: a test may have made it read-only
    fs.readdirSync(p).forEach(function (name) {
      removeTree(path.join(p, name));
    });
    fs.rmdirSync(p);
  } else {
    fs.unlinkSync(p);
  }
}
process.on("exit", function () {
  made.forEach(function (dir) {
    if (fs.existsSync(dir)) removeTree(dir);
  });
});

// A tar entry with a 512-byte header, as the tar reader expects it.
function tarEntry(name, text) {
  var core = require(path.join(__dirname, "..", "packages", "core", "dist", "index.js"));
  var data = new Buffer(text);
  var block = core.buffers.alloc(512);
  block.write(name, 0);
  block.write("0000644\0", 100);
  block.write(("00000000000" + data.length.toString(8)).slice(-11) + "\0", 124);
  block.write("        ", 148);
  block.write("0", 156);
  block.write("ustar\0" + "00", 257);
  var sum = 0;
  for (var i = 0; i < 512; i += 1) sum += block[i];
  block.write(("000000" + sum.toString(8)).slice(-6) + "\0 ", 148);
  return Buffer.concat([block, data, core.buffers.alloc((512 - (data.length % 512)) % 512)]);
}

var checks = [
  [
    "start screen colours from an icon",
    function () {
      var icon = fs.readFileSync(
        path.join(__dirname, "..", "packages", "core", "test", "fixtures", "icon-rgba.png")
      );
      if (!core.startColours(core.readPng(icon))) throw new Error("no colours");
    }
  ],
  [
    "version",
    function () {
      if (core.VERSION !== "0.0.0") throw new Error("unexpected version " + core.VERSION);
    }
  ],
  [
    "zip round trip",
    function () {
      var first = new Buffer("<widget/>");
      var second = new Buffer([1, 2, 3, 4]);
      var archive = core.zip.writeZip([
        { name: "config.xml", data: first },
        { name: "res/icon.png", data: second }
      ]);
      var entries = core.zip.readZip(archive);
      if (entries.length !== 2 || entries[1].name !== "res/icon.png") throw new Error("names");
      if (!core.zip.inflateEntry(entries[0]).equals(first)) throw new Error("first bytes");
      if (!core.zip.inflateEntry(entries[1]).equals(second)) throw new Error("second bytes");
    }
  ],
  [
    "sign fixture",
    function () {
      var dir = path.join(__dirname, "..", "packages", "core", "test", "fixtures");
      var password = JSON.parse(
        fs.readFileSync(path.join(dir, "identities.json"), "utf8")
      ).password;
      var identity = {
        author: core.readPkcs12(fs.readFileSync(path.join(dir, "author-forge.p12")), password),
        distributor: core.readPkcs12(
          fs.readFileSync(path.join(dir, "distributor-forge.p12")),
          password
        )
      };
      var signed = core.zip.readZip(
        core.signWgt(fs.readFileSync(path.join(dir, "signer", "unsigned-widget.bin")), identity)
      );
      ["author-signature.xml", "signature1.xml"].forEach(function (name) {
        var entry = signed.filter(function (item) {
          return item.name === name;
        })[0];
        var expected = fs.readFileSync(path.join(dir, "signer", name), "utf8");
        if (core.zip.inflateEntry(entry).toString("utf8") !== expected) throw new Error(name);
      });
    }
  ],
  [
    "parse package output",
    function () {
      var parse = core.sdb.parsePackageOutput;
      if (!parse("installing[50]\nspend time for wascmd is [5123]ms\n").ok) throw new Error("ok");
      if (
        parse("install failed[118, -11], reason: Author certificate not match\n").code !==
        "INSTALL_REFUSED_AUTHOR"
      ) {
        throw new Error("author");
      }
      if (parse("install failed[118012]\n").code !== "INSTALL_REFUSED_CERT")
        throw new Error("cert");
    }
  ],
  [
    "config round trip",
    function () {
      var xml = core.configXml.buildConfigXml({
        packageId: "TsCoreTst1",
        appName: "A & B",
        version: "1.2.3",
        widgetId: "https://example.invalid/x",
        contentSrc: "index.html",
        icon: "icon.png",
        privileges: ["http://tizen.org/privilege/internet"],
        accessOrigins: ["*"],
        allowNavigation: ["*"]
      });
      var read = core.configXml.readConfigXml(xml);
      if (read.appName !== "A & B" || read.version !== "1.2.3") throw new Error("read back");
    }
  ],
  [
    "sha256",
    function () {
      var hex = core.hash.sha256Hex(new Buffer("abc"));
      if (hex !== "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") {
        throw new Error(hex);
      }
      core.hash.verifySha256(new Buffer("abc"), hex.toUpperCase());
    }
  ],
  [
    "parse duid",
    function () {
      if (core.device.parseDuid("0 getduid\nABCDEF123456XYZ\n") !== "ABCDEF123456XYZ") {
        throw new Error("duid");
      }
      if (core.device.parseDuid("short") !== null) throw new Error("short duid");
    }
  ],
  [
    "certificate expiry",
    function () {
      var dir = path.join(__dirname, "..", "packages", "core", "test", "fixtures");
      var chains = JSON.parse(fs.readFileSync(path.join(dir, "identities.json"), "utf8"));
      var leaf = new Buffer(chains.distributor[0], "base64");
      var notAfter = core.device.certificateNotAfter(leaf);
      if (!notAfter || notAfter.getUTCFullYear() < 2030) throw new Error("expiry " + notAfter);
    }
  ],
  [
    "zip bomb",
    function () {
      // 4 MiB of zeros deflates to a few KiB but is declared as 10 bytes.
      var zlib = require("zlib");
      var bomb = core.buffers.alloc(4 * 1024 * 1024);
      var archive = core.zip.writeZip([
        {
          name: "config.xml",
          method: 8,
          raw: zlib.deflateRawSync(bomb),
          size: 10,
          crc32: core.zip.crc32(bomb)
        }
      ]);
      return core.zip.checkArchive(archive).then(
        function () {
          throw new Error("the bomb was accepted");
        },
        function (error) {
          if (error.code !== "UNSUPPORTED_ZIP" || !/more than it declares/.test(error.message)) {
            throw error;
          }
        }
      );
    }
  ],
  [
    "read identities",
    function () {
      var dir = path.join(__dirname, "..", "packages", "core", "test", "fixtures");
      var ids = JSON.parse(fs.readFileSync(path.join(dir, "identities.json"), "utf8"));
      ["author-forge.p12", "author-3des.p12", "author-openssl.p12"].forEach(function (name) {
        var identity = core.readPkcs12(fs.readFileSync(path.join(dir, name)), ids.password);
        var chain = identity.chain.map(function (der) {
          return der.toString("base64");
        });
        if (chain.join() !== ids.author.join()) throw new Error(name + " chain");
        if (identity.keyPem.indexOf("-----BEGIN PRIVATE KEY-----") !== 0) throw new Error(name);
      });
      try {
        core.readPkcs12(fs.readFileSync(path.join(dir, "author-3des.p12")), "wrong");
      } catch (error) {
        if (error.code === "BAD_PASSWORD") return;
        throw error;
      }
      throw new Error("a wrong password was accepted");
    }
  ],
  [
    "sdb file push and pull",
    function () {
      // A loopback sdbd with the sync service: it keeps what is pushed and serves it back.
      var net = require("net");
      function code(name) {
        return new Buffer(name).readUInt32LE(0);
      }
      function packet(command, arg0, arg1, data) {
        var body = data || new Buffer(0);
        var header = core.buffers.alloc(24);
        var sum = 0;
        for (var i = 0; i < body.length; i += 1) sum += body[i];
        header.writeUInt32LE(command, 0);
        header.writeUInt32LE(arg0, 4);
        header.writeUInt32LE(arg1, 8);
        header.writeUInt32LE(body.length, 12);
        header.writeUInt32LE(sum, 16);
        header.writeUInt32LE((command ^ 0xffffffff) >>> 0, 20);
        return Buffer.concat([header, body]);
      }
      function sync(id, value, body) {
        var head = core.buffers.alloc(8);
        head.write(id, 0, 4, "ascii");
        head.writeUInt32LE(value, 4);
        return Buffer.concat([head, body || new Buffer(0)]);
      }
      var kept = new Buffer(0);
      var server = net.createServer(function (socket) {
        var pending = new Buffer(0);
        var stream = new Buffer(0);
        socket.on("error", function () {});
        socket.on("data", function (chunk) {
          pending = Buffer.concat([pending, chunk]);
          while (pending.length >= 24 && pending.length >= 24 + pending.readUInt32LE(12)) {
            var command = pending.readUInt32LE(0);
            var body = pending.slice(24, 24 + pending.readUInt32LE(12));
            pending = pending.slice(24 + pending.readUInt32LE(12));
            if (command === code("CNXN")) {
              socket.write(packet(code("CNXN"), 0x01000000, 64, new Buffer("device::\0")));
            } else if (command === code("OPEN")) {
              socket.write(packet(code("OKAY"), 77, 1));
            } else if (command === code("WRTE")) {
              socket.write(packet(code("OKAY"), 77, 1));
              stream = Buffer.concat([stream, body]);
              while (stream.length >= 8) {
                var id = stream.toString("ascii", 0, 4);
                var length = stream.readUInt32LE(4);
                if (id === "DONE") {
                  stream = stream.slice(8);
                  socket.write(packet(code("WRTE"), 77, 1, sync("OKAY", 0)));
                } else if (stream.length < 8 + length) {
                  break;
                } else {
                  if (id === "DATA") kept = Buffer.concat([kept, stream.slice(8, 8 + length)]);
                  if (id === "RECV") {
                    socket.write(
                      packet(
                        code("WRTE"),
                        77,
                        1,
                        Buffer.concat([sync("DATA", kept.length, kept), sync("DONE", 0)])
                      )
                    );
                  }
                  stream = stream.slice(8 + length);
                }
              }
            }
          }
        });
      });
      var data = new Buffer(200);
      data.fill(9);
      return new Promise(function (resolve, reject) {
        server.listen(0, "127.0.0.1", function () {
          var options = { port: server.address().port };
          core
            .sdbPush(data, "/home/owner/share/tmp/sdk_tools/a.bin", options)
            .then(function () {
              return core.sdbPull("/home/owner/share/a.bin", options);
            })
            .then(
              function (back) {
                server.close();
                if (!back.equals(data)) reject(new Error("bytes differ"));
                else resolve();
              },
              function (error) {
                server.close();
                reject(error);
              }
            );
        });
      });
    }
  ],
  [
    "sdb session",
    function () {
      // A loopback sdbd: CNXN, OPEN, then one WRTE and a CLSE.
      var net = require("net");
      function code(name) {
        return new Buffer(name).readUInt32LE(0);
      }
      function packet(command, arg0, arg1, data) {
        var body = data || new Buffer(0);
        var header = core.buffers.alloc(24);
        var sum = 0;
        for (var i = 0; i < body.length; i += 1) sum += body[i];
        header.writeUInt32LE(command, 0);
        header.writeUInt32LE(arg0, 4);
        header.writeUInt32LE(arg1, 8);
        header.writeUInt32LE(body.length, 12);
        header.writeUInt32LE(sum, 16);
        header.writeUInt32LE((command ^ 0xffffffff) >>> 0, 20);
        return Buffer.concat([header, body]);
      }
      var server = net.createServer(function (socket) {
        var pending = new Buffer(0);
        socket.on("error", function () {});
        socket.on("data", function (chunk) {
          pending = Buffer.concat([pending, chunk]);
          while (pending.length >= 24 && pending.length >= 24 + pending.readUInt32LE(12)) {
            var command = pending.readUInt32LE(0);
            var local = pending.readUInt32LE(4);
            pending = pending.slice(24 + pending.readUInt32LE(12));
            if (command === code("CNXN")) {
              socket.write(packet(code("CNXN"), 0x01000000, 4096, new Buffer("device::\0")));
            } else if (command === code("OPEN")) {
              socket.write(packet(code("OKAY"), 77, local));
              socket.write(packet(code("WRTE"), 77, local, new Buffer("ABC123\n")));
              socket.write(packet(code("CLSE"), 77, local));
            }
          }
        });
      });
      return new Promise(function (resolve, reject) {
        server.listen(0, "127.0.0.1", function () {
          core.sdb.sdbShell("0 getduid", { port: server.address().port }).then(
            function (output) {
              server.close();
              if (output !== "ABC123\n") reject(new Error("output " + output));
              else resolve();
            },
            function (error) {
              server.close();
              reject(error);
            }
          );
        });
      });
    }
  ],
  [
    "canonical json",
    function () {
      var text = core.canonicalJson({ b: [1, { z: null, a: "x\\y" }], a: true });
      if (text !== '{"a":true,"b":[1,{"a":"x\\\\y","z":null}]}') throw new Error(text);
      try {
        core.canonicalJson(1.5);
      } catch (error) {
        if (error.code === "CANONICAL_UNSUPPORTED") return;
        throw error;
      }
      throw new Error("a float was accepted");
    }
  ],
  [
    "tuf happy path",
    function () {
      // A signed catalog on disk, served from memory by an in-memory fetch.
      var dir = path.join(__dirname, "..", "packages", "core", "test", "fixtures", "tuf");
      function read(name) {
        return fs.readFileSync(path.join(dir, name));
      }
      var files = {};
      fs.readdirSync(dir).forEach(function (name) {
        if (/\.json$/.test(name)) files[name] = read(name);
      });
      fs.readdirSync(path.join(dir, "targets")).forEach(function (name) {
        files["targets/" + name] = read("targets/" + name);
      });
      function fetch(url) {
        var found = files[url.replace("https://m.example/", "")];
        return Promise.resolve(found || null);
      }
      var mirrors = ["https://m.example/", "https://m.example/"];
      var trust = {
        sigstore: JSON.parse(read("trusted_root.json").toString("utf8")),
        signers: core.CATALOG_SIGNERS
      };
      var state = { timestampVersion: 0, targetsVersion: 0 };
      var now = new Date("2026-12-01T12:00:00Z");
      return core
        .refreshCatalog({ mirrors: mirrors, fetch: fetch, trust: trust, state: state, now: now })
        .then(function (catalog) {
          if (!catalog.targets["demo.json"]) throw new Error("no demo.json");
          return core.fetchTarget({
            mirrors: mirrors,
            fetch: fetch,
            catalog: catalog,
            path: "demo.json"
          });
        })
        .then(function (data) {
          if (data.toString("utf8") !== '{"id":"demo"}') throw new Error("target bytes");
        });
    }
  ],
  [
    "validate entry",
    function () {
      var entry = {
        id: "demo-app",
        name: "Demo",
        summary: "A demo.",
        category: "tools",
        kind: "tizenbrew-mods",
        source: { type: "npm", package: "demo", version: "1.0.0", maintainers: ["a"] },
        artifact: {
          url: "https://example.invalid/d.tgz",
          sha256: new Array(65).join("a"),
          size: 10
        },
        author: { name: "A", confirmed: false },
        badge: "community",
        privileges: [],
        hosts: [],
        minTizen: "5.5",
        debugStart: true,
        rollout: { approvedBy: "auto", mergedAt: "2026-12-01T00:00:00Z" },
        icon: { url: "https://example.invalid/i.png", sha256: new Array(65).join("b"), size: 33 },
        localized: { it: { summary: "Prova" } },
        license: "MIT",
        observedHosts: ["example.invalid"]
      };
      var valid = core.validateEntry(entry);
      if (valid.localized.it.summary !== "Prova") throw new Error("localized");
      var png = new Buffer(33);
      png.fill(0);
      new Buffer([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
      png.write("IHDR", 12, "ascii");
      png.writeUInt32BE(256, 16);
      png.writeUInt32BE(256, 20);
      if (core.imageInfo(png).width !== 256) throw new Error("image size");
      var day = 24 * 3600 * 1000;
      var mergedAt = Date.parse(entry.rollout.mergedAt);
      if (core.isRolledOut(valid, new Date(mergedAt + day - 1), true)) throw new Error("early");
      if (!core.isRolledOut(valid, new Date(mergedAt + 3 * day), false)) throw new Error("late");
      entry.badge = "gold";
      try {
        core.validateEntry(entry);
      } catch (error) {
        if (error.code === "ENTRY_INVALID" && /^badge:/.test(error.message)) return;
        throw error;
      }
      throw new Error("a bad badge was accepted");
    }
  ],
  [
    "tar read",
    function () {
      var zlib = require("zlib");
      function entry(name, text) {
        var data = new Buffer(text);
        var block = core.buffers.alloc(512);
        block.write(name, 0);
        block.write("0000644\0", 100);
        block.write(("00000000000" + data.length.toString(8)).slice(-11) + "\0", 124);
        block.write("        ", 148);
        block.write("0", 156);
        block.write("ustar\0" + "00", 257);
        var sum = 0;
        for (var i = 0; i < 512; i += 1) sum += block[i];
        block.write(("000000" + sum.toString(8)).slice(-6) + "\0 ", 148);
        var pad = core.buffers.alloc((512 - (data.length % 512)) % 512);
        return Buffer.concat([block, data, pad]);
      }
      var tar = Buffer.concat([
        entry("package/package.json", "{}"),
        entry("package/dist/a.js", "run();"),
        core.buffers.alloc(1024)
      ]);
      var files = core.readTarGz(zlib.gzipSync(tar));
      if (!files.get("dist/a.js") || files.get("dist/a.js").toString() !== "run();")
        throw new Error("file");
      if (!files.get("package.json")) throw new Error("first file");
      // Node 4 inflates only the first gzip member, a newer Node all of them: the
      // last member's size field (here 4 bytes) does not match, so both refuse.
      var twice = Buffer.concat([zlib.gzipSync(tar), zlib.gzipSync(new Buffer("more"))]);
      try {
        core.readTarGz(twice);
        throw new Error("two members read");
      } catch (error) {
        if (error.code !== "TAR_INVALID") throw error;
      }
      return core.readTarGzChecked(zlib.gzipSync(tar)).then(function (checked) {
        if (checked.size !== 2) throw new Error("checked reader");
        return core.readTarGzChecked(twice).then(
          function () {
            throw new Error("two members read by the checked reader");
          },
          function (error) {
            if (error.code !== "TAR_INVALID") throw error;
          }
        );
      });
    }
  ],
  [
    "websocket echo",
    function () {
      var http = require("http");
      var crypto = require("crypto");
      var GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
      function encode(payload) {
        var head;
        if (payload.length < 126) head = new Buffer([0x81, payload.length]);
        else if (payload.length < 65536) {
          head = core.buffers.alloc(4);
          head[0] = 0x81;
          head[1] = 126;
          head.writeUInt16BE(payload.length, 2);
        } else {
          head = core.buffers.alloc(10);
          head[0] = 0x81;
          head[1] = 127;
          head.writeUInt32BE(payload.length, 6);
        }
        return Buffer.concat([head, payload]);
      }
      var server = http.createServer();
      server.on("upgrade", function (request, socket) {
        var accept = crypto
          .createHash("sha1")
          .update(request.headers["sec-websocket-key"] + GUID)
          .digest("base64");
        socket.write(
          "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
            "Sec-WebSocket-Accept: " +
            accept +
            "\r\n\r\n"
        );
        var pending = new Buffer(0);
        socket.on("data", function (chunk) {
          pending = Buffer.concat([pending, chunk]);
          for (;;) {
            if (pending.length < 2) return;
            if ((pending[0] & 0x0f) === 8) return socket.end();
            var length = pending[1] & 0x7f;
            var offset = 2;
            if (length === 126) {
              if (pending.length < 4) return;
              length = pending.readUInt16BE(2);
              offset = 4;
            } else if (length === 127) {
              if (pending.length < 10) return;
              length = pending.readUInt32BE(6);
              offset = 10;
            }
            if (pending.length < offset + 4 + length) return;
            var payload = new Buffer(length);
            for (var i = 0; i < length; i += 1)
              payload[i] = pending[offset + 4 + i] ^ pending[offset + (i % 4)];
            pending = pending.slice(offset + 4 + length);
            socket.write(encode(payload));
          }
        });
      });
      function roundTrip(client, text) {
        return new Promise(function (resolve) {
          client.onMessage(resolve);
          client.send(text);
        });
      }
      return new Promise(function (resolve, reject) {
        server.listen(0, "127.0.0.1", function () {
          core
            .connectWebSocket("ws://127.0.0.1:" + server.address().port + "/")
            .then(function (client) {
              var big = new Array(70001).join("é");
              return roundTrip(client, "hello")
                .then(function (first) {
                  if (first !== "hello") throw new Error("short echo " + first);
                  return roundTrip(client, big);
                })
                .then(function (second) {
                  if (second !== big) throw new Error("long echo");
                  client.close();
                });
            })
            .then(
              function () {
                server.close();
                resolve();
              },
              function (error) {
                server.close();
                reject(error);
              }
            );
        });
      });
    }
  ],
  [
    "store api and token",
    function () {
      var http = require("http");
      var service = path.join(__dirname, "..", "packages", "store", "build", "service");
      var privateData = require(path.join(service, "private-data.js"));
      var root = tempDir();
      fs.mkdirSync(path.join(root, "TizenShelf"));
      fs.mkdirSync(path.join(root, "TizenShelf", "data"));
      var dir = privateData.findDataDir({ roots: [root] });
      privateData.createToken(dir);
      var api = require(path.join(service, "api.js")).startApi({
        port: 0,
        token: function () {
          return privateData.loadToken(dir);
        },
        state: function () {
          return { apps: [] };
        },
        subscribe: function () {
          return function () {};
        },
        actions: {}
      });
      function get(token) {
        return new Promise(function (resolve, reject) {
          var headers = token ? { "X-TizenShelf-Token": token } : {};
          http
            .get(
              { host: "127.0.0.1", port: api.port, path: "/state", headers: headers },
              function (res) {
                res.resume();
                resolve(res.statusCode);
              }
            )
            .on("error", reject);
        });
      }
      return api.ready
        .then(function () {
          return get(null);
        })
        .then(function (status) {
          if (status !== 403) throw new Error("no token: " + status);
          return get(fs.readFileSync(path.join(dir, "token"), "utf8"));
        })
        .then(function (status) {
          if (status !== 200) throw new Error("token: " + status);
          api.close();
        });
    }
  ],
  [
    "store catalog sync",
    function () {
      // The fixture catalog lists one target that is not an entry: it is skipped, the refresh works.
      var dir = path.join(__dirname, "..", "packages", "core", "test", "fixtures", "tuf");
      var files = {};
      fs.readdirSync(dir).forEach(function (name) {
        if (/\.json$/.test(name)) files[name] = fs.readFileSync(path.join(dir, name));
      });
      fs.readdirSync(path.join(dir, "targets")).forEach(function (name) {
        files["targets/" + name] = fs.readFileSync(path.join(dir, "targets", name));
      });
      var stateDir = path.join(tempDir(), "catalog");
      fs.mkdirSync(stateDir);
      var sync = require(
        path.join(__dirname, "..", "packages", "store", "build", "service", "catalog-sync.js")
      ).createCatalogSync({
        mirrors: ["https://m.example/", "https://m.example/"],
        fetch: function (url) {
          return Promise.resolve(files[url.replace("https://m.example/", "")] || null);
        },
        stateDir: stateDir,
        now: function () {
          return new Date("2026-12-01T12:00:00Z");
        },
        earlyGroup: function () {
          return false;
        },
        root: JSON.parse(files["trusted_root.json"].toString("utf8"))
      });
      return sync.refresh().then(function (view) {
        if (view.entries.length !== 0 || view.stale) throw new Error("view");
        var trust = JSON.parse(fs.readFileSync(path.join(stateDir, "trust.json"), "utf8"));
        if (trust.timestampVersion < 1) throw new Error("trust not saved");
      });
    }
  ],
  [
    "pack module",
    function () {
      var zlib = require("zlib");
      var tgz = zlib.gzipSync(
        Buffer.concat([
          tarEntry(
            "package/package.json",
            '{"name":"d","version":"1.0.0","appName":"D","packageType":"app","appPath":"a.html"}'
          ),
          tarEntry("package/a.html", "<html></html>"),
          core.buffers.alloc(1024)
        ])
      );
      var entry = core.validateEntry({
        id: "demo-app",
        name: "Demo",
        summary: "A demo.",
        category: "tools",
        kind: "tizenbrew-app",
        source: { type: "npm", package: "d", version: "1.0.0", maintainers: ["a"] },
        artifact: {
          url: "https://example.invalid/d.tgz",
          sha256: new Array(65).join("a"),
          size: 10
        },
        author: { name: "A", confirmed: true },
        badge: "reviewed",
        privileges: [],
        hosts: [],
        minTizen: "5.5",
        debugStart: false,
        rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }
      });
      return core.readTarGzChecked(tgz).then(function (files) {
        var packed = core.packModule({
          entry: entry,
          files: files,
          counter: 1,
          runtime: {
            pageShim: new Buffer("shim"),
            serviceRuntime: new Buffer("service"),
            startScreen: new Buffer("<html>{{name}}{{attrs}}</html>"),
            markPng: new Buffer([1, 2, 3])
          }
        });
        var config = core.configXml.readConfigXml(packed.get("config.xml").toString("utf8"));
        if (config.version !== "1.0.1") throw new Error("version " + config.version);
        if (!packed.get("index.html") || !packed.get("tizenshelf/app.json"))
          throw new Error("files");
      });
    }
  ],
  [
    "store install queue",
    function () {
      var crypto = require("crypto");
      var zlib = require("zlib");
      var service = path.join(__dirname, "..", "packages", "store", "build", "service");
      var fixtures = path.join(__dirname, "..", "packages", "core", "test", "fixtures");
      var password = JSON.parse(
        fs.readFileSync(path.join(fixtures, "identities.json"), "utf8")
      ).password;
      var identity = {
        author: core.readPkcs12(fs.readFileSync(path.join(fixtures, "author-forge.p12")), password),
        distributor: core.readPkcs12(
          fs.readFileSync(path.join(fixtures, "distributor-forge.p12")),
          password
        )
      };
      var tgz = zlib.gzipSync(
        Buffer.concat([
          tarEntry(
            "package/package.json",
            '{"name":"d","version":"1.0.0","appName":"D","packageType":"app","appPath":"a.html"}'
          ),
          tarEntry("package/a.html", "<html></html>"),
          core.buffers.alloc(1024)
        ])
      );
      var entry = core.validateEntry({
        id: "demo-app",
        name: "Demo",
        summary: "A demo.",
        category: "tools",
        kind: "tizenbrew-app",
        source: { type: "npm", package: "d", version: "1.0.0", maintainers: ["a"] },
        artifact: {
          url: "https://example.invalid/d.tgz",
          sha256: crypto.createHash("sha256").update(tgz).digest("hex"),
          size: tgz.length
        },
        author: { name: "A", confirmed: true },
        badge: "reviewed",
        privileges: [],
        hosts: [],
        minTizen: "5.5",
        debugStart: false,
        rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }
      });
      var dir = tempDir();
      var apps = require(path.join(service, "apps.js")).createAppsStore(
        path.join(dir, "apps.json")
      );
      var commands = [];
      var catalog = {
        entry: function () {
          return entry;
        },
        installable: function () {
          return entry;
        },
        usable: function () {
          return true;
        },
        refuses: function () {
          return null;
        },
        fresh: function () {
          return true;
        },
        knownEntry: function () {
          return entry;
        },
        revoked: function () {
          return false;
        },
        artifact: function () {
          return Promise.resolve(tgz);
        }
      };
      var identity_ = function () {
        return identity;
      };
      var isRunning_ = function () {
        return Promise.resolve(false);
      };
      var endApp_ = function () {
        return Promise.resolve();
      };
      var storeInFront_ = function () {
        return true;
      };
      var now_ = function () {
        return new Date("2026-12-01T12:00:00Z");
      };
      var installer = require(path.join(service, "installer.js")).createInstaller({
        catalog: catalog,
        apps: apps,
        identity: identity_,
        runtime: function () {
          return require(
            path.join(__dirname, "..", "packages", "runtime", "dist", "files.js")
          ).runtimeFiles();
        },
        sdb: {
          packageCommand: function (command, options) {
            commands.push(command);
            options.onOutput("installing[42]\n");
            return Promise.resolve({ ok: true, code: null, line: "", output: "", accepted: true });
          }
        },
        isRunning: isRunning_,
        endApp: endApp_,
        storeInFront: storeInFront_,
        appInfo: function () {
          return Promise.resolve(null);
        },
        stageDir: path.join(dir, "stage"),
        packagesDir: path.join(dir, "packages"),
        now: now_
      });
      var undo = null;
      var queue = require(path.join(service, "queue.js")).createQueue({
        run: function (job, report) {
          return job.kind === "undo" ? undo.run(job, report) : installer.run(job, report);
        }
      });
      undo = require(path.join(service, "undo.js")).createUndo({
        apps: apps,
        catalog: catalog,
        installer: installer,
        identity: identity_,
        isRunning: isRunning_,
        endApp: endApp_,
        storeInFront: storeInFront_,
        now: now_
      });
      var percents = [];
      queue.onChange(function (event) {
        // the TV's own install percents (the download reports its own)
        if (event.step === "install" && event.percent !== undefined) percents.push(event.percent);
      });
      var first = queue.enqueue({ kind: "install", entryId: "demo-app", reason: "user" });
      var second = queue.enqueue({ kind: "install", entryId: "demo-app", reason: "user" });
      if (first !== second) throw new Error("a second request did not join");
      return first.then(function (result) {
        if (!result.ok) throw new Error(result.code + " " + result.message);
        if (commands.length !== 1) throw new Error("commands " + commands.length);
        if (percents.join() !== "0,42,100") throw new Error("percents " + percents.join());
        var record = apps.get("demo-app");
        if (record.counter !== 1 || record.status !== "installed") throw new Error("record");
        return queue
          .enqueue({ kind: "update", entryId: "demo-app", reason: "user" })
          .then(function (updated) {
            if (!updated.ok) throw new Error("update " + updated.code);
            // What POST /undo does: the checks, then the undo queued as a job.
            undo.check("demo-app");
            return queue.enqueue({ kind: "undo", entryId: "demo-app", reason: "user" });
          })
          .then(function (undone) {
            if (!undone.ok) throw new Error("undo " + undone.code);
            if (apps.get("demo-app").counter !== 3) throw new Error("undo counter");
          });
      });
    }
  ],
  [
    "runtime safe files",
    function () {
      var files = require(
        path.join(__dirname, "..", "packages", "runtime", "build", "service", "files.js")
      );
      var dir = tempDir();
      var file = path.join(dir, "a.log");
      if (!files.appendSafely(file, "one\n") || !files.appendSafely(file, "two\n"))
        throw new Error("append");
      if (files.readSmallFile(file) !== "one\ntwo\n")
        throw new Error("read " + files.readSmallFile(file));
      if (!files.writeSafely(file, "new")) throw new Error("write");
      if (files.readSmallFile(file) !== "new") throw new Error("replaced");
      fs.symlinkSync(file, path.join(dir, "link"));
      if (files.writeSafely(path.join(dir, "link"), "x"))
        throw new Error("a link was written through");
    }
  ],
  [
    "store quiet hours and notice",
    function () {
      var service = path.join(__dirname, "..", "packages", "store", "build", "service");
      var scheduler = require(path.join(service, "scheduler.js"));
      if (!scheduler.inQuietHours(new Date(2026, 11, 1, 23, 45), "23:30", "07:00"))
        throw new Error("night");
      if (scheduler.inQuietHours(new Date(2026, 11, 1, 12, 0), "23:30", "07:00"))
        throw new Error("noon");
      var dir = tempDir();
      var settings = require(path.join(service, "settings.js")).createSettings(
        path.join(dir, "s.json")
      );
      if (settings.patch({ quietStart: "22:00" }).quietStart !== "22:00") throw new Error("patch");
      var file = path.join(dir, "share", "updates.json");
      if (
        !require(path.join(service, "notice-file.js")).writeNoticeFile(
          [{ packageId: "TsAAAAAAAA", version: "1.9.0" }],
          file
        )
      ) {
        throw new Error("notice not written");
      }
      var written = JSON.parse(fs.readFileSync(file, "utf8"));
      if (written.apps.TsAAAAAAAA.version !== "1.9.0") throw new Error("notice content");
      var asks = require(path.join(service, "asks.js")).createAsks({
        file: path.join(dir, "asks.json"),
        noticeFile: file
      });
      var queued = [];
      var apps = require(path.join(service, "apps.js")).createAppsStore(
        path.join(dir, "apps.json")
      );
      apps.put({
        entryId: "demo-app",
        packageId: "TsDEMODEMO",
        version: "1.0.0",
        counter: 1,
        status: "installed",
        policy: "auto",
        installedAt: "2026-12-01T00:00:00Z"
      });
      var entry = { id: "demo-app", source: { type: "npm", version: "1.1.0" } };
      var sched = scheduler.createScheduler({
        apps: apps,
        catalog: {
          entry: function () {
            return entry;
          },
          refuses: function () {
            return null;
          }
        },
        settings: function () {
          return settings.get();
        },
        runningApps: function () {
          return Promise.resolve([]);
        },
        enqueue: function (job) {
          queued.push(job.entryId);
          return Promise.resolve({ ok: true });
        },
        wasAsked: asks.wasAsked,
        writeNotice: function () {},
        intervalMs: 0
      });
      return sched.tick(new Date(2026, 11, 1, 23, 0)).then(function () {
        if (queued.join() !== "demo-app") throw new Error("not queued: " + queued.join());
      });
    }
  ],
  [
    "store certificate",
    function () {
      var service = path.join(__dirname, "..", "packages", "store", "build", "service");
      var fixtures = path.join(__dirname, "..", "packages", "core", "test", "fixtures");
      var dir = tempDir();
      var password = JSON.parse(
        fs.readFileSync(path.join(fixtures, "identities.json"), "utf8")
      ).password;
      var shared = path.join(dir, "none.json");
      var adopted = {
        author: core.readPkcs12(fs.readFileSync(path.join(fixtures, "author-forge.p12")), password),
        distributor: core.readPkcs12(
          fs.readFileSync(path.join(fixtures, "distributor-forge.p12")),
          password
        )
      };
      var part = function (p) {
        return {
          key: p.keyPem,
          chain: p.chain.map(function (der) {
            return der.toString("base64");
          })
        };
      };
      // The installer's handoff, sealed as the store expects it.
      var key = require("crypto").randomBytes(32);
      var iv = require("crypto").randomBytes(12);
      var cipher = require("crypto").createCipheriv("aes-256-gcm", key, iv);
      var data = Buffer.concat([
        cipher.update(
          JSON.stringify({ author: part(adopted.author), distributor: part(adopted.distributor) })
        ),
        cipher.final()
      ]);
      var handoff = new Buffer(
        JSON.stringify({
          v: 1,
          iv: iv.toString("base64"),
          tag: cipher.getAuthTag().toString("base64"),
          data: data.toString("base64")
        })
      );
      var own = path.join(dir, "own");
      fs.mkdirSync(own);
      var create = require(path.join(service, "identity-store.js")).createIdentityStore;
      var store = create({ dir: own, sharedFile: shared });
      store.importFromHandoff(handoff, key);
      var later = create({ dir: own, sharedFile: shared });
      if (later.loadIdentity().author.keyPem !== adopted.author.keyPem) throw new Error("reload");
      if (!later.status().validUntil) throw new Error("status");
    }
  ],
  [
    "store health",
    function () {
      var health = require(
        path.join(__dirname, "..", "packages", "store", "build", "service", "health.js")
      );
      return health
        .checkHealth({
          sdbShell: function (command) {
            return Promise.resolve(
              command === "0 vd_applist"
                ? "app_tizen_id = TizenShelf.App\n"
                : "0 getduid\nABCDEF123456XYZ\n"
            );
          },
          freeSpace: function () {
            return Promise.resolve(500 * 1024 * 1024);
          },
          identity: function () {
            return {
              validUntil: "2030-01-01T00:00:00.000Z",
              deviceIds: [],
              signsApps: true,
              sharedCopyPresent: false,
              present: true
            };
          },
          catalog: {
            current: function () {
              return { entries: [], fetchedAt: "2026-12-01T00:00:00Z", expires: "", stale: false };
            },
            clockWrong: function () {
              return false;
            }
          },
          now: function () {
            return new Date("2026-12-01T12:00:00Z");
          }
        })
        .then(function (rows) {
          var bad = rows.filter(function (row) {
            return !row.ok;
          });
          if (rows.length !== 6 || bad.length) throw new Error("rows " + JSON.stringify(bad));
        });
    }
  ],
  [
    "store self-update helper",
    function () {
      var crypto = require("crypto");
      var service = path.join(__dirname, "..", "packages", "store", "build");
      var helper = require(path.join(service, "helper", "service.js"));
      var fixtures = path.join(__dirname, "..", "packages", "core", "test", "fixtures");
      var password = JSON.parse(
        fs.readFileSync(path.join(fixtures, "identities.json"), "utf8")
      ).password;
      var identity = {
        author: core.readPkcs12(fs.readFileSync(path.join(fixtures, "author-forge.p12")), password),
        distributor: core.readPkcs12(
          fs.readFileSync(path.join(fixtures, "distributor-forge.p12")),
          password
        )
      };
      var dir = tempDir();
      var staging = path.join(dir, "sdk_tools");
      fs.mkdirSync(staging);
      var staged = path.join(staging, "TizenShelf-update.wgt");
      var bytes = new Buffer("SIGNED");
      fs.writeFileSync(staged, bytes);
      var plan = {
        planId: "1-ab",
        packageId: "TizenShelf",
        appId: "TizenShelf.App",
        stagedPath: staged,
        stagedSha256: core.hash.sha256Hex(bytes),
        version: "1.2.3",
        createdAt: 1,
        expires: 1000
      };
      // The store signs the plan with its author key; the helper checks it with the certificate.
      var text = JSON.stringify(plan);
      fs.writeFileSync(path.join(dir, "plan.json"), text);
      fs.writeFileSync(
        path.join(dir, "plan.sig"),
        crypto.createSign("sha256").update(text).sign(identity.author.keyPem, "base64")
      );
      var certificate =
        "-----BEGIN CERTIFICATE-----\n" +
        identity.author.chain[0]
          .toString("base64")
          .match(/.{1,64}/g)
          .join("\n") +
        "\n-----END CERTIFICATE-----\n";
      fs.writeFileSync(
        path.join(dir, "keys.json"),
        JSON.stringify({ token: new Array(33).join("a"), certificate: certificate })
      );
      var commands = [];
      var updater = helper.createUpdater({
        paths: {
          keys: path.join(dir, "keys.json"),
          plan: path.join(dir, "plan.json"),
          signature: path.join(dir, "plan.sig"),
          last: path.join(dir, "data", "last-plan.json"),
          dir: path.join(dir, "share"),
          result: path.join(dir, "share", "result.json"),
          staging: staging
        },
        sdb: {
          packageCommand: function (command) {
            commands.push(command);
            return Promise.resolve({ ok: true, code: null });
          }
        },
        setTimeout: function () {},
        now: function () {
          return 5;
        },
        storeVersion: function () {
          return "1.2.2";
        },
        exit: function () {}
      });
      updater.run();
      return new Promise(function (resolve) {
        setTimeout(resolve, 100);
      }).then(function () {
        if (
          commands.join("|") !==
          "0 vd_appinstall TizenShelf " +
            path.join(dir, "data", "update.wgt") +
            "|0 was_execute TizenShelf.App"
        ) {
          throw new Error("commands " + commands.join("|") + " " + updater.state().errorCode);
        }
        if (
          JSON.parse(fs.readFileSync(path.join(dir, "share", "result.json"), "utf8")).ok !== true
        ) {
          throw new Error("result");
        }
        // The helper package is built and signed on the TV too.
        var helperDir = path.join(dir, "helper");
        fs.mkdirSync(helperDir);
        ["config.xml", "index.html", "page.js", "wrt.js"].forEach(function (name) {
          fs.writeFileSync(
            path.join(helperDir, name),
            fs.readFileSync(path.join(__dirname, "..", "packages", "store", "helper", name))
          );
        });
        fs.writeFileSync(path.join(helperDir, "icon.png"), new Buffer([1]));
        fs.writeFileSync(path.join(helperDir, "service.js"), "module.exports = {};");
        fs.writeFileSync(path.join(helperDir, "..", "updater.js"), "");
        fs.writeFileSync(path.join(helperDir, "..", "overpass.woff2"), "");
        var built = require(path.join(service, "service", "self-update.js"))
          .createSelfUpdate({
            catalog: {},
            identity: function () {
              return identity;
            },
            sdb: {},
            stageDir: staging,
            helperDir: helperDir,
            pendingFile: path.join(dir, "pending.json"),
            helperFile: path.join(dir, "helper.json"),
            installed: function () {
              return Promise.resolve(false);
            },
            now: function () {
              return new Date("2026-12-01T12:00:00Z");
            }
          })
          .buildHelper(identity, 1);
        var names = core.zip.readZip(built).map(function (entry) {
          return entry.name;
        });
        if (names.indexOf("service/keys.json") < 0 || names.indexOf("signature1.xml") < 0) {
          throw new Error("helper package: " + names.join());
        }
      });
    }
  ],
  [
    "store service starts",
    function () {
      var http = require("http");
      var service = path.join(__dirname, "..", "packages", "store", "build", "service");
      require(path.join(service, "index.js"));
      var startStore = require(path.join(service, "controller.js")).startStore;
      var dir = tempDir();
      var widgetDir = path.join(dir, "widget");
      var dataDir = path.join(dir, "data");
      fs.mkdirSync(widgetDir);
      fs.mkdirSync(dataDir);
      fs.writeFileSync(
        path.join(widgetDir, "config.xml"),
        core.configXml.buildConfigXml({
          packageId: "TizenShelf",
          appName: "TizenShelf",
          version: "1.0.0",
          widgetId: "https://example.invalid/x",
          contentSrc: "index.html",
          icon: "icon.png",
          privileges: [],
          accessOrigins: ["*"],
          allowNavigation: []
        })
      );
      var tizenFacade = require(path.join(service, "tizen-facade.js")).createTizenFacade(undefined);
      return startStore({
        dataDir: dataDir,
        widgetDir: widgetDir,
        fetch: function () {
          return Promise.resolve(null);
        },
        tizen: tizenFacade,
        sdb: {
          packageCommand: function () {
            return Promise.resolve({ ok: true });
          },
          sdbShell: function () {
            return Promise.resolve("");
          }
        },
        // the smallest runtime: the store hashes it as it starts
        runtime: function () {
          return {
            pageShim: new Buffer("shim"),
            serviceRuntime: new Buffer("service"),
            startScreen: new Buffer("start"),
            markPng: new Buffer(0),
            assets: new Map([["start.css", new Buffer("css")]])
          };
        },
        stageDir: path.join(dir, "stage"),
        now: function () {
          return new Date("2026-12-01T12:00:00Z");
        },
        log: function () {},
        port: 0,
        sharedIdentityFile: path.join(dir, "none.json"),
        noticeFile: path.join(dir, "share", "updates.json"),
        tickMs: 0,
        refreshMs: 0,
        startDelayMs: 0,
        checkMs: 0,
        portRetryMs: 0
      }).then(function (store) {
        if (!store) throw new Error("no store");
        return new Promise(function (resolve, reject) {
          http
            .get(
              {
                host: "127.0.0.1",
                port: store.api.port,
                path: "/state",
                headers: {
                  "X-TizenShelf-Token": fs.readFileSync(path.join(dataDir, "token"), "utf8")
                }
              },
              function (res) {
                var body = "";
                res.on("data", function (chunk) {
                  body += chunk;
                });
                res.on("end", function () {
                  store.stop();
                  var state = JSON.parse(body);
                  if (res.statusCode !== 200 || state.apps[0].entryId !== "tizenshelf") {
                    reject(new Error("state " + res.statusCode + " " + body));
                  } else {
                    resolve();
                  }
                });
              }
            )
            .on("error", reject);
        });
      });
    }
  ],
  [
    "store handoff",
    function () {
      var crypto = require("crypto");
      var service = path.join(__dirname, "..", "packages", "store", "build", "service");
      var fixtures = path.join(__dirname, "..", "packages", "core", "test", "fixtures");
      var password = JSON.parse(
        fs.readFileSync(path.join(fixtures, "identities.json"), "utf8")
      ).password;
      function part(name) {
        var key = core.readPkcs12(fs.readFileSync(path.join(fixtures, name)), password);
        return {
          key: key.keyPem,
          chain: key.chain.map(function (der) {
            return der.toString("base64");
          })
        };
      }
      var key = crypto.randomBytes(32);
      var iv = crypto.randomBytes(12);
      var cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      var data = Buffer.concat([
        cipher.update(
          JSON.stringify({
            author: part("author-forge.p12"),
            distributor: part("distributor-forge.p12")
          })
        ),
        cipher.final()
      ]);
      var sealed = new Buffer(
        JSON.stringify({
          v: 1,
          iv: iv.toString("base64"),
          tag: cipher.getAuthTag().toString("base64"),
          data: data.toString("base64")
        })
      );
      var dir = tempDir();
      var own = path.join(dir, "own");
      fs.mkdirSync(own);
      var serveId = new Array(33).join("a");
      var name = new Array(33).join("b") + ".json";
      fs.writeFileSync(
        path.join(dir, name),
        JSON.stringify({
          v: 1,
          serveId: serveId,
          url: "http://10.0.0.2:4000/handoff/" + serveId,
          ack: "http://10.0.0.2:4000/handoff/" + serveId + "/ack",
          key: key.toString("hex")
        })
      );
      fs.writeFileSync(
        path.join(dir, "tizenshelf-handoff.json"),
        JSON.stringify({ v: 1, file: name })
      );
      var identity = require(path.join(service, "identity-store.js")).createIdentityStore({
        dir: own,
        sharedFile: path.join(dir, "none.json")
      });
      var posted = [];
      return require(path.join(service, "handoff.js"))
        .takeHandoff({
          dir: dir,
          identity: identity,
          get: function () {
            return Promise.resolve(sealed);
          },
          post: function (url, body) {
            posted.push(body);
            return Promise.resolve();
          }
        })
        .then(function (result) {
          if (result.state !== "ok") throw new Error(JSON.stringify(result));
          if (posted.length !== 1 || fs.readdirSync(dir).length !== 1)
            throw new Error("files or ack");
          if (!identity.loadIdentity()) throw new Error("not kept");
        });
    }
  ],
  [
    "store handoff, second exchange",
    function () {
      var crypto = require("crypto");
      var service = path.join(__dirname, "..", "packages", "store", "build", "service");
      var fixtures = path.join(__dirname, "..", "packages", "core", "test", "fixtures");
      var recorded = JSON.parse(
        fs.readFileSync(path.join(fixtures, "handoff-exchange.json"), "utf8")
      );
      var secretsOf = require("../packages/core/dist/handoff-exchange.js").exchangeSecrets;
      var installer = crypto.createECDH("prime256v1");
      installer.setPrivateKey(recorded.installer.private, "hex");
      var installerKey = new Buffer(recorded.installer.public, "hex");
      var known = new Buffer(recorded.store.public, "hex");
      var secrets = secretsOf(
        recorded.serveId,
        installer.computeSecret(known),
        installerKey,
        known
      );
      if (secrets.seal.toString("hex") !== recorded.seal || secrets.number !== recorded.number) {
        throw new Error("not the recorded exchange");
      }
      var dir = tempDir();
      var name = new Array(33).join("b") + ".json";
      fs.writeFileSync(
        path.join(dir, name),
        JSON.stringify({
          v: 2,
          serveId: recorded.serveId,
          url: "http://10.0.0.2:4000/handoff/" + recorded.serveId,
          commit: recorded.installer.commit
        })
      );
      fs.writeFileSync(
        path.join(dir, "tizenshelf-handoff.json"),
        JSON.stringify({ v: 1, file: name })
      );
      var shown = [];
      var kept = null;
      var number;
      var replies = [202, 200];
      return require(path.join(service, "handoff.js"))
        .takeHandoff({
          dir: dir,
          identity: {
            status: function () {
              return { present: false };
            },
            loadIdentity: function () {
              return null;
            },
            importFromHandoff: function (body, key) {
              kept = key;
            }
          },
          sleep: function () {
            return Promise.resolve();
          },
          compare: function (value) {
            shown.push(value);
          },
          request: function (method, url, body) {
            if (method === "GET") {
              return Promise.resolve({ status: replies.shift(), body: new Buffer("sealed") });
            }
            if (/ack$/.test(url)) return Promise.resolve({ status: 204, body: new Buffer("") });
            var pub = new Buffer(JSON.parse(body).pub, "hex");
            var agreed = secretsOf(
              recorded.serveId,
              installer.computeSecret(pub),
              installerKey,
              pub
            );
            number = agreed.number;
            secrets = agreed;
            return Promise.resolve({
              status: 200,
              body: new Buffer(JSON.stringify({ pub: recorded.installer.public }))
            });
          }
        })
        .then(function (result) {
          if (result.state !== "ok") throw new Error(JSON.stringify(result));
          if (shown[0] !== number || shown[shown.length - 1] !== null) throw new Error("number");
          if (!kept || !kept.equals(secrets.seal)) throw new Error("key");
        });
    }
  ],
  [
    "store service bundle",
    function () {
      // The esbuild bundle that ships (built by npm run build), not the tsc modules.
      var file = path.join(
        __dirname,
        "..",
        "packages",
        "store",
        "out",
        "widget",
        "service",
        "service.js"
      );
      if (!fs.existsSync(file)) throw new Error("build the widget first: " + file);
      var bundle = require(file);
      ["onStart", "onRequest", "onStop", "onExit"].forEach(function (name) {
        if (typeof bundle[name] !== "function") throw new Error("no " + name);
      });
      // Without a private data folder the service refuses to start, quietly.
      bundle.onStart();
      bundle.onRequest();
      bundle.onStop();
      var helper = require(path.join(path.dirname(file), "..", "helper", "service.js"));
      if (typeof helper.onStart !== "function" || typeof helper.createUpdater !== "function") {
        throw new Error("helper bundle");
      }
    }
  ]
];

function run(index) {
  if (index >= checks.length) return;
  var check = checks[index];
  var outcome;
  try {
    outcome = check[1]();
  } catch (error) {
    outcome = { then: null, error: error };
  }
  Promise.resolve(outcome && outcome.error ? Promise.reject(outcome.error) : outcome).then(
    function () {
      console.log("ok " + check[0]);
      run(index + 1);
    },
    function (error) {
      console.error("FAIL " + check[0] + ": " + (error && error.stack ? error.stack : error));
      process.exit(1);
    }
  );
}

run(0);
