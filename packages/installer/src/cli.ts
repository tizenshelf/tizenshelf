// SPDX-License-Identifier: GPL-3.0-only
// The entry of the single executable and of `node build/cli.js`.

import { main } from "./main";

main(process.argv.slice(2)).then(
  function (code) {
    process.exit(code);
  },
  function (error: unknown) {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exit(1);
  }
);
