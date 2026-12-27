// SPDX-License-Identifier: GPL-3.0-only
// The root certificates a program brings, for servers whose root is newer than the TV's Node.

import * as tls from "tls";

type Settings = Pick<tls.ConnectionOptions, "ca" | "secureContext" | "checkServerIdentity">;

export interface Roots {
  /** What an https request takes to know them; undefined while Node's own list does the work. */
  settings(): Settings | undefined;
  /** Node's own list does not know a server: from now on both lists together check them all. */
  use(): void;
}

// Node 4 refuses a certificate without a subject, although its alternative names say whose it is.
// With an empty subject put in, Node's own check reads them.
function checkName(host: string, cert: tls.PeerCertificate): Error | undefined {
  const subject = cert.subject as tls.Certificate | undefined;
  const unnamed = !subject && cert.subjectaltname;
  return tls.checkServerIdentity(
    host,
    unnamed ? { ...cert, subject: { CN: "" } as tls.Certificate } : cert
  );
}

/**
 * `read` gives the certificates (PEM), one in each string: Node 4 reads only the first of a string.
 *
 * They wait until a server needs them, and are read once: that stops a TV for about half a second.
 * `node4` is for the Node with a list from 2016, which knows few servers. There they go with each
 * request, from the first: its `tls.connect` does not take a context made before.
 */
export function createRoots(read: () => string[], node4: boolean): Roots {
  let settings: Settings | undefined;
  const use = function (): void {
    if (settings) return;
    const brought = read();
    if (node4) {
      if (brought.length) settings = { ca: brought, checkServerIdentity: checkName };
      return;
    }
    // (Node's list has a name from 12.3 on)
    const own = (tls.rootCertificates as readonly string[] | undefined) ?? [];
    const added = own.filter(function (root) {
      return !brought.includes(root);
    });
    settings = { secureContext: tls.createSecureContext({ ca: brought.concat(added) }) };
  };
  if (node4) use();
  return {
    settings: function () {
      return settings;
    },
    use: use
  };
}
