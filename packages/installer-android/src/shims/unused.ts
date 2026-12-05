// SPDX-License-Identifier: GPL-3.0-only
// A module the page never calls but some imported file names (http servers, UDP, TLS).

const unused = new Proxy(
  {},
  {
    get: function (_target, name) {
      if (name === "__esModule") return false;
      return function () {
        throw new Error("This needs the desktop installer");
      };
    }
  }
);

export default unused;
