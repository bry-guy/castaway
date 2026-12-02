# Hold the Line (admin prototype)

Status: in-progress

## Goal

A phone-only endurance game based on the latest episode's challenge: castaways stood on a balance beam holding two
ropes that lift either end of a board, keeping a ball rolling on the board away from a hole near each end, for as
long as they could. This is a client-only prototype to find out whether it's fun; nothing is scored or saved.

## Scope

- `GET /games/hold-the-line`, instance admins only; everyone else gets a 404. Linked from an admin-only "Test Hold
  the Line" panel on /games. No migration, scoring, server saves, probst or seasons changes.
- Page: `site/assets/hold-the-line.{html,js,css}`, sharing Tilt Table's card, HUD and stamp styles and Stack 'Em
  Up's portrait layout ("Turn your phone upright" in landscape).

## Rules

- First person, phone held upright in both hands. You stand on the beam looking out to sea from the beach: sky
  with the sun just past noon (high, a little right, short shadows), ocean to the horizon, swells rolling in and a
  foam line lapping up the sand. The board spans the upper middle of the screen with the ball on it and a hole
  near each end. Static layers are drawn once per screen size; only the waves, board, ball and ropes are drawn
  each frame.
- Ropes (thumbs): a rope runs from each end of the board down to a rope-wrapped grip at the bottom left and bottom
  right, and on down to your hand. A touch on the left half of the screen holds the left grip, the right half the
  right one; the grip follows the thumb, and lower is more pull, which raises that end (24 cm of range, scaled by
  the stage's rope sensitivity; tick marks show the range). A held end follows its grip quickly; a released rope
  goes slack (drawn sagging) and its end drops fast below the range. Let go of both in a run and the board drops:
  run over ("Ball dropped: you let go"). Unheld grips pulse yellow with a HOLD label.
- Board: its tilt comes from the difference in the ends' heights over its 1 m length, at most 20°.
- Ball: rolls along the board under a slowed gravity·sin(tilt) with mild rolling friction, so it coasts and
  overshoots a late correction. Past the inner edge of either hole it drops through: run over ("Ball dropped").
  There are no end rails.
- Balance (the phone): your lean is a weakly unstable inverted pendulum pushed by gusts and a steady wobble. The
  phone's roll in the screen plane (from `deviceorientation`, relative to a calibrated level, as in Stack 'Em Up)
  pushes the lean back. A phone held still and level only needs small corrections; held dead still with none, you
  fall within about 5–15 s. Your lean tilts the whole view (sky, sea and board sway together, as if your head
  moved); past 20° you fall off the beam: run over. A level bubble shows the phone's roll (its edge is 10° off).
- Coupling: your hands move with you, so leaning right raises the left end and lowers the right end (15 cm per
  radian of lean in stage 1): rolling the phone to balance tips the board, and the thumbs compensate.
- Jostle: rolling the phone faster than about 35°/s pushes the ball along the board, so jerky moves cost you.
- Stages: every 30 s a new stage ("Stage 2: hands down the rope") raises rope sensitivity (+15%), coupling (+25%)
  and gust strength (+35%) and frequency, each per stage. The HUD shows time (tenths), stage and best time.
- Flow: Let's go (asks iOS for motion access; calibrates level) → a choice of Practice or Start the real run.
  - Practice: untimed and never over. A dropped ball comes back in the middle, a fall puts you back upright, and
    letting go of both ropes just lets the board hang low. A coaching box ticks off "Hold both ropes with your
    thumbs" and "Hold the phone still and level" (within 3° of level and barely moving); a "Start the real run"
    button sits under the Practice banner. The Level button recalibrates any time.
  - Real run: "Hold still" (calibrates), 3-2-1 with the same coaching showing, then the timed run; the end card
    shows time, cause, stage and best time (kept in `localStorage` on the phone), with Practice and Try again.
  - Fixed-step physics (240 Hz) in a `requestAnimationFrame` loop.
- `?debug` on a desktop: arrow keys tilt the phone a degree at a time; the mouse sets a rope and leaves it held.

## Tuning

Constants are at the top of `hold-the-line.js`. A node self-check (not committed) of the physics block, 20 seeds
each: with no input the run ends in 0.2 s (both ropes slack); good thumbs with the phone dead still fall off the
beam in 4.5–15 s; good thumbs with small, slow phone corrections (none under 2° of lean, at most 5° of roll,
acting on 400 ms-old state) last 38 s to over 2 minutes; a controller acting on 200 ms-old state survives 2 minutes.

## Open questions

- Is it fun, does the swaying view read as "you're leaning", and is rolling the phone toward level the natural
  correction? Tune on device.
- If it becomes a weekly game: a server clock and saves like Stack 'Em Up, and points for the longest times.
