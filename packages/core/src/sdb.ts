// Runs one shell command on the TV's own sdbd (127.0.0.1:26101) over the ADB wire format.
// Ported from the NuvioTVSmart fork (GPL-3.0).

// sdbd accepts the connection when Developer Mode is on with Host PC IP
// 127.0.0.1. It speaks the ADB wire format: 24-byte little-endian headers
// (command, arg0, arg1, data length, byte-sum checksum, command ^ 0xffffffff)
// and the CNXN/OPEN/OKAY/WRTE/CLSE exchange. Version 0x01000000, max data
// 4096 and the "host::" banner are the values TizenBrew Installer uses
// through adbhost 0.0.2.

import * as net from "net";
import * as buffers from "./buffers";
import { CodedError, codedError } from "./errors";

export interface SdbOptions {
  host?: string;
  port?: number;
  timeoutMs?: number;
  /** For commands that keep the stream open after they finish. */
  doneMarker?: RegExp;
  /** Shortest and longest pause between attempts of a session sdbd reset; 250 ms and 3 s by default. */
  retryMinMs?: number;
  retryMaxMs?: number;
  /** How many sessions a reset may cost before the call fails; 5 by default. */
  attempts?: number;
  /** Called with each piece of output as it arrives (install progress). */
  onOutput?: (text: string) => void;
}

export interface PackageResult {
  ok: boolean;
  code: string | null;
  line: string;
  output: string;
  /** Whether sdbd took the command, even if the answer was cut short. */
  accepted: boolean;
  /** Set when the TV ended the answer without a result line: the command may still be running. */
  noResult?: true;
}

/**
 * The TV took the package and gave no verdict: a timeout, a dropped link, or an answer it ended
 * before the result line.
 */
export function uncertain(result: PackageResult): boolean {
  return (
    result.accepted &&
    (result.code === "SDB_TIMEOUT" || result.code === "SDB_CLOSED" || result.noResult === true)
  );
}

interface SessionResult {
  error: CodedError | null;
  output: string;
  accepted: boolean;
}

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 26101;
const DEFAULT_TIMEOUT_MS = 60000;
const ADB_VERSION = 0x01000000;
const ADB_MAX_DATA = 4096;
const LOCAL_ID = 1;
// A shell command prints a line or two; this bounds what a bad listener can make us hold.
const MAX_OUTPUT_BYTES = 1024 * 1024;

function commandCode(name: string): number {
  return (
    (name.charCodeAt(0) |
      (name.charCodeAt(1) << 8) |
      (name.charCodeAt(2) << 16) |
      (name.charCodeAt(3) << 24)) >>>
    0
  );
}

const CNXN = commandCode("CNXN");
const OPEN = commandCode("OPEN");
const OKAY = commandCode("OKAY");
const WRTE = commandCode("WRTE");
const CLSE = commandCode("CLSE");

function nulTerminated(text: string): Buffer {
  return Buffer.concat([buffers.fromString(text), buffers.fromBytes([0])]);
}

function encodePacket(command: number, arg0: number, arg1: number, data?: Buffer): Buffer {
  const body: Buffer = data || buffers.alloc(0);
  const header = buffers.alloc(24);
  let checksum = 0;
  for (let i = 0; i < body.length; i += 1) checksum = (checksum + body[i]) >>> 0;
  header.writeUInt32LE(command, 0);
  header.writeUInt32LE(arg0 >>> 0, 4);
  header.writeUInt32LE(arg1 >>> 0, 8);
  header.writeUInt32LE(body.length, 12);
  header.writeUInt32LE(checksum, 16);
  header.writeUInt32LE((command ^ 0xffffffff) >>> 0, 20);
  return Buffer.concat([header, body]);
}

// sdbd serves one session at a time and resets a connection that arrives while
// it is busy or still closing the previous one. One process therefore never
// opens two sessions at once (the queue below), and a session that was reset
// before sdbd took the command, or sent anything, is tried again after a
// jittered pause that grows from 250 ms to 3 s. A command sdbd accepted, or
// that has produced output, is never sent twice.
const RETRY_ATTEMPTS = 5;
const RETRY_MIN_MS = 250;
const RETRY_MAX_MS = 3000;
// sdbd answers the greeting (CNXN) within milliseconds, or never: on Tizen 4.0 a connection made
// right after another one now and then stays open and silent for good, and the next one works. No
// command was sent by then, so a silent connection is given up and made again. The wait doubles,
// for a TV that is only slow, and is part of the caller's time.
const GREETING_MS = 2000;
/** The code of a connection given up like that. A caller never sees it: another attempt follows. */
export const SILENT = "SDB_SILENT";
// How long a finished session may take to close before the caller goes on.
const CLOSE_WAIT_MS = 1000;

