# Design

The values are in
[`packages/store/src/page/tokens.ts`](../packages/store/src/page/tokens.ts).
Use a token. Do not write a new colour, radius or duration in a screen.

The look has a name: Evening. The room is dark and warm, the apps' pictures
bring the colour, and the thing with the focus lifts.

## Colour

- The ground is a warm near-black. Text is white. Secondary text is the same
  white, less opaque, never a grey of its own.
- Colour comes from the apps' pictures and icons. The store adds none. The light
  behind the large picture has the main colour of the app's icon.
- The mark is an ink bag on ivory. Only the tiles of the update screen go from
  that ivory to brown.
- Amber means attention: a warning or a failure. Success is white text with a
  tick.
- In Testing, amber is for what the check found and is rare and important. Other
  findings are white.
- Never use colour alone to say something. Put a word or a sign with it.

## Type

- Overpass, with the TV's own fonts for other scripts.
- A person reads from three metres: 24 px is the smallest size and 32 px is
  body text, on a 1920x1080 frame.
- At most four sizes on a screen. Steps closer than 8 px do not look like
  different levels.

## Layout

- The frame is 1920x1080, with 96 px free at the left and the right.
- Use the 12-column grid: `colX` and `spanW` in `tokens.ts`.
- Arabic mirrors the page. Use `mirrorX` and the reading direction, never
  "left" for "start".
- Text grows to 130 % and a translation can be 40 % longer than English.
  Nothing may be cut, except a name that pans while it has the focus.

## Focus

The focus is the pointer. A person must find it at once, from the sofa.

- Exactly one item has the focus, and it shows in one way: one ring, or one
  plate. Never both, and never a ring that sticks out of its box.
- A button or a key turns white. A row takes a translucent plate, and in My apps
  one plate moves behind the rows. A card lifts and takes the white ring. So the
  one white thing on the screen is small.
- The words of a focused button do not move and do not scale.
- The focus never goes to nothing. When an item leaves, the nearest one takes
  it ([`focus.ts`](../packages/store/src/page/focus.ts)).
- Back always goes one step back. Up and Down leave no row out.

## Motion

- Only `transform` and `opacity` animate. Everything else makes the TV draw
  again in each frame.
- Motion shows what changed: the focus, a scroll, a new screen. Nothing moves
  for decoration.
- A shadow is drawn once, on a layer of its own. Its opacity changes, the
  shadow does not.
- Never fade a box that holds other layers: the TV first draws the box as one
  picture, in each frame. Fade its parts, or a field of the ground over them.
- The TV's setting for less motion is obeyed.
- The large picture and its light belong to the shell
  ([`room.tsx`](../packages/store/src/page/room.tsx)), not to a screen. Home, an
  app's page, Search and the start say what stands there, so it does not move
  between them. The code for a phone stands in the same place.
- A layer exists before the key that moves it. A new key takes over from where
  the movement stands.
- Progress is true or it is not shown. The bar, its percent and the filling
  icon are one share of the whole install: the bytes that arrived, then the
  TV's own percent. It never goes back, and is full when the app is there.
  While it stands, a light runs over it.

## The phone page

It has the same look, for a hand
([`css.ts`](../packages/store/src/phone/css.ts)). What a person presses is at
the bottom, in one bar that floats over the content, at least 44 px high. Text
grows to 200 %. The list, a search, your TV and an app are layers over each
other: opening one never draws the list again.

## What the TV's browser cannot do

The oldest browser is Chromium 47. The build stops on CSS variables,
`display: grid`, `gap` and `backdrop-filter`. Use flex boxes and margins.

## Words

- Say what happens and what to do next. Leave out a sentence that nobody acts
  on.
- A button says what it does: **Install**, not **OK**.
- One thing has one name on every screen. The
  [glossary](glossary.md) lists the names.

## Check a change

Look at the pictures of each screen that you changed, at full size, also in
Arabic and at 130 %. Then look at the focused item alone at 200 %.

```sh
npm run verify:screens -- <folder for the pictures> --screens home --locales en,ar --sizes 1920 --shots all
```

The check finds cut text, boxes on top of each other and a focus that goes
nowhere. It does not see that a screen is ugly or unclear. You do.
