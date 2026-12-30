# Provenance of the assets

## The launcher icon

`launcher.png` is the icon the TV shows for the store and its updater in its own app list. It is
`launcher.svg` rendered with `rsvg-convert -w 512 -h 512`, then written with ImageMagick
(`magick in.png -strip PNG32:launcher.png`): 32-bit, so the corners outside the rounded tile are
transparent.

Samsung's guide asks for 512 x 423 pixels, but a 2023 TV draws every app icon in a square tile and
stretched that size to fit (the logo came out tall and filled the tile). TizenBrew, which runs on
the same TVs from Tizen 3.0, ships a 512 x 512 icon with its own rounded tile; this one does the
same. The bag is 256 pixels wide, half the tile.

`launcher.svg` is the drawing of `packages/runtime/assets/mark.svg`: the same bag, as large
in the tile, whose corners are less round. The store page keeps `mark.png`.

## The black second

`black.mp4` is one second of black at 320 x 180 and 30 frames a second, which the store page plays
invisibly so that a TV with a 50 Hz display moves it to 60 Hz (`src/page/display-rate.ts`). It was
made with FFmpeg:
`ffmpeg -f lavfi -i "color=black:size=320x180:rate=30:duration=1" -c:v libx264 -profile:v main -pix_fmt yuv420p -preset veryfast -movflags +faststart black.mp4`.
Smaller pictures (16 x 16, 64 x 64) do not play on the TV.