/** How long the connection of this `attempt` may stay silent; the last one gets all the time left. */
export function greetingMs(attempt: number, attempts: number, leftMs: number): number {
  return attempt < attempts ? Math.min(leftMs, GREETING_MS * Math.pow(2, attempt - 1)) : leftMs;
}

// One connection running one command. Resolves, never rejects; `accepted`
// tells whether sdbd took the command.
function runSession(
  command: string,
  settings: SdbOptions,
  timeoutMs: number,
  silentMs: number
): Promise<SessionResult> {
  return new Promise<SessionResult>(function (resolve) {
    let output = "";
    let remoteId = 0;
    let pending: Buffer = buffers.alloc(0);
    let finished = false;
    let called = false;
    let result: { error: CodedError | null; accepted: boolean } | null = null;
    let closeTimer: ReturnType<typeof setTimeout> | null = null;
    const socket = net.connect({
      host: settings.host || DEFAULT_HOST,
      port: settings.port || DEFAULT_PORT
    });

    function report(): void {
      if (called || !result) return;
      called = true;
      if (closeTimer) clearTimeout(closeTimer);
      resolve({ error: result.error, output: output, accepted: result.accepted });
    }

    const timer = setTimeout(function () {
      finish(codedError("SDB_TIMEOUT", "The TV did not finish the command in time"));
    }, timeoutMs);
    const greetingTimer =
      silentMs < timeoutMs
        ? setTimeout(function () {
            finish(codedError(SILENT, "The TV's sdbd did not answer the connection"));
          }, silentMs)
        : undefined;

    function finish(error: CodedError | null): void {
      finished = true;
      clearTimeout(timer);
      clearTimeout(greetingTimer);
      socket.removeAllListeners("data");
      result = { error: error, accepted: remoteId !== 0 };
      if (error) {
        socket.destroy();
        report();
        return;
      }
      // Close the way sdbd expects, and let it finish before the next command.
      if (remoteId) socket.write(encodePacket(CLSE, LOCAL_ID, remoteId));
      socket.end();
      closeTimer = setTimeout(function () {
        socket.destroy();
        report();
      }, CLOSE_WAIT_MS);
    }

    function onPacket(type: number, arg0: number, data: Buffer): void {
      if (type === CNXN) {
        clearTimeout(greetingTimer);
        socket.write(encodePacket(OPEN, LOCAL_ID, 0, nulTerminated("shell:" + command)));
      } else if (type === OKAY) {
        remoteId = arg0;
      } else if (type === WRTE) {
        remoteId = arg0;
        const text = data.toString("utf8");
        output += text;
        if (settings.onOutput) {
          try {
            settings.onOutput(text);
          } catch {
            // A listener that throws must not end the session (or the process, from a socket handler).
          }
        }
        if (output.length > MAX_OUTPUT_BYTES) {
          finish(codedError("SDB_CLOSED", "The TV's sdbd sent too much output"));
          return;
        }
        socket.write(encodePacket(OKAY, LOCAL_ID, remoteId));
        if (settings.doneMarker?.test(output)) finish(null);
      } else if (type === CLSE) {
        finish(null);
      }
    }

    socket.on("connect", function () {
      socket.write(encodePacket(CNXN, ADB_VERSION, ADB_MAX_DATA, nulTerminated("host::")));
    });
    socket.on("data", function (chunk: Buffer) {
      pending = Buffer.concat([pending, chunk]);
      while (!finished && pending.length >= 24) {
        const length = pending.readUInt32LE(12);
        // The host announced ADB_MAX_DATA; a longer packet is not from a real sdbd.
        if (length > ADB_MAX_DATA) {
          finish(codedError("SDB_CLOSED", "The TV's sdbd sent an oversized packet"));
          return;
        }
        if (pending.length < 24 + length) return;
        const packetCommand = pending.readUInt32LE(0);
        const arg0 = pending.readUInt32LE(4);
        const data = pending.slice(24, 24 + length);
        pending = pending.slice(24 + length);
        onPacket(packetCommand, arg0, data);
      }
    });
    socket.on("error", function (error: NodeJS.ErrnoException) {
      if (finished) return;
      const refused = error.code === "ECONNREFUSED" || error.code === "EHOSTUNREACH";
      finish(
        codedError(
          refused ? "SDB_UNREACHABLE" : "SDB_CLOSED",
          refused
            ? "The TV's sdbd is not reachable on this TV"
            : "The connection to the TV's sdbd failed: " + error.message
        )
      );
    });
    socket.on("close", function () {
      if (finished) {
        report();
        return;
      }
      finish(codedError("SDB_CLOSED", "The TV's sdbd closed the connection"));
    });
  });
}

