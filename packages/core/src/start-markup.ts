// SPDX-License-Identifier: GPL-3.0-only
// What an app's start screen is made of (runtime page/start.css). The packer writes it into the app's
// page, so that the TV's first picture of the app has it: drawn by the page's script, it came after a
// black one. The scripts that show the screen elsewhere make it from here too.

/** `text` as HTML text or as a quoted attribute. */
export function htmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The icon at the address `icon`, or the first letter of `name` when that is "". */
export function iconMarkup(name: string, icon: string): string {
  return icon
    ? '<img src="' + htmlEscape(icon) + '" alt="">'
    : "<span>" + htmlEscape(name.charAt(0).toUpperCase()) + "</span>";
}

export function startMarkup(name: string, icon: string): string {
  return (
    '<main class="stage"><div class="icon">' +
    iconMarkup(name, icon) +
    '</div><h1></h1><p></p><div class="run"><i></i></div></main>'
  );
}

const COLOURS = /^(#[0-9a-f]{6}),(#[0-9a-f]{6})$/;

/** The colour between two colours ("#rrggbb,#rrggbb"), or the dark of start.css. */
export function startColour(colours: string): string {
  const pair = COLOURS.exec(colours);
  if (!pair) return "#0d0c0b";
  const mean = [1, 3, 5].map(function (at) {
    const both = parseInt(pair[1].substr(at, 2), 16) + parseInt(pair[2].substr(at, 2), 16);
    return ("0" + (both >> 1).toString(16)).slice(-2);
  });
  return "#" + mean.join("");
}

/** The screen's background for two colours ("#rrggbb,#rrggbb"), or "" for the dark of start.css. */
export function startBackground(colours: string): string {
  const pair = COLOURS.exec(colours);
  return pair ? "linear-gradient(135deg," + pair[1] + "," + pair[2] + ")" : "";
}
