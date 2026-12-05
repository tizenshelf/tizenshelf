// SPDX-License-Identifier: GPL-3.0-only
// The page asks for its service at the TV's fixed address, 127.0.0.1:2790. A check's fake service
// listens on a port the system picks, so two checks on one machine never fight for 2790; the
// browser sends the page's requests to it. The page keeps the address it has on a TV, so its
// content security policy is checked as there.

export const SERVICE_URL = /^http:\/\/(127\.0\.0\.1|localhost):2790\//;

/** Sends every request for the service, from pages of `target` (a context or a page), to `port`. */
export function routeService(target, port) {
  return target.route(SERVICE_URL, (route) =>
    route.continue({
      url: route
        .request()
        .url()
        .replace(/:\/\/[^/]+/, "://127.0.0.1:" + port)
    })
  );
}

/** Starts `server` on a free port of 127.0.0.1 and returns the port. */
export function listenFree(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}
