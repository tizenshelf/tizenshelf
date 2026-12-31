import assert from "node:assert/strict";
import { createRequire } from "node:module";
import net from "node:net";
import test from "node:test";

const require = createRequire(import.meta.url);
const { sdb } = require("../dist/index.js");
// Port 1 is privileged: no test run can listen there, unlike a port freed a moment ago, which
// another run may take and never answer on.
const CLOSED_PORT = 1;
const { sdbShell, packageCommand, parsePackageOutput } = sdb;

const command = (name) => Buffer.from(name).readUInt32LE(0);
const CNXN = command("CNXN");
const OPEN = command("OPEN");
const OKAY = command("OKAY");
const WRTE = command("WRTE");
const CLSE = command("CLSE");

function packet(cmd, arg0, arg1, data = Buffer.alloc(0)) {
  const header = Buffer.alloc(24);
  header.writeUInt32LE(cmd, 0);
  header.writeUInt32LE(arg0, 4);
  header.writeUInt32LE(arg1, 8);
  header.writeUInt32LE(data.length, 12);
  header.writeUInt32LE(
    data.reduce((sum, byte) => (sum + byte) >>> 0, 0),
    16
  );
  header.writeUInt32LE((cmd ^ 0xffffffff) >>> 0, 20);
  return Buffer.concat([header, data]);
}

