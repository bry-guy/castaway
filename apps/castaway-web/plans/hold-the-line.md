# Hold the Line (admin prototype)

Status: in-progress

## Goal

A phone-only endurance game based on the latest episode's challenge: castaways stood on a balance beam holding two
ropes that lift either end of a board, keeping a ball rolling on the board away from a hole near each end, for as
long as they could. This is a client-only prototype to find out whether it's fun; nothing is scored or saved.

## Scope

- `GET /games/hold-the-line`, instance admins only; everyone else gets a 404. Linked from an admin-only "Test Hold
  the Line" panel on /games. No migration, scoring, server saves, probst or seasons changes.
- Page: `site/assets/hold-the-line.{html,js,css}`, sharing Tilt Table's card, HUD and stamp styles.

## Rules

- Phone held sideways in both hands (a "Turn your phone sideways" prompt covers portrait). Side view: the castaway
  on a beam at the bottom, a bamboo frame with a pulley over each end of the board, a rope from each board end up
  over its pulley and down to a hand, the ball on the board, a hole near each end.
- Ropes (thumbs): the left half of the screen is the left rope, the right half the right one. A thumb's height
  sets that rope's pull: lower is more pull, which raises that end (24 cm of range, scaled by the stage's rope
  sensitivity). A held end follows its thumb quickly; a lifted thumb lets that rope go slack and its end drops
  fast below the range. Let go of both and the board drops (the run is over). Taut ropes are drawn straight,
  slack ones sag; each thumb gets a grip ring, and a pulsing HOLD ring marks a missing thumb.
- Board: its tilt comes from the difference in the ends' heights over its 1 m length, at most 20°.
- Ball: rolls along the board under a slowed gravity·sin(tilt) with mild rolling friction, so it coasts and
  overshoots a late correction. Past the inner edge of either hole it drops through: run over ("Ball dropped").
  There are no end rails.
- Balance (phone tilt): the castaway's lean is an unstable inverted pendulum with random gusts. The phone's roll
  (relative to the calibrated level, from `deviceorientation`, corrected for `screen.orientation.angle`) pushes the
  lean back. Past 25° the castaway falls off the beam: run over. Dashed lines mark the limit; a level bubble shows
  the phone's roll.
- Coupling: the hands move with the body, so leaning right raises the left end and lowers the right end (12 cm per
  radian of lean in stage 1); every balance correction tilts the board and the thumbs have to compensate.
- Stages: every 30 s a new stage ("Stage 2: hands down the rope") raises rope sensitivity (+15%), coupling (+25%)
  and gust strength (+30%) and frequency, each per stage. The HUD shows time (tenths), stage and best time.
- Flow: Let's go (asks iOS for motion access) → "Hold your phone level" (calibrates; the Level button recalibrates
  any time) → untimed practice at stage 1 until Ready (a failure just resets) → level again, 3-2-1 → timed run →
  end card with time, cause, stage and best time (kept in `localStorage` on the phone) → Try again (straight to the
  countdown). Fixed-step physics (240 Hz) in a `requestAnimationFrame` loop.
- `?debug` on a desktop: arrow keys tilt the phone a degree at a time; the mouse sets a rope and leaves it held.

## Tuning

Constants are at the top of `hold-the-line.js`. A node self-check (not committed) of the physics block: with no
input the run ends in 0.2 s (both ropes slack); holding the thumbs still without tilting falls off the beam in
2.6–5.0 s; a controller acting on 200 ms-old state survives indefinitely, and on 400 ms-old state lasts 32–89 s.

## Open questions

- Is it fun, and is the coupling noticeable but controllable on a real phone? Tune on device.
- If it becomes a weekly game: a server clock and saves like Stack 'Em Up, and points for the longest times.
