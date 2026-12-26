# Fire Making

Status: done

## Goal

A portrait-only, first-person Survivor-style fire-building game for phones, serving as Season 51's Episode 13 finale
scored game (`+1` for burning the rope, `+3` fastest, `+2` second fastest; one timed run with no pre-game practice;
free play opens once a game closes, and is always available to admins).

## Scope

- Database migration `050_fire_making.sql` (`fire_games`, `fire_plays`), admin API (`POST /instances/:id/fire-games`,
  `POST /fire-games/:id/resolve`), progress endpoint (`POST /games/fire-making/:gameID/progress`), results in
  `GET /instances/:id/game-results/:episode`, `/scheduled-games`, `/games` hub, player profiles, automatic cutoff
  resolution, and `probst` (`seasons/51.yaml` week 13, `games/fire_making.md`, `next-game.md`).
- `GET /games/fire-making` and `GET /games/fire-making/:gameID`: serves the standalone portrait board while the game is
  open and the player hasn't finished (with `Cache-Control: no-store`, `?v=<fireBuild>`, and resume attributes —
  saved stage, fire-outs and play time — on reload), otherwise renders `site/fire_making.html` with the player's run
  and (after close) results.
  Free play (`?practice=1`) is open to admins anytime and to all players once a game closes.
- Phones-only gate (`pointer: coarse` + `DeviceMotionEvent` + motion permission/sensor check); desktop `Hold to blow`
  and `Space` fallback are disabled on scored runs (available only with `?debug`). No `Restart` button during scored
  runs. A scored run is timed by play time: the page sends its running clock (`elapsed_ms`) with every save and a 5 s
  heartbeat, the clock pauses while the page is hidden, and a reload resumes the same run at the start of its saved
  stage with its fire-outs and clock (`fire_plays.active_ms`, migration `052`). Finished runs keep
  `finished_at - started_at` as their time; a play-timed finish sets `started_at = finished_at - active_ms`.
- Admin "Test Fire Making" panel on `/games` linking to `/games/fire-making?practice=1`.
- Assets under `internal/httpapi/site/assets/fire-making.{html,js,css}`, reusing Tilt Table's card/HUD/stamp styles,
  Stack 'Em Up's portrait lock ("Turn your phone upright" in landscape), and iOS `DeviceMotionEvent.requestPermission()`
  flow, set at Survivor Tribal Council at night (thatched tiki pavilion, carved pillars, curved benches, central fire
  pit, flickering torches, raised cast-iron fire bowl with bamboo uprights, rope, and spring-up tribe flag).
- Compact wooden supply table at the bottom (~18.5% height) with strictly phased items (no `TOOLS`/`WOOD` split).
- Subtle synthesized Web Audio foley tuned for phone speakers (iOS `"playback"` audio session + post-permission resume,
  no constant background noise bed — only soft distant crinkling fire pops, rhythmic metallic *tink tink tink* magnesium
  chipping, sweeping *shhhiink* flint strikes, speed-scaled subtle hand-fan puffs *pfft / pffffffft / pft pft pft*,
  soft wood clack, smothering hiss, ignition, fire out, and a Survivor-style tribal drum + vocal chant win sting) with
  an `SFX` / `Muted` HUD toggle.
- Best time kept in `localStorage` (`fire-making-best`).

## Gameplay

Four strictly sequential phases; only the current phase's items appear on the small wooden table in front of you, with
a one-line coaching hint at the top and one progress/speed meter above the table:

1. **Shavings (`1/4`)**: place the magnesium block onto the rim of the iron fire bowl above the coconut-husk nest, then
   scrape the machete across it to pile shavings onto the tinder. "Strike flint" unlocks at `SHAVE_MIN` (`0.2`); a full
   pile (`1.0`) advances automatically.
2. **Flint (`2/4`)**: the magnesium block flips onto its dark flint spine angled down into the husk, and the machete
   sits ready on the table. Drag the machete firmly down the flint within the speed band (`V_SLOW` 2.5 to `V_FAST` 7.0
   flint-lengths/s), aiming for the highlighted middle sweet spot: too slow throws nothing, too fast throws few and
   sprays wide, and strokes near the center of the band throw more sparks with sharply higher catch quality
   (`BAND_EDGE = 0.68`, `SPARK_CATCH = 0.048`, ~5× catch chance vs. band edges).
