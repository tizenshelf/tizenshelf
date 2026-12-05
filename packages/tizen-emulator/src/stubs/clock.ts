// SPDX-License-Identifier: GPL-3.0-only
// A clock that runs ahead by a number of days, for a page and for a service.

// Not Emulation.setVirtualTimePolicy: that stalls real network. Date and
// performance.timeOrigin move; timers and performance.now() keep real time, so
// the app runs at normal speed but believes it is later.

/** JavaScript source that moves `Date` (and `performance.timeOrigin`) ahead by `offsetMs`. */
export function clockSource(offsetMs: number): string {
  return `(function (g) {
  var D = g.Date, off = ${String(offsetMs)};
  function F(a, b, c, d, e, f, h) {
    if (!(this instanceof F)) return new D(D.now() + off).toString();
    switch (arguments.length) {
      case 0: return new D(D.now() + off);
      case 1: return new D(a);
      default: return new D(a, b, c === undefined ? 1 : c, d || 0, e || 0, f || 0, h || 0);
    }
  }
  // The same wrapper at every offset (zero too), named and printed like the real thing.
  Object.defineProperty(F, "name", { value: "Date", configurable: true });
  Object.defineProperty(F, "length", { value: 7, configurable: true });
  F.prototype = D.prototype;
  Object.setPrototypeOf(F, D);
  F.now = function () { return D.now() + off; };
  F.parse = D.parse;
  F.UTC = D.UTC;
  try { Object.defineProperty(D.prototype, "constructor", { value: F, writable: true, configurable: true }); } catch (e) {}
  g.Date = F;
  var fake = new WeakMap();
  fake.set(F, "function Date() { [native code] }");
  fake.set(F.now, "function now() { [native code] }");
  var realToString = Function.prototype.toString;
  var patched = function toString() {
    return fake.has(this) ? fake.get(this) : realToString.call(this);
  };
  fake.set(patched, "function toString() { [native code] }");
  Object.defineProperty(Function.prototype, "toString", { value: patched, writable: true, configurable: true });
  try {
    var DTF = g.Intl && g.Intl.DateTimeFormat;
    if (DTF) {
      var realFormat = Object.getOwnPropertyDescriptor(DTF.prototype, "format").get;
      Object.defineProperty(DTF.prototype, "format", { configurable: true, get: function () {
        var inner = realFormat.call(this);
        return function format(date) { return inner(date === undefined ? F.now() : date); };
      } });
    }
  } catch (e) {}
  try {
    if (g.document) Object.defineProperty(Document.prototype, "lastModified", { configurable: true, get: function () {
      var d = new D(D.now() + off), p = function (n) { return (n < 10 ? "0" : "") + n; };
      return p(d.getMonth() + 1) + "/" + p(d.getDate()) + "/" + d.getFullYear() + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
    } });
  } catch (e) {}
  var P = g.performance;
  if (P && P.timing) {
    try {
      var proto = Object.getPrototypeOf(P.timing);
      ["navigationStart", "fetchStart", "domLoading", "domInteractive", "domContentLoadedEventStart", "domContentLoadedEventEnd", "domComplete", "loadEventStart", "loadEventEnd", "responseEnd", "requestStart", "responseStart"].forEach(function (name) {
        var get = Object.getOwnPropertyDescriptor(proto, name).get;
        Object.defineProperty(proto, name, { configurable: true, get: function () { var v = get.call(this); return v ? v + off : v; } });
      });
    } catch (e) {}
  }
  if (P) {
    var origin = P.timeOrigin;
    try { Object.defineProperty(Object.getPrototypeOf(P), "timeOrigin", { configurable: true, get: function () { return origin + off; } }); } catch (e) {}
  }
})(globalThis);`;
}