// A fake sdbd: answers CNXN, accepts one OPEN and replies with `chunks`.
// `holdOpen` keeps the connection open after the client hangs up; `resetOnClose` resets it when
// the client closes the stream.
function fakeSdbd({
  chunks = [],
  next = chunks,
  close = true,
  silent = false,
  holdOpen = false,
  resetOnClose = false
} = {}) {
  const seen = { opened: "", commands: 0, okays: 0, closes: 0 };
  const server = net.createServer({ allowHalfOpen: holdOpen }, (socket) => {
    let pending = Buffer.alloc(0);
    // The client may hang up on a misbehaving server mid-write.
    socket.on("error", () => {});
    socket.on("data", (data) => {
      pending = Buffer.concat([pending, data]);
      while (pending.length >= 24) {
        const length = pending.readUInt32LE(12);
        if (pending.length < 24 + length) return;
        const cmd = pending.readUInt32LE(0);
        const localId = pending.readUInt32LE(4);
        const body = pending.subarray(24, 24 + length);
        pending = pending.subarray(24 + length);
        if (silent) continue;
        if (cmd === CNXN) {
          socket.write(packet(CNXN, 0x01000000, 4096, Buffer.from("device::\0")));
        } else if (cmd === OPEN) {
          seen.opened = body.toString("utf8");
          seen.commands += 1;
          socket.write(packet(OKAY, 77, localId));
          (seen.commands === 1 ? chunks : next).forEach((chunk) =>
            socket.write(packet(WRTE, 77, localId, Buffer.from(chunk)))
          );
          if (close) socket.write(packet(CLSE, 77, localId));
        } else if (cmd === OKAY) {
          seen.okays += 1;
        } else if (cmd === CLSE) {
          seen.closes += 1;
          if (resetOnClose) socket.resetAndDestroy();
        }
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, seen }))
  );
}

function run(commandLine, options) {
  return sdbShell(commandLine, options).then(
    (output) => ({ error: null, output }),
    (error) => ({ error, output: error.output })
  );
}

test("runs a shell command", async () => {
  const sdbd = await fakeSdbd({ chunks: ["ABC123\n"] });
  const result = await run("0 getduid", { port: sdbd.port });
  sdbd.server.close();
  assert.equal(result.error, null);
  assert.equal(result.output, "ABC123\n");
  assert.equal(sdbd.seen.opened, "shell:0 getduid\0");
});

test("reports the output as it arrives, before the command ends", async () => {
  const sdbd = await fakeSdbd({ chunks: ["installing[10]\n", "installing[90]\n", "ok\n"] });
  const pieces = [];
  const result = await run("0 getduid", { port: sdbd.port, onOutput: (text) => pieces.push(text) });
  sdbd.server.close();
  assert.deepEqual(pieces, ["installing[10]\n", "installing[90]\n", "ok\n"]);
  assert.equal(result.output, pieces.join(""));
});

test("an output listener that throws does not end the command", async () => {
  const sdbd = await fakeSdbd({ chunks: ["a\n", "b\n"] });
  const result = await run("0 getduid", {
    port: sdbd.port,
    onOutput: () => {
      throw new Error("listener");
    }
  });
  sdbd.server.close();
  assert.equal(result.error, null);
  assert.equal(result.output, "a\nb\n");
});

test("acknowledges every WRTE", async () => {
  const sdbd = await fakeSdbd({ chunks: ["one ", "two ", "three"] });
  const result = await run("0 getduid", { port: sdbd.port });
  await new Promise((resolve) => setTimeout(resolve, 20));
  sdbd.server.close();
  assert.equal(result.output, "one two three");
  assert.equal(sdbd.seen.okays, 3);
});

test("unreachable", async () => {
  const port = CLOSED_PORT;
  const result = await run("0 getduid", { port });
  assert.equal(result.error.code, "SDB_UNREACHABLE");
});

test("timeout", async () => {
  const sdbd = await fakeSdbd({ silent: true });
  const result = await run("0 getduid", { port: sdbd.port, timeoutMs: 150 });
  sdbd.server.close();
  assert.equal(result.error.code, "SDB_TIMEOUT");
});

test("install resolves on spend time", async () => {
  const sdbd = await fakeSdbd({
    chunks: ["installing[100%]\n", "spend time for wascmd is [5123]ms\n"],
    close: false
  });
  const result = await run("0 vd_appinstall TsCoreTst1 /tmp/x.wgt", {
    port: sdbd.port,
    doneMarker: /spend time/
  });
  sdbd.server.close();
  assert.equal(result.error, null);
  assert.match(result.output, /spend time for wascmd/);
});

test("a connection reset before sdbd takes the command is retried", async () => {
  let connections = 0;
  const sdbd = await fakeSdbd({ chunks: ["ABC123\n"] });
  // A front that resets the first connection, as sdbd does while it is
  // still closing the previous session, then passes the rest through.
  const front = net.createServer((socket) => {
    connections += 1;
    if (connections === 1) {
      socket.resetAndDestroy();
      return;
    }
    const upstream = net.connect(sdbd.port, "127.0.0.1");
    socket.pipe(upstream).pipe(socket);
    socket.on("error", () => upstream.destroy());
    upstream.on("error", () => socket.destroy());
  });
  const port = await new Promise((resolve) =>
    front.listen(0, "127.0.0.1", () => resolve(front.address().port))
  );
  const result = await run("0 getduid", { port });
  front.close();
  sdbd.server.close();
  assert.equal(result.error, null);
  assert.equal(result.output, "ABC123\n");
  assert.equal(connections, 2);
});

test("a connection that sdbd never answers is given up, and the next one runs the command once", async () => {
  const sdbd = await fakeSdbd({ chunks: ["ABC123\n"] });
  const front = await resettingFront(sdbd, 1, (socket) => socket.resume());
  const started = Date.now();
  const result = await run("0 getduid", { port: front.port, timeoutMs: 180000 });
  front.close();
  sdbd.server.close();
  assert.equal(result.error, null);
  assert.equal(result.output, "ABC123\n");
  assert.equal(front.seen.connections, 2);
  assert.equal(sdbd.seen.commands, 1);
  assert.ok(Date.now() - started < 10000, "in seconds, not in the command's three minutes");
});

test("a TV that never answers fails within the caller's time", async () => {
  const sdbd = await fakeSdbd({ silent: true });
  const started = Date.now();
  const result = await run("0 getduid", { port: sdbd.port, timeoutMs: 2500, retryMaxMs: 10 });
  sdbd.server.close();
  assert.equal(result.error.code, "SDB_TIMEOUT");
  assert.ok(Date.now() - started < 4000);
});

test("connection closed before the command finished", async () => {
  const server = net.createServer((socket) => socket.destroy());
  const port = await new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(server.address().port))
  );
  const result = await run("0 getduid", { port });
  server.close();
  assert.equal(result.error.code, "SDB_CLOSED");
});

test("a package command cut short after sdbd took it says it was accepted", async () => {
  const sdbd = await fakeSdbd({ chunks: ["launch app TsCoreTst1.App\n"] });
  const result = await packageCommand("0 was_execute TsCoreTst1.App", { port: sdbd.port });
  sdbd.server.close();
  assert.equal(result.ok, false);
  assert.equal(result.accepted, true);
});

test("a package command waits for the end of a result line split over two packets", async () => {
  const sdbd = await fakeSdbd({
    chunks: ["install failed[118", ", -11], reason: Author certificate not match\n"],
    close: false
  });
  const result = await packageCommand("0 vd_appinstall TsCoreTst1 /tmp/x.wgt", { port: sdbd.port });
  sdbd.server.close();
  assert.equal(result.code, "INSTALL_REFUSED_AUTHOR");
});

