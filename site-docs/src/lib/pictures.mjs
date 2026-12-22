// SPDX-License-Identifier: GPL-3.0-only
// The pictures of an app: its card as the store draws it (art.tsx), its screenshots and its link
// preview. A picture that cannot be had or read is left out; an app without an icon gets its letter.
import { createHash } from "node:crypto";
import sharp from "sharp";
import { ICON_MAX_BYTES, SCREENSHOT_MAX_BYTES } from "../../../packages/core/src/catalog.ts";
import { fieldOf, fromHsl, toHsl } from "../../../packages/store/src/page/field.ts";
import { fetchPinned } from "./fetch.mjs";

const CARD = 400;
const SAMPLE = 48;
const FALLBACK = [150, 90, 60];
const GROUND = "#0d0c0b";

// The screenshots of these apps show film posters that belong to others: only the ones named here
// (by hash) are on the site. A new screenshot of theirs stays away until a person adds it.
const ONLY = { nuvio: ["f29d2e5e06f0ad871d09faff225f532063cb9612bb0f956b2a99ca051c32239e"] };

const open = (buf) => sharp(buf, { limitInputPixels: 4096 * 4096 });
const rgb = (c) => `rgb(${c.map(Math.round).join(",")})`;
const block = (width, height, background) =>
  sharp({ create: { width, height, channels: 3, background } });
const named = (id, bytes, type) => ({
  name: `${id}-${createHash("sha256").update(bytes).digest("hex").slice(0, 10)}.${type}`,
  bytes
});

/**
 * "square": opaque but for the corners, so the icon is the card, over its own rim colours where its
 * corners are round. "logo": a shape on transparency, on its field at 70 % of the card.
 */
function fitOf(px) {
  const reach = Math.round(SAMPLE * 0.3);
  const corner = (v) => v < reach || v >= SAMPLE - reach;
  for (let y = 0; y < SAMPLE; y += 1)
    for (let x = 0; x < SAMPLE; x += 1)
      if (!(corner(x) && corner(y)) && px[(y * SAMPLE + x) * 4 + 3] < 250) return "logo";
  return "square";
}

/** The icon's colour a few pixels in from the middle of its top edge: what its round corners show. */
function rimOf(px) {
  const at = (2 * SAMPLE + SAMPLE / 2) * 4;
  return [px[at], px[at + 1], px[at + 2]];
}

/**
 * The app's light: the hue that most of the icon's colour has, bright enough to glow. A mean of all
 * colours would be grey for an icon that goes from blue to pink. A grey icon keeps its field.
 */
function lightOf(px, field) {
  const hues = Array.from({ length: 24 }, () => ({ weight: 0, sum: [0, 0, 0] }));
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 200) continue;
    const pixel = [px[i], px[i + 1], px[i + 2]];
    const chroma = (Math.max(...pixel) - Math.min(...pixel)) / 255;
    if (chroma < 0.25) continue;
    const hue = hues[Math.floor(toHsl(...pixel)[0] / 15) % 24];
    hue.weight += chroma;
    pixel.forEach((v, k) => (hue.sum[k] += v * chroma));
  }
  // five neighbours together, so blue beside violet counts as one colour
  const wide = hues.map((_, i) =>
    [-2, -1, 0, 1, 2]
      .map((k) => hues[(i + k + 24) % 24])
      .reduce((a, b) => ({ weight: a.weight + b.weight, sum: a.sum.map((v, k) => v + b.sum[k]) }))
  );
  const best = wide.reduce((a, b) => (b.weight > a.weight ? b : a));
  if (best.weight === 0) return field;
  const [hue, saturation, lightness] = toHsl(...best.sum.map((v) => v / best.weight));
  return fromHsl(hue, saturation, Math.min(0.65, Math.max(0.5, lightness)));
}

async function drawCard(icon) {
  const whole = open(icon).resize(CARD, CARD, { fit: "contain", background: "#0000" });
  const px = await open(icon)
    .resize(SAMPLE, SAMPLE, { fit: "contain", background: "#0000" })
    .ensureAlpha()
    .raw()
    .toBuffer();
  const field = fieldOf(px, SAMPLE, FALLBACK);
  if (fitOf(px) === "square") {
    const card = block(CARD, CARD, rgb(rimOf(px))).composite([
      { input: await whole.png().toBuffer() }
    ]);
    return { card, light: lightOf(px, field.rgb) };
  }
  const logo = await sharp(await whole.png().toBuffer())
    .trim({ background: "#0000", threshold: 1 })
    .resize(CARD * 0.7, CARD * 0.7, { fit: "contain", background: "#0000" })
    .png()
    .toBuffer();
  return {
    card: block(CARD, CARD, rgb(field.rgb)).composite([{ input: logo }]),
    light: lightOf(px, field.rgb)
  };
}

/** The picture for a link to the app: its card in its light. No words: they stand beside it. */
async function drawPreview(id, card, light) {
  const shine = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><defs><radialGradient id="g" cx=".5" cy=".45" r=".62"><stop offset="0" stop-color="${rgb(light)}" stop-opacity=".7"/><stop offset="1" stop-color="${rgb(light)}" stop-opacity="0"/></radialGradient><clipPath id="c"><rect x="400" y="115" width="400" height="400" rx="36"/></clipPath></defs><rect width="1200" height="630" fill="${GROUND}"/><rect width="1200" height="630" fill="url(#g)"/><image x="400" y="115" width="400" height="400" clip-path="url(#c)" href="data:image/png;base64,${card.toString("base64")}"/></svg>`;
  return named(
    id + "-link",
    await sharp(Buffer.from(shine)).jpeg({ quality: 82 }).toBuffer(),
    "jpg"
  );
}

async function draw(app) {
  const icon = app.icon && (await fetchPinned(app.icon, ICON_MAX_BYTES));
  const drawn = icon && (await drawCard(icon).catch(() => null));
  if (!drawn) console.warn(`catalog: ${app.id}: its icon cannot be shown`);
  const png = drawn && (await drawn.card.png().toBuffer());
  const wanted = (app.screenshots ?? []).filter(
    (shot) => !Object.hasOwn(ONLY, app.id) || ONLY[app.id].includes(shot.sha256)
  );
  const shots = await Promise.all(
    wanted.slice(0, 3).map(async (shot) => {
      const buf = await fetchPinned(shot, SCREENSHOT_MAX_BYTES);
      const webp =
        buf &&
        (await open(buf)
          .resize(800, 450, { fit: "contain", background: GROUND })
          .webp({ quality: 76, effort: 6 })
          .toBuffer()
          .catch(() => null));
      return webp && named(app.id + "-shot", webp, "webp");
    })
  );
  return {
    light: (drawn?.light ?? FALLBACK).map(Math.round),
    card:
      png && named(app.id, await sharp(png).webp({ quality: 84, effort: 6 }).toBuffer(), "webp"),
    preview: png && (await drawPreview(app.id, png, drawn.light)),
    shots: shots.filter(Boolean)
  };
}

const drawing = new Map();
/** Each app's pictures, drawn once in a build. */
export function picturesOf(app) {
  if (!drawing.has(app.id)) drawing.set(app.id, draw(app));
  return drawing.get(app.id);
}
