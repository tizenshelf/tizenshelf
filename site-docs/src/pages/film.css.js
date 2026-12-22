// SPDX-License-Identifier: GPL-3.0-only
import { filmCss } from "../lib/film.mjs";

export const GET = () => new Response(filmCss, { headers: { "content-type": "text/css" } });