test("an install that the TV did not begin is sent again after growing pauses", async () => {
  const install = async (line, next, pauses = [0, 30, 60]) => {
    const chunks = ["app_id[TsCoreTst1] install start\n", `app_id[TsCoreTst1] ${line}\n`];
    const sdbd = await fakeSdbd({ chunks, next: next ?? chunks });
    const command = "0 vd_appinstall TsCoreTst1 /tmp/x.wgt";
    const result = await packageCommand(command, { port: sdbd.port }, pauses);
    sdbd.server.close();
    return [result.code, sdbd.seen.commands];
  };
  const copyLost = "install failed[0, -12], reason: Check certificate error : ";
  // the row that a removal left behind when the power went
  const leftOver = "install failed[118, -22], reason: Security error: Invalid function parameter";
  for (const line of ["download failed[18]", copyLost, leftOver])
    assert.deepEqual(await install(line, ["spend time for wascmd is [900]ms\n"]), [null, 2], line);
  const start = Date.now();
  assert.deepEqual(await install("download failed[18]"), ["INSTALL_FAILED", 4]);
  assert.ok(Date.now() - start >= 85, "it waits between the tries");
  assert.deepEqual(await install(copyLost), ["INSTALL_REFUSED_CERT", 4]);
  // the package manager's own word on a certificate
  assert.deepEqual(await install("install failed[118, -12], reason: Check certificate error : "), [
    "INSTALL_REFUSED_CERT",
    1
  ]);
});

test("package command output is read like the installer reads it", () => {
  assert.deepEqual(parsePackageOutput("installing[50]\nspend time for wascmd is [5123]ms\n"), {
    ok: true,
    code: null,
    line: "",
    output: "installing[50]\nspend time for wascmd is [5123]ms\n",
    accepted: true
  });
  assert.equal(parsePackageOutput("install failed[118012]\n").code, "INSTALL_REFUSED_CERT");
  // An answer the TV ended before any result line says so: the install may still be running.
  assert.deepEqual(parsePackageOutput("installing[50]\n"), {
    ok: false,
    code: "INSTALL_FAILED",
    line: "no result from the TV",
    output: "installing[50]\n",
    accepted: true,
    noResult: true
  });
  assert.equal(parsePackageOutput("install failed[1]\n").noResult, undefined);
  // Wording of a Tizen 9 QN90C (2026) refusing an update from another author.
  assert.equal(
    parsePackageOutput(
      "app_id[TsCoreTst1] install failed[118, -11], reason: Author certificate not match :\n"
    ).code,
    "INSTALL_REFUSED_AUTHOR"
  );
  assert.equal(parsePackageOutput("install failed[118, -19]\n").code, "INSTALL_REFUSED_PLATFORM");
  // A config.xml the TV cannot read is not a certificate refusal (Tizen 10 emulator).
  assert.equal(
    parsePackageOutput(
      "app_id[TsFQVK73HQ] install failed[118, -4], reason: Load archive info fail :\n"
    ).code,
    "INSTALL_FAILED"
  );
  assert.equal(parsePackageOutput("download failed[16]\n").code, "INSTALL_STAGING_FAILED");
  assert.equal(parsePackageOutput("check certificate error\n").code, "INSTALL_REFUSED_CERT");
  assert.equal(parsePackageOutput("install failed[1]\n").code, "INSTALL_FAILED");
  assert.equal(parsePackageOutput("").code, "INSTALL_FAILED");
});

test("the author refusal of an install is told apart", () => {
  const result = parsePackageOutput(
    "install failed[118, -11], reason: Author certificate not match\n"
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, "INSTALL_REFUSED_AUTHOR");
});

test("a failed connection still resolves a package command, with the sdb code", async () => {
  const port = CLOSED_PORT;
  const result = await packageCommand("0 vd_appuninstall TsCoreTst1", { port });
  assert.equal(result.ok, false);
  assert.equal(result.code, "SDB_UNREACHABLE");
  assert.equal(result.accepted, false);
});

test("a packet longer than the negotiated maximum closes the connection", async () => {
  const sdbd = await fakeSdbd({ chunks: ["x".repeat(5000)], close: false });
  const result = await run("0 getduid", { port: sdbd.port });
  sdbd.server.close();
  assert.equal(result.error.code, "SDB_CLOSED");
});

