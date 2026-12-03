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
- Smoothing: the roll is read every animation frame and run through a One Euro filter (cutoff 1.2 Hz at rest,
  rising 12 Hz per rad/s of speed), with no dead zone.
- Roll reading: rotation about the screen normal only, from `deviceorientation`'s full attitude. Each sample's
  alpha/beta/gamma give the spec's rotation matrix R = Rz(α)·Rx(β)·Ry(γ) (`attitude`); the turn since the previous
  sample in the phone's own frame, Rprevᵀ·R, has a component about the screen normal (`screenTurn`), and the roll is
  their sum (a gap over 0.25 s isn't counted). On iOS that attitude is CoreMotion's own fusion of gyro, accelerometer
  and compass, so there is no axis or sign to guess, no units and no drift correction: pitching (top toward or away
  from you) and turning side to side about the phone's long axis never move it, upright or tipped back. It starts at
  the gravity roll and is relative to a calibrated level. With no alpha, or with `?tilt=gravity` to compare, it uses
  the gravity roll alone (the direction of gravity across the screen, from beta and gamma, as in Stack 'Em Up), which
  leaks pitch when tipped back. Limit, by design: turning about the world's vertical with the phone tipped back is
  partly a turn in the screen plane (× sin of the tip back) and moves the roll; only an upright phone ignores it.
  - History: PRs #18, #21 and #23 integrated `devicemotion` `rotationRate` (axis guessing, then gamma fixed on iOS,
    which matches WebKit: `WebCoreMotionManager.mm` passes CoreMotion's x, y, z as alpha, beta, gamma) and pulled it
    toward the gravity roll. On Bryan's iPhone pitching still spun the view after each. Those PRs never bumped the
    script's `?v=6`, so a phone could run an older build (PR #18's alpha on iOS is the pitch rate). The game page is
    now `no-store` and its script and stylesheet URLs carry a hash of their contents (`holdBuild`), which the
    `?debug=1` readout shows.
- Coupling: your hands move with you, so leaning right raises the left end and lowers the right end (15 cm per
  radian of lean in stage 1): rolling the phone to balance tips the board, and the thumbs compensate.
- Jostle: rolling the phone faster than about 35°/s pushes the ball along the board, so jerky moves cost you.
- Wind: a deterministic timeline of gusts made from a seed (mulberry32) and indexed by run time, so everyone on the
  same seed gets exactly the same wind. A scored game's real runs use its row's seed (`data-seed`); free play's
  real run uses `?seed=` or a fixed default. Practice gets a random seed
  each time so nobody learns the real run's wind by heart. Gusts are long and steady rather than bursty: each rises,
  holds and falls. Mild ones (peak 0.16, ×0.6–1, +10% a stage) come one after another either way, 8–12 s long (2 s
  rise and fall, 4–8 s hold), each starting no sooner than the last one starts to fade, so they never stack; big
  ones (12–16 s: 3 s rise and ease-off, 6–10 s hold) never in the first 30 s, then at most one per 20 s window,
  likelier each stage and stronger the later they come: +120% of their base peak per 30 s of run time after 30 s
  (`BIG_GROW`; growth capped at stage 6's start, practice at stage 2's), so sooner or later one is more than you can
  hold. Every window draws the same randoms. The wind pushes only the ball, not you, with the square of its
  strength like drag (0.18 m/s² at 1 unit, 3× PR #21's; mild gusts push 1.9× harder than before). The ball is
  heavy: its push builds up over 0.7 s. A big gust rolls the ball into a hole unless you counter it with your
  thumbs, or by leaning into it, which tips the board through the coupling.
  You can see it coming: a red flag on a pole on the beach hangs limp in a calm, flaps, and stretches out downwind
  in a big gust, and white streaks blow across the screen the way the wind blows (more, longer, thicker and faster
  with the wind; they used to slip left every frame whatever the wind). Both flip with the wind and show it 0.6 s
  before it pushes, so you can pre-tip the board. + wind blows right and pushes the ball right.
- Sway: the board sways on its ropes all the time, wind or no wind, at most 2.5° of tilt, easing in over 2 s from
  the release. It's three slow sines (base periods 9.1, 4.3 and 2.3 s) whose rates and shared size wander on smooth
  seeded noise (quintic-eased random knots 5 s apart; 7 s for the size): each sine runs up to 60% faster or slower
  than its base, and the size drifts between 30% and 100%, so it never settles into a rhythm (seed 5 over 5 min: 10 s
  peaks 0.85–2.1°, upward crossings 1.3–9.8 s apart). Phases and noise come from the wind seed, so everyone on a seed
  gets the same sway.
- Stumbles: now and then something knocks you sideways. "Whoa!" pops up in the sky on the side you're about to tip
  toward, with a soft glow and a down-arrow over the other rope (lower that side of the phone to push back), 0.7 s
  before your lean gets an extra push that way, smoothstepped up to its angle over its ramp and held. Your own roll
  still counts, so you push back the whole time. The push's lurch through your hands also kicks the ball its way
  (2.5 m/s per radian of push, spread over the ramp), and the lean drags the ropes as usual, so an uncountered
  stumble drops the ball: the first in about 2 s, later ones in 0.7 s. Once the push is in and your net lean has
  stayed within 1° of level for 0.2 s, "Level!": the push and your correction go together (where you now hold the
  phone becomes level, any leftover easing out over 0.3 s), so you're level without holding the correction and the
  view doesn't jump. Not level by the next stumble? Its push lands on top of the last one's. Seeded like the wind
  (practice: random): the first 15–20 s in, then one every 12–25 s, the gaps up to 30% shorter and the pushes deeper
  and quicker as the run goes on, from about 5° over 1.2 s to 20° over 0.4 s at 120 s (practice stops at stage 2's).
  Before 75 s none peaks in a big gust's hold (it moves to after the gust), and never three the same way in a row,
  since each Level! moves where level is held.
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
  show a readout top left: the build hash and the live path (`orientation`, or `gravity` as the fallback), the
  phone's turn rates about its x, y and z axes from the orientation (deg/s; z is the screen normal), the raw
  rotationRate alpha/beta/gamma (for comparison only), the tip back and gravity roll, the roll, the lean and the
  stumbles' trim (how far level has moved), then the stumble: in how long the next one comes (or `push`, or `hold`
  with how long you've been level), its run time, signed angle and ramp.

## Tuning

Constants are at the top of `hold-the-line.js`. A node self-check (not committed,
`artifacts/hold-the-line-play-check.js`) runs the physics block from the release on 20 seeds with simulated players:
they see the state 300 or 150 ms late, steer the ball back with their thumbs (PD, not allowing for the lean's drag)
tilting the board at most 7° or 11.5°, with a smooth thumb tremor (5% or 3% of the grip's travel) that later stages'
touchier ropes magnify, and roll the phone back against the lean they see (outside a 0.4° deadband, the lean gone in
about 0.5 or 0.3 s, a 0.1° tremor). They don't use the "Whoa!" warning, so real players should do better. With no
input the run ends in 0.2 s. 300 ms: 42–79 s, median 61 (every seed past 15 s; 9 of 20 end mid-stumble). 150 ms:
56–96 s, median 83 (4 of 20 mid-stumble); the faster player's median is about 35% longer. Before stumbles (PR #26)
both lasted a median of 76–77 s, every run ending in a big gust. Holding the phone still (thumbs only) the 300 ms
player lasts a median of 58 s. Hands and phone dead still on a calm board, the first stumble drops the ball (15–22 s).
The older self-check (`artifacts/hold-the-line-check.js`, PR #23's
gyro era) also found: 8.5° of roll falls off the beam. The gate never ends a run and holds the clock
and wind. Feel, 60 Hz samples and 120 Hz frames: a 60°/s turn lags 24 ms, a 0.3° 9 Hz tremor shows 0.05° rms of its
0.21°, and a 10° sway has no steps.

Tilt (`artifacts/hold-the-line-orient-check.js`, not committed) models iOS as WebKit does: true attitudes are turned into
alpha/beta/gamma by `WebCoreMotionManager.mm`'s own branches and sampled at 60 Hz. Upright and tipped back 30, 50 and
70°, at two headings: pitching ±20° or turning side to side ±20° about the phone's long axis leans 0.000°; a ±15°
screen-plane turn is tracked exactly, also while pitching; pitching through upright (beta 70–110°) leans 0.000°; a
clockwise turn reads + in both the roll and the gravity roll. Turning ±20° about the vertical tipped back 50° rolls
±15.3° (20·sin 50°), as expected.

## Open questions

- Is it fun, and is GAIN 2.5 right? Check on a device with `?debug=1`: the readout should show this build's hash
  and `path orientation`; turning the phone in its own plane should move `turn z`, and pitching should move only x.
- Is a 0.6 s warning from the flag and streaks enough to brace for a big gust?
