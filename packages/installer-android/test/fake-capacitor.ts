// SPDX-License-Identifier: GPL-3.0-only
// Capacitor's plugin lookup for the end-to-end test: each plugin is an object the test provides.
export interface PluginListenerHandle {
  remove(): Promise<void>;
}

declare const plugins: Record<string, unknown>;

export function registerPlugin<T>(name: string): T {
  return plugins[name] as T;
}