test("output beyond one mebibyte closes the connection", async () => {
  const chunk = "y".repeat(4096);
  const sdbd = await fakeSdbd({ chunks: Array.from({ length: 300 }, () => chunk), close: false });
  const result = await run("0 getduid", { port: sdbd.port, timeoutMs: 5000 });
  sdbd.server.close();
  assert.equal(result.error.code, "SDB_CLOSED");
  assert.match(result.error.message, /too much output/);
});

test("tizen 5.0 names another certificate in its own words", () => {
  const line =
    "app_id[TsCoreTst1] install failed[118, -12], reason: Check certificate error : " +
    ":Package with the same id and different certificate has been already installed\n";
  assert.equal(parsePackageOutput(line).code, "INSTALL_REFUSED_AUTHOR");
});

test("only the failure line decides the refusal code", () => {
  const result = parsePackageOutput(
    "installing /tmp/author.wgt\ninstalling[50]\napp_id[TsCoreTst1] install failed[1]\n"
  );
  assert.equal(result.code, "INSTALL_FAILED");
  assert.equal(
    parsePackageOutput("author note\ninstall failed[118, -11], reason: x\n").code,
    "INSTALL_REFUSED_AUTHOR"
  );
});

test("isSafeShellToken accepts ids and paths, nothing a shell would act on", () => {
  for (const ok of ["0", "vd_appinstall", "TsCoreTst1", "/tmp/a-b.c_d/x.wgt"]) {
    assert.equal(sdb.isSafeShellToken(ok), true, ok);
  }
  for (const bad of ["", "a b", "a;b", "$(x)", "a'b", 'a"b', "a|b", "a&b", "a`b", "a\nb", "ä"]) {
    assert.equal(sdb.isSafeShellToken(bad), false, JSON.stringify(bad));
  }
});

test("a package command with an unsafe argument is refused before anything is sent", async () => {
  const sdbd = await fakeSdbd({ chunks: ["spend time\n"] });
  for (const command of [
    "0 vd_appinstall TsCoreTst1 /tmp/x.wgt; reboot",
    "0 vd_appuninstall $(id)",
    "0  vd_appuninstall x"
  ]) {
    await assert.rejects(packageCommand(command, { port: sdbd.port }), {
      code: "SDB_BAD_ARGUMENT"
    });
  }
  assert.equal(sdbd.seen.opened, "");
  sdbd.server.close();
});

// A front that resets the first `resets` connections, then passes the rest to a fake sdbd.
async function resettingFront(sdbd, resets, fault = (socket) => socket.resetAndDestroy()) {
  const seen = { connections: 0, open: 0, maxOpen: 0 };
  const front = net.createServer((socket) => {
    seen.connections += 1;
    seen.open += 1;
    seen.maxOpen = Math.max(seen.maxOpen, seen.open);
    socket.on("close", () => (seen.open -= 1));
    socket.on("error", () => {});
    if (seen.connections <= resets) {
      fault(socket);
      return;
    }
    const upstream = net.connect(sdbd.port, "127.0.0.1");
    socket.pipe(upstream).pipe(socket);
    socket.on("error", () => upstream.destroy());
    upstream.on("error", () => socket.destroy());
  });
  const port = await new Promise((resolve) =>
    front.listen(0, "127.0.0.1", () => resolve(front.address().port))
  );
  return { seen, port, close: () => front.close() };
}

test("a session sdbd resets is tried again up to five times, with a pause", async () => {
  const sdbd = await fakeSdbd({ chunks: ["ok\n"] });
  const front = await resettingFront(sdbd, 4);
  const started = Date.now();
  const result = await run("0 getduid", { port: front.port, retryMinMs: 5, retryMaxMs: 20 });
  front.close();
  sdbd.server.close();
  assert.equal(result.error, null);
  assert.equal(result.output, "ok\n");
  assert.equal(front.seen.connections, 5);
  assert.ok(Date.now() - started >= 10, "it paused between attempts");
  // A fifth reset is the last: the error is reported.
  const sdbd2 = await fakeSdbd({ chunks: ["ok\n"] });
  const front2 = await resettingFront(sdbd2, 5);
  const failed = await run("0 getduid", { port: front2.port, retryMinMs: 1, retryMaxMs: 2 });
  front2.close();
  sdbd2.server.close();
  assert.equal(failed.error.code, "SDB_CLOSED");
  assert.equal(front2.seen.connections, 5);
  // A caller that asks for one attempt gets the first reset as the answer.
  const sdbd3 = await fakeSdbd({ chunks: ["ok\n"] });
  const front3 = await resettingFront(sdbd3, 1);
  const once = await run("0 getduid", { port: front3.port, attempts: 1 });
  front3.close();
  sdbd3.server.close();
  assert.equal(once.error.code, "SDB_CLOSED");
  assert.equal(front3.seen.connections, 1);
});

