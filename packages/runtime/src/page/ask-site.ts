// SPDX-License-Identifier: GPL-3.0-only
// Asks a site mod's website where its address ends and whether a page of its own may have it in a
// frame: https://youtube.com/tv ends on www.youtube.com, and only a page of that origin reaches into it.

export interface SiteAnswer {
  origin: string;
  /** The website is in no frame, not even in one of its own pages. */
  refusesFrame: boolean;
}

const LATEST_MS = 15000;

// Whether a source of a policy's frame-ancestors names a page of `site`.
function names(source: string, site: URL): boolean {
  if (source === "*" || source === "'self'" || source === site.protocol) return true;
  const host = source.replace(/^[a-z]+:\/\//, "").replace(/[:/].*$/, "");
  return host.startsWith("*.") ? site.hostname.endsWith(host.slice(1)) : host === site.hostname;
}

/** What the headers X-Frame-Options and Content-Security-Policy say, as a browser reads them. */
export function refusesFrame(site: URL, options: string | null, policies: string | null): boolean {
  const ancestors = (policies || "")
    .toLowerCase()
    .split(/[;,]/)
    .map(function (directive) {
      return directive.trim().split(/\s+/);
    })
    .filter(function (directive) {
      return directive[0] === "frame-ancestors";
    });
  // a policy that speaks of frames stands in for the older header
  if (ancestors.length === 0) return /\b(deny|allow-from)\b/i.test(options || "");
  return ancestors.some(function (directive) {
    return !directive.slice(1).some(function (source) {
      return names(source, site);
    });
  });
}

function ask(method: "HEAD" | "GET", website: string): Promise<SiteAnswer> {
  return new Promise(function (resolve, reject) {
    const request = new XMLHttpRequest();
    request.open(method, website);
    request.onreadystatechange = function () {
      if (request.readyState !== XMLHttpRequest.HEADERS_RECEIVED) return;
      if (method === "HEAD" && request.status >= 400) {
        resolve(ask("GET", website));
      } else {
        const site = new URL(request.responseURL);
        const options = request.getResponseHeader("X-Frame-Options");
        const policies = request.getResponseHeader("Content-Security-Policy");
        resolve({ origin: site.origin, refusesFrame: refusesFrame(site, options, policies) });
      }
      // the headers are all it takes
      request.abort();
    };
    request.timeout = LATEST_MS;
    request.ontimeout = reject;
    request.onerror = reject;
    request.send();
  });
}

export function askSite(website: string): Promise<SiteAnswer> {
  return ask("HEAD", website);
}
