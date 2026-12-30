# Provenance of the shipping raster

`mark.png` (512 x 512) is `mark.svg` rendered with `rsvg-convert -w 512 -h 512`, then written
as 8-bit RGBA with ImageMagick (`magick in.png -depth 8 -strip mark.png`).
`mark.svg` is the mark: an ivory tile with an ink bag, its handle open at one end. It is the same
drawing as the store page's (`packages/store/src/page/bag.ts`, which also has the one for 64 px and
less that `site/assets/mark.svg` shows), drawn by hand in code; no image generation was used. 512 px is the catalog's icon floor: the store
shows an icon at up to 389 px. The TV's own app list shows the store with
`packages/store/assets/launcher.png` instead, a square icon with its own rounded tile.