test("a session that already produced output or was accepted is never sent again", async () => {
  const sdbd = await fakeSdbd({ chunks: ["half\n"], close: false });
  let connections = 0;
  const front = net.createServer((socket) => {
    connections += 1;
    const upstream = net.connect(sdbd.port, "127.0.0.1");
    socket.pipe(upstream);
    let said = false;
    upstream.on("data", (data) => {
      socket.write(data);
      if (data.includes("half")) said = true;
    });
    // sdbd goes away after it has said something and the client has answered it: not a moment
    // after the handshake, where a slow client has sent no command yet and rightly tries again.
    socket.on("data", () => {
      if (said) socket.destroy();
    });
    socket.on("close", () => upstream.destroy());
    socket.on("error", () => upstream.destroy());
    upstream.on("error", () => {});
  });
  const port = await new Promise((resolve) =>
    front.listen(0, "127.0.0.1", () => resolve(front.address().port))
  );
  const result = await run("0 getduid", { port, retryMinMs: 1, retryMaxMs: 2 });
  front.close();
  sdbd.server.close();
  assert.equal(result.error.code, "SDB_CLOSED");
  assert.equal(connections, 1);
});

test("one process never has two sessions open at once", async () => {
  const sdbd = await fakeSdbd({ chunks: ["a\n"] });
  const front = await resettingFront(sdbd, 0);
  const results = await Promise.all([1, 2, 3].map(() => run("0 getduid", { port: front.port })));
  front.close();
  sdbd.server.close();
  assert.deepEqual(
    results.map((r) => r.output),
    ["a\n", "a\n", "a\n"]
  );
  assert.equal(front.seen.maxOpen, 1);
  assert.equal(front.seen.connections, 3);
});

test("a TV that keeps the connection open after the command still gives the output", async () => {
  const sdbd = await fakeSdbd({ chunks: ["ABC123\n"], holdOpen: true });
  const started = Date.now();
  const result = await run("0 getduid", { port: sdbd.port });
  sdbd.server.close();
  assert.equal(result.error, null);
  assert.equal(result.output, "ABC123\n");
  // The client waits a moment for sdbd to close, then closes the socket itself.
  assert.ok(Date.now() - started >= 900);
  assert.equal(sdbd.seen.closes, 1);
});

test("a reset after the command finished does not turn its output into an error", async () => {
  const sdbd = await fakeSdbd({ chunks: ["ABC123\n"], resetOnClose: true });
  const result = await run("0 getduid", { port: sdbd.port });
  sdbd.server.close();
  assert.equal(result.error, null);
  assert.equal(result.output, "ABC123\n");
});

test("without options the TV's own sdbd is used: 127.0.0.1 port 26101", async (t) => {
  const seen = [];
  t.mock.method(net, "connect", (options) => {
    seen.push(options);
    const socket = new net.Socket();
    setImmediate(() =>
      socket.emit("error", Object.assign(new Error("refused"), { code: "ECONNREFUSED" }))
    );
    return socket;
  });
  assert.equal((await run("0 getduid")).error.code, "SDB_UNREACHABLE");
  const result = await packageCommand("0 was_execute TsCoreTst1.App");
  assert.equal(result.ok, false);
  assert.equal(result.accepted, false);
  assert.deepEqual(seen, [
    { host: "127.0.0.1", port: 26101 },
    { host: "127.0.0.1", port: 26101 }
  ]);
});

test("the removal of a native app ends with its own words, and its silence is no answer", async () => {
  const removal = async (...chunks) => {
    const sdbd = await fakeSdbd({ chunks });
    const result = await packageCommand("0 appuninstall org.example.quiz", { port: sdbd.port });
    sdbd.server.close();
    return result;
  };
  assert.equal((await removal("uninstall completed\n")).ok, true);
  assert.equal((await removal("key[start] val[uninstall]\nkey[end] val[", "ok]\n")).ok, true);
  const failed = await removal("key[end] val[fail]\n");
  assert.deepEqual([failed.ok, failed.noResult], [false, undefined]);
  assert.equal(sdb.uncertain(await removal("key[start] val[uninstall]\n")), true);
});