/**
 * Runs `command` through sdbd's shell service and resolves with its output.
 * Rejects with `code` SDB_TIMEOUT, SDB_UNREACHABLE or SDB_CLOSED; the error
 * also carries `accepted`, whether sdbd took the command before it failed.
 * A reset before sdbd took the command is retried, and so is a connection that stays silent.
 */
export function sdbShell(command: string, options?: SdbOptions): Promise<string> {
  return shellSession(command, options).then(function (result) {
    if (result.error) {
      (result.error as CodedError & { accepted: boolean; output: string }).accepted =
        result.accepted;
      (result.error as CodedError & { accepted: boolean; output: string }).output = result.output;
      throw result.error;
    }
    return result.output;
  });
}

/**
 * The command that starts `appId` with DevTools. Tizen 3.0's sdbd starts nothing, and says nothing,
 * without a last argument (a wait it then ignores); later ones refuse it.
 */
export function debugCommand(appId: string, platformVersion: string | null): string {
  return "0 debug " + appId + (platformVersion?.startsWith("3.") ? " 0" : "");
}

// The one session this process has open or waiting for its turn.
let sessions: Promise<unknown> = Promise.resolve();

function backoff(attempt: number, settings: SdbOptions): number {
  const min = settings.retryMinMs ?? RETRY_MIN_MS;
  const max = settings.retryMaxMs ?? RETRY_MAX_MS;
  const ceiling = Math.min(max, min * Math.pow(2, attempt - 1));
  // Between half and all of the ceiling, so two clients that collided do not collide again.
  return Math.round(ceiling * (0.5 + Math.random() / 2));
}

function shellSession(command: string, options?: SdbOptions): Promise<SessionResult> {
  const settings = options || {};
  const attempts = settings.attempts ?? RETRY_ATTEMPTS;
  function run(attempt: number, leftMs: number): Promise<SessionResult> {
    const silentMs = greetingMs(attempt, attempts, leftMs);
    return runSession(command, settings, leftMs, silentMs).then(function (result) {
      const silent = result.error?.code === SILENT;
      // Reset before sdbd accepted anything and before any output: safe to send again.
      const reset =
        result.error?.code === "SDB_CLOSED" &&
        !result.accepted &&
        result.output === "" &&
        attempt < attempts;
      if (!silent && !reset) return result;
      return new Promise<void>(function (resolve) {
        setTimeout(
          function () {
            resolve();
          },
          backoff(attempt, settings)
        );
      }).then(function () {
        return run(attempt + 1, silent ? leftMs - silentMs : leftMs);
      });
    });
  }
  const turn = sessions.then(function () {
    return run(1, settings.timeoutMs || DEFAULT_TIMEOUT_MS);
  });
  sessions = turn.then(noop, noop);
  return turn;
}

function noop(): void {
  // The queue goes on whatever one session did.
}

// vd_appinstall and vd_appuninstall end with one of these lines; the
// patterns and codes are the ones NuvioTVSmart-Installer reads.
const PACKAGE_COMMAND_DONE =
  /spend time|install failed|uninstall failed|download failed|check certificate error|invalid certificate chain/i;
// The result line in full: sdbd can split it over two WRTE packets, and the
// code after "install failed" is in its second half.
function lineOf(done: RegExp): RegExp {
  return new RegExp("(?:" + done.source + ")[^\\n]*\\n", "i");
}
// `vd_appuninstall` does not know a native app. `appuninstall` does, and ends in its own words:
// "uninstall completed" on some TVs, "key[end] val[ok]" on others.
const NATIVE_REMOVAL = "0 appuninstall ";
const NATIVE_REMOVAL_DONE = /uninstall completed|uninstall failed|key\[end\] val\[\w+\]/i;
// Before the TV's package manager sees a package, its installer makes a folder and copies the file,
// each in a child process, and now and then it misses the end of one ("waitpid() failed" in the log
// of Tizen 5.0 and 5.5: up to 6 of 25 installs). It then answers one of these, the second as if the
// certificate were wrong. Nothing on the TV has changed, and the same command works.
// A power cut in a removal leaves the app's row in the security database of Tizen 10: "install
// failed[118, -22]" is the answer that also clears it, and the same command works then.
const NOT_BEGUN =
  /download failed\s*\[\s*18\s*\]|install failed\s*\[\s*(?:0\s*,\s*-12|118\s*,\s*-22)\s*\]/i;
