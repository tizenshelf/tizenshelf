// SPDX-License-Identifier: GPL-3.0-only
// Decodes a picture at a smaller size, on a thread of its own: the browser decodes off the page's
// thread by itself, but scales on the thread that asked (55 ms for a screenshot on a TV).
onmessage = function (e) {
  var n = e.data.n;
  createImageBitmap(e.data.blob, { resizeWidth: e.data.px, resizeQuality: "high" }).then(
    function (img) {
      postMessage({ n: n, img: img }, [img]);
    },
    function () {
      postMessage({ n: n });
    }
  );
};
