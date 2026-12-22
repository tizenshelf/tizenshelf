// SPDX-License-Identifier: GPL-3.0-only
// Which entry fields a change may touch without approving anything. Only the catalog's tools use
// this, so it stays out of catalog.ts and out of the store's service.

/**
 * How the store shows an app, and nothing else. A commit that changes only these fields changes no
 * app on any TV and approves nothing: the version keeps the rollout of the commit that brought it.
 * Every other field decides what is installed or is something the review judged (the source and
 * its pins, the artifact's hash, privileges, hosts, the badge, the author, the rebuild recipe).
 */
export const PRESENTATION_FIELDS = [
  "name",
  "summary",
  "category",
  "icon",
  "screenshots",
  "description",
  "localized",
  "license",
  "links",
  "art",
  "tags",
  "released",
  "listed",
  "changes",
  "requires",
  "languages",
  // A link beside the author's name; the name and `confirmed` stay with the review.
  "author.url"
];
/**
 * The catalog's own bookkeeping on an entry (the publish's stamp, a revocation, the effects its
 * tools found in the package): never an approval.
 */
export const BOOKKEEPING_FIELDS = ["rollout", "revoked", "staged", "effects"];
/** The parts of a source that pin its version: all an update the bot opens may change there. */
export const VERSION_PINS = ["tag", "version", "commit", "asset"];
/**
 * What an entry says about the pinned version itself: its release day, what is new in it, whether it
 * is urgent. An update the bot opens replaces the first two with the new version's and drops the
 * third, which only a person sets; the entry check bounds all three.
 */
export const VERSION_FACTS = ["released", "changes", "urgent"];

/** What an entry decides about the app on a TV: every field but presentation and bookkeeping. */
export function installedPart(entry: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const skip = new Set(PRESENTATION_FIELDS.concat(BOOKKEEPING_FIELDS));
  Object.keys(entry).forEach(function (key) {
    if (!skip.has(key)) {
      out[key] = (entry as Record<string, unknown>)[key];
    }
  });
  PRESENTATION_FIELDS.forEach(function (field) {
    const [parent, child] = field.split(".");
    const inner = out[parent];
    if (child && typeof inner === "object" && inner !== null) {
      const copy: Record<string, unknown> = {};
      Object.keys(inner).forEach(function (key) {
        if (key !== child) copy[key] = (inner as Record<string, unknown>)[key];
      });
      out[parent] = copy;
    }
  });
  return out;
}
