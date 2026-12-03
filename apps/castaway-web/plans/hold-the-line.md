# Hold the Line (weekly game)

Status: done

## Goal

A phone-only endurance game based on the latest episode's challenge: castaways stood on a balance beam holding two
ropes that lift either end of a board, keeping a ball rolling on the board away from a hole near each end, for as
long as they could. Built as an admin-only prototype, then made Season 51's week 11 scored game.

## Scope

- `GET /games/hold-the-line[/:gameID]` (the open game, else the latest): episode, rules, opens/closes, your best
  and run count, a Play button while open (`?play=1` serves the board with `data-action`, `data-seed` and
  `data-best`), and the results table once scored. Listed on /games like the other scored games.
- Free play (`?practice=1`, the board with no `data-action`): for everyone once any Hold the Line game has closed,
  always for admins (they also get its card in the hub's Free play section).
- Migration 049: `hold_games` (episode, opens/cutoff, `wind_seed` drawn at random when the row is created and kept
  on a reschedule, resolved_at) and `hold_runs` (started_at, heartbeat_at, ended_at, cause ball/fell).
- Admin: `POST /instances/:instanceID/hold-games` (create, or reschedule before anyone plays),
  `POST /hold-games/:gameID/resolve`; cutoff resolution runs with the other games. Game results type
  `hold_the_line` (place, points, place_points, long_points, time_ms = best run, runs); ledger award key
  `hold_the_line`; profile line "best · N runs · +pts"; listed in scheduled games for probst.
- Probst: `season apply` type `hold_the_line`, `games/hold_the_line.md`, next-game 🪢; `seasons/51.yaml` week 11.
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
- Balance (the phone): your lean follows the phone directly, with no spin: lean = 2.5 × the phone's roll plus
  extra gain near level (4.5× at 0, fading to 2.5× by about 8°, odd and monotonic: 1° leans you 4.25°, 4° about
  13°), plus a gentle 0.6° wobble; the wind never moves you. Hold the phone still and you stay put. Your lean tilts
  the whole view (sky, sea and board sway together, as if your head moved); past 8° of phone roll (23° of lean)
  you fall off the beam: run over. A level bubble shows the phone's roll (its edge is 10° off).
- Smoothing: the roll is read every animation frame, carried forward from the latest gyro sample at its rate, and
  run through a One Euro filter (cutoff 1.2 Hz at rest, rising 12 Hz per rad/s of speed), with no dead zone: a 9 Hz
  hand tremor shows at about a quarter of its size, while a 60°/s turn lags about 24 ms.
- Roll reading: rotation about the screen normal only. The gyro's rate about it (`devicemotion` `rotationRate`) is
  integrated sample by sample. That component is gamma on iOS/WebKit (it reports alpha, beta, gamma about x, y, z)
  and alpha elsewhere (the spec). It is fixed, not auto-detected: PR #21's picker matched the gravity roll and locked
  onto pitch, since pitching moves the gravity roll too. `?gyro=alpha|beta|gamma` and `?gyrosign=-1` override it, to
  test on a device. The gravity roll (the direction of gravity across the screen, from `deviceorientation`'s beta and
  gamma, as in Stack 'Em Up) pulls the integrated roll back over 2 s to cancel drift, but only as far as it's
  trusted: `gravTrust` = min(1, 0.3 / tan(tip back)) × (1 − pitch rate / 8°/s). The pitch rate is the phone's pitch
  and yaw rates smoothed over 0.3 s, so hand tremor doesn't close it. Tipped back, gravity's roll reads a screen roll
  s as about s·(1 − tan(tip back)·tan(pitch)): that leak, pulled in over 2 s, was the lean that moved with pitching.
  Upright the pull is full; tipped back 45° it's 0.3 (drift is corrected about three times more slowly). Pitch and yaw
  never enter the gyro's roll. A quick turn about the phone's long axis with it tipped back 30° reads 1.8° instead of
  gravity's 8.5° (a held one leaks in over a couple of seconds). With no gyro readings, or with `?tilt=gravity` to
  compare, it uses the gravity roll alone, which ignores turning about the vertical but leaks pitch when tipped back
  (the leak above, unfiltered). Relative to a calibrated level either way.
- Coupling: your hands move with you, so leaning right raises the left end and lowers the right end (15 cm per
  radian of lean in stage 1): rolling the phone to balance tips the board, and the thumbs compensate.
- Jostle: rolling the phone faster than about 35°/s pushes the ball along the board, so jerky moves cost you.
- Wind: a deterministic timeline of gusts made from a seed (mulberry32) and indexed by run time, so everyone on the
  same seed gets exactly the same wind. A scored game's real runs use its row's seed (`data-seed`); free play's
  real run uses `?seed=` or a fixed default. Practice gets a random seed
  each time so nobody learns the real run's wind by heart. Gusts are long and steady rather than bursty: each rises,
  holds and falls. Mild ones (peak 0.2, ×0.6–1, +10% a stage) come one after another either way, 5–8 s long (1.5 s
  rise and fall, 2–5 s hold), each starting no sooner than the last one starts to fade, so they never stack; big
  ones (8–11 s: 2.5 s rise and fall, 3–6 s hold) never in the first 45 s, then at most one per 20 s window,
  likelier and stronger each stage (capped at stage 6; practice stays at stage 2's wind). Every window draws the
  same randoms. The wind pushes only the ball, not you, with
  the square of its strength like drag (0.06 m/s² at 1 unit), so mild gusts barely nudge it and a big one sends
  it. The ball is heavy: its push builds up over 0.7 s, so a big gust from calm takes about 1.9 s to move it 1 cm.
  Holding still is safe in a calm, but a big gust rolls the ball into a hole unless you counter it with your
  thumbs, or by leaning into it, which tips the board through the coupling.
  You can see it coming: a red flag on a pole on the beach hangs limp in a calm, flaps, and stretches out downwind
  in a big gust, and white streaks drift across the screen (more, longer and faster with the wind). Both show the
  wind 0.6 s before it pushes, so you can pre-tip the board.
- Stages: every 30 s a new stage ("Stage 2: hands down the rope", shown up in the sky, clear of the board) raises rope sensitivity (+15%) and coupling
  (+25%) per stage, and the wind gets gustier. The HUD shows time (tenths), stage and best time.
- Start gate, in practice and the real run and after every practice respawn: the ball sits locked in the board's
  middle between two red chocks until both ropes are held ("Grab both ropes"); nothing ends it while waiting. Once
  both are held, 3 s to find level: a dashed line fixed across the screen marks true level (line the horizon up
  with it), with "Keep it level" and a shrinking bar. Letting go of a rope goes back to waiting. No wind during the
  gate. Then the line fades, the chocks drop away, the ball is released ("Go!") and the clock and the wind start.
- Flow: Let's go (asks iOS for motion access; calibrates level) → a choice of Practice or Start the real run.
  - Practice: untimed and never over. A dropped ball or a fall goes back through the start gate, and letting go
    of both ropes after the release just lets the board hang low. A coaching box ticks off "Hold both ropes with
    your thumbs" and "Hold the phone upright, still and level" (tipped back under 30°, within 3° of level and
    barely moving); a "Start the real run" button sits under the Practice banner. The Level button recalibrates.
  - Real run: "Hold still" (calibrates), 3-2-1 with the same coaching showing, then grab the ropes, find level,
    release: the timer and the seeded wind start at the release, so everyone's wind lines up. The end card shows
    time, cause, stage and best time, with Practice, Try again and "Done for now" (back to the game's page). In
    free play the best is kept in `localStorage` on the phone; in a scored game it's the server's.
  - Scored (unlimited real runs while open; the best counts): the server keeps the clock. The page posts
    `{"event":"start"}` to `/games/hold-the-line/:gameID/progress` at the ball's release, `heartbeat` every 2 s
    and `{"event":"end","cause":"ball"|"fell"}` when the run is over (letting go of both ropes is "ball"). A run
    lasts from start to end, capped at its last heartbeat + 2.5 s, so a closed tab, a reload or a long stall in
    the background ends it there (a heartbeat after that is refused; a late end still counts only to the cap).
    Only the player's latest run takes heartbeats and an end. The end card shows the server's time.
    shortcut: the physics runs on the phone, so a determined player could post a fake run, as with Tilt Table and
    Stack 'Em Up.
- Points: players rank by best time in tenths, longest first (ties share the place, dense): longest +3, second
  longest +2, and +1 to everyone whose best is more than 15.0 s (exactly 15.0 doesn't), on top of place points.
  - Fixed-step physics (240 Hz) in a `requestAnimationFrame` loop.
- `?debug` (bare) on a desktop: arrow keys tilt the phone a degree at a time; the mouse sets a rope and leaves it
  held; `__htl.seek(t)` jumps the run clock (and the wind with it). `?debug=1` on a phone keeps normal play. Both
  show a readout top left: the rotationRate alpha/beta/gamma (deg/s), the axis and sign in use, the tip back, the
  smoothed pitch rate and the gravity trust, then the gravity roll, the fused (gyro) roll and the lean.

## Tuning

Constants are at the top of `hold-the-line.js`. A node self-check (not committed, `artifacts/hold-the-line-check.js`) of
the physics block, from the release, 20 wind seeds each: with no input the run ends in 0.2 s (both ropes slack);
thumbs and phone held dead still with the board level survive 2 minutes in a calm, and with wind lose the ball to a
big gust (53–132 s, all within 10 s of a big one's start; a big gust never leans you more than the wobble); countering
on 300 ms-old views survives 4 minutes of gusts on every seed, either with the thumbs (phone still) or by leaning
(ropes still, at most 1.7° of roll). 8.5° of roll falls off the beam. The gate never ends a run and holds the clock
and wind. Feel, 60 Hz gyro and 120 Hz frames: a 60°/s turn lags 24 ms, a 0.3° 9 Hz tremor shows 0.05° rms of its
0.21°, and a 10° sway has no steps.

Pitch, on synthetic attitudes with the phone's own horizontal axis as the pitch (tipped back 30–70°, a 3–5° screen
roll, pitched ±20° at 0.5–2 Hz for 20 s, rotationRate as iOS (gamma) and as the spec (alpha) report it, with sensor
noise; the lean change is the pitched run minus the still one): PR #21 moved the lean 78° (the picker locked onto
pitch, on either mapping); with the right axis but the full gravity pull, 6.4°; now 0.50° at worst on both. A real
5° turn in the screen plane, tipped back 45°, leans 15.3° (leanFor 15.5°), as before. Drift, a 0.1°/s gyro bias with
the phone still for 60 s: upright −0.17° (as before), tipped back 45° −0.63° (was −0.17°), and −0.44° with a 0.3°
9 Hz shake. A 10° clockwise turn reads right side down; no screen-normal rate means gravity alone.

## Open questions

- Is it fun, and is GAIN 2.5 right? Is the fixed axis right on iOS (gamma) and Android (alpha)? Check on a device
  with `?debug=1`: the rate that moves when you turn the phone in its own plane should be the axis in use, and the
  pitch should move the other two. `?gyro=` forces another axis. The bias drift (tipped back) is untested on a device.
- Is a 0.6 s warning from the flag and streaks enough to brace for a big gust?
