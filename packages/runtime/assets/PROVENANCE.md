# Provenance of the shipping raster

`mark.png` (512 x 512) is `mark.svg` rendered with `rsvg-convert -w 512 -h 512`, then written
as 8-bit RGBA with ImageMagick (`magick in.png -depth 8 -strip mark.png`).
`mark.svg` is the Evening mark: the warm tile from apricot to terracotta with the white shelf and
the square on it, the same drawing as the store's `mark` icon (`packages/store/src/page/icons.tsx`),
drawn by hand in code; no image generation was used. 512 px is the catalog's icon floor: the store
shows an icon at up to 389 px, and the TV's home screen tile takes the same file.
