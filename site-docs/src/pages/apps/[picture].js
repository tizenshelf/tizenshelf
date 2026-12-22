// SPDX-License-Identifier: GPL-3.0-only
// The files of the apps' pictures: apps/<app>-<hash>.webp, and -link-<hash>.jpg for link previews.
import { catalog } from "../../lib/catalog.mjs";
import { picturesOf } from "../../lib/pictures.mjs";

export async function getStaticPaths() {
  const { apps } = await catalog();
  const all = await Promise.all(apps.map((app) => picturesOf(app)));
  return all
    .flatMap(({ card, preview, shots }) => [card, preview, ...shots])
    .filter(Boolean)
    .map(({ name, bytes }) => ({ params: { picture: name }, props: { bytes } }));
}

export const GET = ({ props }) => new Response(props.bytes);