3. **Blow (`3/4`)**: fan the phone front-to-back along the screen normal (`devicemotion` z-axis oscillation over
   `FAN_WINDOW` s requiring `FAN_HALVES` half-swings so single jerks are ignored). Players can also drag extra **hessian**
   tinder bundles from the table onto the glowing ember (up to `HESSIAN_MAX = 3`) to speed up catching and burst into a
   stronger starter flame. Stopping lets the ember die; wild over-fanning (`> AIR_WILD`) on a fragile ember
   (`< EMBER_FRAGILE`) blows it out. Desktop/denied-motion fallback: hold `Blow` or `Space`.
4. **Build (`4/4`)**: varied sticks across all four thicknesses (`1` twigs → `2` finger sticks → `3` wrist branches →
   `4` big logs, length 0.6–1.0) stock across the small table, keeping all four tiers represented so players can always
   ladder up or recover. Placed wood stacks upward into a teepee rising out of the iron bowl toward the rope. Each tier
   has its own ignition threshold (`NEED`: `1.0 / 3.8 / 8.2 / 13.5`) and flame-height ceiling (`CAP_H`: `5.6 / 10.8 /
   16.4 / 26.0`), so smaller wood alone caps well below `ROPE_H` (`20`) and players must genuinely ladder all the way
   up to big logs (`d=4`). Adding wood too thick for the current fire chokes and chills it: a giant log on a tiny fire
   smothers it out, while a slightly-too-big stick diminishes the fire into a struggling smaller flame without
   necessarily killing it. Small/diminished fires (`< SMALL_END`, `8.2`) remain fannable — and still vulnerable to wild
   over-fanning (`< BLOWOUT_H`, `3.8`) — so a player can fan a diminished fire back to life and re-ladder, while fanning
   fades quadratically to zero by stage 3 (`NEED[3] = 8.2`) so bigger fires don't need fanning and stage 3–4 logs are
   unaffected.
5. **Win & setbacks**: holding `heat >= ROPE_H` (`20`) for `ROPE_BURN` (`4.5 s`) chars and snaps the horizontal rope,
   releasing the tribe flag upward and stopping the clock. If the ember or flame dies (smothered, starved, or blown out),
   you start all over at `1/4 Shavings` with a fresh husk (clock keeps running). A `Restart` button in the HUD resets at
   any time.

## Verification

- Model self-check (`artifacts/fire-making-check.js`, not committed):
  - Shavings vs ignition (mid-band 0.8-len stroke): `S=0.2` → 3.4%/stroke (~29.8 strokes), `S=0.5` → 12.7% (~7.9),
    `S=0.8` → 24.1% (~4.1), `S=1.0` → 32.1% (~3.1).
  - Speed band: `v=2.4` slow (0 sparks), `v=4.2` good (16/len, 85% land), `v=10` fast (7.84/len, 29% land).
  - Fanning: single jerk `0.00 m/s²`, steady gentle (`6 m/s² @ 1.8 Hz`) → `5.63 m/s²` (`flame` in 8.8 s), no air →
    `died` in 4.8 s, wild (`30 m/s² @ 2.5 Hz`) → `28.6 m/s²` (`blown` in 0.47 s).
  - Laddering & smothering: 1 giant log (`d=4`) on a fresh flame (`heat=1.4`) smothers it out in 0.47 s; a slightly too
    big branch (`d=3`) on a twig fire diminishes it without killing it, and fanning + re-laddering recovers and ignites
    it; spamming `d=1..3` without `d=4` caps at `16.0 < ROPE_H (20)`.
  - Build fanning: wild fanning (`32 m/s²`) blows out a small fire in 0.70 s; at stage 3 (`heat = 8.2`) and above
    (`heat = 12`), `air = 0`, `7`, and `32` produce identical heat (`smallness(8.2) = 0`).
  - Full-run simulations (20 seeds): good player with small-fire fanning 20/20 won, median **63.4 s** (61.8–71.2 s, 0.00
    outs); good player without build fanning 20/20 won, median **64.9 s**; first-try player 15/20 won, median **145.3 s**
    (103.4–278.8 s, 1.45 avg outs).
- Mobile-portrait (`390×844`) Playwright screenshots captured and visually checked under
  `artifacts/fire-making-{1-intro,2-shave,3-spark,4-blow,5-build,6-win}.png` with zero console/page errors.
- Untested on physical hardware: real-phone `devicemotion` z-axis fanning feel, threshold tuning, and phone speaker SFX
  loudness on iOS/Android.
