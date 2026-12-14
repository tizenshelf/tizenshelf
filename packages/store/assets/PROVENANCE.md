# Provenance of the launcher icon

`launcher.png` is the icon the TV shows for the store and its updater in its own app list. It is
`launcher.svg` rendered with `rsvg-convert -w 512 -h 423`, then written as 24-bit RGB with
ImageMagick (`magick in.png -alpha off -type TrueColor -depth 8 -strip PNG24:launcher.png`).

Samsung asks for an app icon of 512 x 423 pixels, 24-bit PNG, with space around the logo. The TV
can cut the centre 423 x 423 square and mask it to a rounded square ("squircle"), so the background
fills the whole image and the logo stays well inside that square
(<https://developer.samsung.com/smarttv/design/app-icons-and-screenshots.html>, figures 2 and 5).

`launcher.svg` is the drawing of `packages/runtime/assets/mark.svg` (the same gradient, shelf and
square, at the same scale in the centre square) without the tile's own rounded corners: the TV
draws the corners. The store page keeps `mark.png`.