// Then the command is sent again after each of these pauses. A TV that is busy, as after an app was
// closed, loses most of these steps for about a second: four tries at once were all lost in it.
const TRY_AGAIN_MS = [0, 250, 500, 1000, 2000, 4000];
const FAILED_LINE =
  /val\[fail\]|install failed|uninstall failed|download failed|check certificate error|invalid certificate chain|error/i;

export function parsePackageOutput(
  output: string,
  done: RegExp = PACKAGE_COMMAND_DONE
): PackageResult {
  const text = output;
  const failedLine = text
    .split(/\r?\n/)
    .map(function (line: string) {
      return line.trim();
    })
    .find(function (line: string) {
      return FAILED_LINE.test(line);
    });
  if (!failedLine) {
    return done.test(text)
      ? { ok: true, code: null, line: "", output: text, accepted: true }
      : {
          ok: false,
          code: "INSTALL_FAILED",
          line: "no result from the TV",
          output: text,
          accepted: true,
          noResult: true
        };
  }
  // Only the failure line decides: a package path elsewhere in the output
  // (say /tmp/author.wgt) must not turn a failure into a certificate refusal.
  let code = "INSTALL_FAILED";
  // "install failed[118, -11], reason: Author certificate not match": the
  // update is signed by another author than the installed app. Tizen 5.0 says it with -12, the
  // number of an untrusted root: "Package with the same id and different certificate has been
  // already installed".
  if (
    /author certificate not match|same id and different certificate|install failed\s*\[\s*118\s*,\s*-11\s*\]/i.test(
      failedLine
    )
  ) {
    code = "INSTALL_REFUSED_AUTHOR";
  } else if (/install failed\s*\[\s*(?:118019|118\s*,\s*-?19)\s*\]/i.test(failedLine)) {
    code = "INSTALL_REFUSED_PLATFORM";
  } else if (
    // Certificate refusals seen on TVs and the emulator: -2 certificate format, -3 chain,
    // -12 untrusted root. Other 118 codes, such as -4 for an unreadable config.xml, are not.
    /install failed\s*\[\s*(?:118012|118\s*,\s*-?(?:2|3|12))\s*\]/i.test(failedLine) ||
    /check certificate error|invalid certificate chain|author/i.test(failedLine)
  ) {
    code = "INSTALL_REFUSED_CERT";
  } else if (/download failed\s*\[\s*16\s*\]/i.test(failedLine)) {
    code = "INSTALL_STAGING_FAILED";
  }
  return { ok: false, code: code, line: failedLine, output: text, accepted: true };
}

/** Whether a package id, path or command word is made only of `A-Za-z0-9._/-`. */
export function isSafeShellToken(value: string): boolean {
  return /^[A-Za-z0-9._/-]+$/.test(value);
}

/**
 * Runs vd_appinstall, vd_appuninstall or was_execute and reads the result
 * line. A connection failure resolves as `ok: false` with the sdb error code;
 * only an argument that is not a plain token (see `isSafeShellToken`) rejects,
 * with `SDB_BAD_ARGUMENT`, before anything is sent. `tryAgainMs`: the pauses before a command that the
 * TV did not begin is sent again.
 */
export function packageCommand(
  command: string,
  options?: SdbOptions,
  tryAgainMs = TRY_AGAIN_MS
): Promise<PackageResult> {
  // The command is sent to a shell: ids and paths from a catalog must not carry
  // quotes, spaces or operators.
  const unsafe = command.split(" ").filter(function (token) {
    return !isSafeShellToken(token);
  });
  if (unsafe.length) {
    return Promise.reject(
      codedError("SDB_BAD_ARGUMENT", "The command has an argument that is not a plain token")
    );
  }
  const settings: SdbOptions = {};
  const given = (options || {}) as Record<string, unknown>;
  const target = settings as Record<string, unknown>;
  Object.keys(given).forEach(function (key) {
    target[key] = given[key];
  });
  const done = command.startsWith(NATIVE_REMOVAL) ? NATIVE_REMOVAL_DONE : PACKAGE_COMMAND_DONE;
  settings.doneMarker = lineOf(done);
  const run = function (tried: number): Promise<PackageResult> {
    return shellSession(command, settings).then(function (result) {
      if (result.error) {
        return {
          ok: false,
          code: result.error.code,
          line: result.error.message,
          output: result.output,
          accepted: result.accepted
        };
      }
      const parsed = parsePackageOutput(result.output, done);
      parsed.output = result.output;
      if (parsed.ok || tried === tryAgainMs.length || !NOT_BEGUN.test(parsed.line)) return parsed;
      return new Promise<PackageResult>(function (resolve) {
        setTimeout(function () {
          resolve(run(tried + 1));
        }, tryAgainMs[tried]);
      });
    });
  };
  return run(0);
}
