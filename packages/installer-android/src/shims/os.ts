// SPDX-License-Identifier: GPL-3.0-only
// What the engine asks of the operating system: a temp folder name.

export function tmpdir(): string {
  return "/tmp";
}

export function networkInterfaces(): Record<string, never[]> {
  return {};
}

export default { tmpdir, networkInterfaces };
