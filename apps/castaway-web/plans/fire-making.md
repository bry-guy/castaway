# Fire Making (admin-only prototype)

Status: done

## Goal

A portrait-only, first-person Survivor-style fire-building prototype for Bryan to playtest on his phone before making
it Season 51's week 12 scored game. Client-only, unscored, no database migration, no probst or season-file changes.

## Scope

- `GET /games/fire-making` (admin-only; 404 for everyone else): standalone portrait game page served with
  `Cache-Control: no-store` and a content-hash `?v=<fireBuild>` query string on `fire-making.js` and `fire-making.css`.
- Admin-only "Test Fire Making" panel on `/games` linking to `/games/fire-making`.
- Assets under `internal/httpapi/site/assets/fire-making.{html,js,css}`, reusing Tilt Table's card/HUD/stamp styles,
  Stack 'Em Up's portrait lock ("Turn your phone upright" in landscape), and iOS `DeviceMotionEvent.requestPermission()`
  flow, set at Survivor Tribal Council at night (thatched tiki pavilion, carved pillars, curved benches, central fire
  pit, flickering torches, raised cast-iron fire bowl with bamboo uprights, rope, and spring-up tribe flag).
- Compact wooden supply table at the bottom (~18.5% height) with strictly phased items (no `TOOLS`/`WOOD` split).
- Minimal synthesized Web Audio sound effects (gentle foley for scraping, flint sparks, blowing, crackle, ignition,
  fire out, and win chime) with an `SFX` / `Muted` HUD toggle.
- Best time kept in `localStorage` (`fire-making-best`).

## Gameplay

Four strictly sequential phases; only the current phase's items appear on the small wooden table in front of you, with
a one-line coaching hint at the top and one progress/speed meter above the table:

1. **Shavings (`1/4`)**: place the magnesium block onto the rim of the iron fire bowl above the coconut-husk nest, then
   scrape the machete across it to pile shavings onto the tinder. "Strike flint" unlocks at `SHAVE_MIN` (`0.2`); a full
   pile (`1.0`) advances automatically.
2. **Flint (`2/4`)**: the magnesium block flips onto its dark flint spine angled down into the husk, and the machete
   sits ready on the table. Drag the machete firmly down the flint within the speed band (`V_SLOW` 2.5 to `V_FAST` 7.0
   flint-lengths/s): too slow throws nothing, too fast throws few and they spray wide. Each landed spark catches with
   probability `SPARK_CATCH * shavings^SHAVE_EXP * quality`, with immediate speed feedback and a live speed-zone meter.
3. **Blow (`3/4`)**: fan the phone front-to-back along the screen normal (`devicemotion` z-axis oscillation over
   `FAN_WINDOW` s requiring `FAN_HALVES` half-swings so single jerks are ignored). Gentle steady fanning grows the
   ember into a flame; stopping lets it die; wild over-fanning (`> AIR_WILD`) on a fragile ember (`< EMBER_FRAGILE`)
   blows it out. Desktop/denied-motion fallback: hold `Blow` or `Space`.
4. **Build (`4/4`)**: varied sticks (thickness 1–4, length 0.55–1) stock across the small table from shuffled bags (first
   deal starts with twigs so a fresh flame isn't starved). Placed wood stacks upward into a teepee rising out of the
   iron bowl toward the rope. Thin sticks catch fast and burn out fast; thick logs need a strong fire (`heat >= IGN * d`)
   or they soak up heat (`ABSORB * d^2 * l`) and smother it. Fanning boosts heat by up to `AIR_BOOST` (30%).
5. **Win & setbacks**: holding `heat >= ROPE_H` (`16`) for `ROPE_BURN` (`3.5 s`) chars and snaps the horizontal rope,
   releasing the tribe flag upward and stopping the clock. If the ember or flame dies, you start all over at `1/4
   Shavings` with a fresh husk (clock keeps running). A `Restart` button in the HUD resets at any time.

## Verification

- Model self-check (`artifacts/fire-making-check.js`, not committed):
  - Shavings vs ignition (mid-band 0.8-len stroke): `S=0.2` → 3.4%/stroke (~30 strokes), `S=0.5` → 12.7% (~7.9),
    `S=0.8` → 24.1% (~4.1), `S=1.0` → 32.1% (~3.1).
  - Speed band: `v=2.4` slow (0 sparks), `v=4.2` good (16/len, 85% land), `v=10` fast (7.84/len, 29% land).
  - Fanning: single jerk `0.00 m/s²`, steady gentle (`6 m/s² @ 1.8 Hz`) → `5.63 m/s²` (`flame` in 8.8 s), no air →
    `died` in 4.8 s, wild (`30 m/s² @ 2.5 Hz`) → `28.6 m/s²` (`blown` in 0.47 s).
  - Smothering: 2 thick logs (`d=4`) on a fresh flame (`heat=1.2`) flag smothering and kill the fire in 0.38 s.
  - Full-run simulations (20 seeds): good player with fanning 20/20 won, median **37.7 s** (36.8–45.2 s, 0.00 outs);
    good player without build fanning 19/20 won, median **41.3 s**; first-try player 20/20 won, median **99.8 s**
    (66.1–246.1 s, 1.00 avg outs).
- Mobile-portrait (`390×844`) Playwright screenshots captured and visually checked under
  `artifacts/fire-making-{1-intro,2-shave,3-spark,4-blow,5-build,6-win}.png`.
- Untested on physical hardware: real-phone `devicemotion` z-axis fanning feel and threshold tuning on iOS/Android.
