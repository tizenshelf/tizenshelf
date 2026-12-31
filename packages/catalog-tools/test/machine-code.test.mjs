import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { elf } from "../../core/test/tpk-helper.mjs";
import { tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { readMachineCode } = require("../dist/machine-code.js");
const { readPackageDir } = require("../dist/index.js");

function packageOf(files) {
  const dir = tempDir();
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), data);
  }
  return dir;
}
const read = (dir, run) => readMachineCode(readPackageDir(dir), dir, run);
const said = ({ findings }) => findings.map(({ rule, file, excerpt }) => [rule, file, excerpt]);

// What `readelf -W -D -d -s` prints of a library without section headers.
const TABLE = `
Dynamic section at offset 0xf0 contains 9 entries:
  Tag        Type                         Name/Value
 0x00000001 (NEEDED)                     Shared library: [libc.so.6]

Symbol table for image contains 5 entries:
   Num:    Value  Size Type    Bind   Vis      Ndx Name
     0: 00000000     0 NOTYPE  LOCAL  DEFAULT  UND 
     1: 00000000     0 FUNC    GLOBAL DEFAULT  UND execlp@GLIBC_2.4 (2)
     2: 00000000     0 FUNC    GLOBAL DEFAULT  UND listen@GLIBC_2.4 (2)
     3: 00000000     0 FUNC    GLOBAL DEFAULT  UND dlopen
     4: 000012a5    72 FUNC    GLOBAL DEFAULT   11 system
`;

test("a library: what it takes from the TV, and the hosts and folders it names", () => {
  const dir = packageOf({ "lib/libcore.so": elf(), "res/readme.txt": "execlp" });
  const result = read(dir, (tool) =>
    tool === "readelf"
      ? TABLE
      : "xx https://api.example.com/v1\n/opt/usr/home/owner/share\n/dev/urandom\n/proc/self/maps\n" +
        "/tmp/%s.sock\n/tmp/%s.sock\nnot/tmp/this\n/home/runner/work/app/Main.cs\n"
  );
  assert.deepEqual(result.hosts, ["api.example.com"]);
  // (`system` is the library's own function here, not the TV's)
  assert.deepEqual(said(result), [
    ["native-import", "lib/libcore.so", "libc.so.6"],
    ["starts-programs", "lib/libcore.so", "execlp"],
    ["loads-code", "lib/libcore.so", "dlopen"],
    ["opens-port", "lib/libcore.so", "listen"],
    ["outside-folder", "lib/libcore.so", "/opt/usr/home/owner/share"],
    ["outside-folder", "lib/libcore.so", "/tmp/%s.sock"]
  ]);
});

test("code that cannot be read is a finding, never silence", () => {
  const dir = packageOf({ "bin/App.dll": "MZ", "lib/libcore.so": elf() });
  const failing = read(dir, () => {
    throw Object.assign(new Error("spawn ENOENT"), { stderr: "" });
  });
  assert.deepEqual(said(failing), [
    ["unreadable-code", "lib/libcore.so", "spawn ENOENT"],
    ["unreadable-code", "bin/App.dll", "spawn ENOENT"]
  ]);
  const silent = read(dir, () => "");
  assert.deepEqual(said(silent), [
    ["unreadable-code", "lib/libcore.so", "it names no function that it uses"],
    ["unreadable-code", "bin/App.dll", "PowerShell did not read every .NET file"]
  ]);
});

test("a .NET file under another name is read too, and its name is a finding", () => {
  const program = Buffer.alloc(132);
  program.write("MZ");
  program.writeUInt32LE(128, 60);
  program.write("PE\0\0", 128);
  const dir = packageOf({
    "bin/App.dll": program,
    "res/data.bin": program,
    "res/note.txt": Buffer.from("MZ".padEnd(200, "."))
  });
  const result = read(dir, (tool, _args, env) =>
    tool === "strings"
      ? ""
      : env.DLLS.split("\n")
          .map((file) => {
            const calls = file.endsWith("data.bin") ? ["System.Diagnostics.Process::Start"] : [];
            return JSON.stringify({ file, imports: [], calls, problem: null });
          })
          .join("\n")
  );
  assert.deepEqual(said(result), [
    ["hidden-code", "res/data.bin", "res/data.bin"],
    ["starts-programs", "res/data.bin", "System.Diagnostics.Process::Start"]
  ]);
});

test("readelf itself reads a program's functions", () => {
  const dir = packageOf({ "bin/env": readFileSync("/usr/bin/env") });
  assert.ok(
    said(read(dir)).some(([rule, , name]) => rule === "starts-programs" && name === "execvp")
  );
});

function hasPowerShell() {
  try {
    execFileSync("pwsh", ["-NoProfile", "-Command", "1"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

test(
  "a .dll: its native functions, the .NET ones that matter and its addresses",
  { skip: hasPowerShell() ? false : "no PowerShell here" },
  () => {
    const dir = packageOf({ "bin/Broken.dll": "MZ and nothing else" });
    const code = `using System.Runtime.InteropServices;
      public class App {
        [DllImport("libc.so.6")] static extern int popen(string a, string b);
        public static void Run() {
          popen("https://dll.example.com/x", "r");
          System.Diagnostics.Process.Start("/usr/bin/id");
          new System.Net.Sockets.TcpListener(System.Net.IPAddress.Any, 80).Start();
        }
      }`;
    execFileSync(
      "pwsh",
      ["-NoProfile", "-Command", "Add-Type $env:CODE -OutputAssembly $env:DLL"],
      {
        env: { ...process.env, CODE: code, DLL: path.join(dir, "bin/App.dll") }
      }
    );
    const result = read(dir);
    assert.deepEqual(result.hosts, ["dll.example.com"]);
    const app = said(result).filter(([, file]) => file === "bin/App.dll");
    assert.deepEqual(
      app.map(([rule, , what]) => [rule, what]),
      [
        ["native-import", "libc.so.6 popen"],
        ["starts-programs", "libc.so.6 popen"],
        ["starts-programs", "System.Diagnostics.Process::Start"],
        ["opens-port", "System.Net.Sockets.TcpListener::.ctor"],
        ["outside-folder", "/usr/bin/id"]
      ]
    );
    assert.deepEqual(
      said(result)
        .filter(([, file]) => file !== "bin/App.dll")
        .map(([rule, file]) => [rule, file]),
      [["unreadable-code", "bin/Broken.dll"]]
    );
  }
);
