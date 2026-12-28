// SPDX-License-Identifier: GPL-3.0-only
// Some TVs show a web app at 50 Hz while the browser draws at 60: one frame in six is then never
// shown, and every move judders. Once a video has played, such a TV runs its display at 60 Hz for
// the rest of the app's session (measured on a 2023 Samsung). So the page plays one second of
// black, 1 px and transparent, when it starts and each time it is shown again.
// TVs before Tizen 7 (2023) do not get it: the gain was never measured there, and on Tizen 3.0 and
// 4.0 the film keeps the whole store from opening while the TV's video service hangs.

import { tizenMajor } from "./address";

export function askForFullRate(): void {
  const tizen = tizenMajor();
  // (0: not a TV, or one that does not say)
  if (tizen > 0 && tizen < 7) return;
  const video = document.createElement("video");
  video.muted = true;
  video.style.cssText = "position:absolute;left:0;top:0;width:1px;height:1px;opacity:0";
  const remove = (): void => {
    if (video.parentNode) video.parentNode.removeChild(video);
  };
  video.onended = remove;
  video.onerror = remove;
  video.src = "black.mp4";
  document.body.appendChild(video);
  // (play() gives no promise before Chromium 50)
  const playing = video.play() as Promise<void> | undefined;
  if (playing) playing.catch(remove);
}
