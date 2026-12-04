# Textbox covering fix + CMD story panel (Dec 3, 2026)

## The bug
On a landscape phone the story panel appeared to float over the bottom of
the simulation displays, with scene visible behind/below the status bar,
and the first-person display clipped at the left screen edge.

Root cause: `useIntegerFit` floored the canvas scale at 1
(`Math.max(1, Math.floor(...))`). A landscape phone's sim zone is ~180px
tall and often under 1012px of usable width (in-app browsers report less
than `innerWidth` suggests), so at forced scale 1 the three view-boxes
(1012x270 as a unit) overflowed the zone in both axes — down behind the
dashboard and off the left edge. The sim zone also had no `overflow`
guard, and the story panel had no height constraint or internal scroll,
so long text grew the panel instead of scrolling inside it.

## The fix
- `fitUnit(zoneW, zoneH)` (scene.tsx) is the single source of fit truth:
  integer scales when they fit; when even scale 1 cannot fit, the
  canvases stay at scale 1 and the whole `.sim-unit` is shrunk uniformly
  (one transform, image-like) until all three displays are fully visible.
  The unit fits, or the unit shrinks — it never clips and never spills.
- `.sim-zone { overflow: hidden }` and `.game-shell { overflow: hidden }`
  make "the scene never paints behind the panel" a CSS invariant, not
  just a fit-math hope.
- The play screen is a strict flex column: sim zone (52%) + status strip
  + story panel sum to the shell height. The panel is
  `flex: 1 1 auto; min-height: 0`, the story text scrolls inside
  `.story-scroll`, and the input row + meta line are pinned to the
  panel's bottom in keyboard-open and keyboard-closed states alike.

## The CMD restyle
The story panel is a classic Windows command prompt: solid `#0c0c0c`
black, `Consolas, 'Lucida Console', 'Courier New', monospace`,
`#cccccc` text with white emphasis, a `>` caret before the input line,
greyscale status line. No green anywhere in the panel — the pale-green
italic serif prompt is gone. Scope is the panel only; the title screen,
sim visuals, and Journal/Pack overlays keep their own art direction
(they use separate classes and were left untouched).
