# Free Play Arcade & Seeded Free the Block

Status: planning

## Goal

Open all 8 solo games for immediate Free Play with fresh random seeds on every run, add infinite Easy/Medium/Hard seeded puzzles to Free the Block, record free-play completions in a dedicated table isolated from season scoring, enforce an in-season completion lock so players cannot practice before finishing their open season game, and visually distinguish Season (Scored) vs. Free Play (For Fun) across the site.

## Requirements (User + Answers)

1. **Free the Block Free Play**: infinite seeded puzzles, new random seed on each start, user chooses Easy / Medium / Hard difficulty.
2. **All 8 solo games in Free Play**: Free the Block, Fire Making, Hold the Line, Stack 'Em Up, Tilt Table, Inside Track, Castawordle, and Island Scramble (Press the Button and Pick Your Champion stay season-only).
3. **Immediate availability with in-season completion gate**: available immediately to all signed-in users (including non-members), except season members with an open, incomplete in-season game of that kind must complete their season game first.
   - Single-run games (`free_the_block`, `fire_making`, `tilt_table`, `stack_em_up`, `inside_track`, `castawordle`, `scramble`): locked while an open episode game exists and the player has not finished it; unlocks as soon as they finish (even before cutoff).
   - Multi-run game (`hold_the_line`): unlimited scored attempts count until cutoff, so free play locks while a season Hold the Line game is open and unlocks once it closes.
   - Admins (`data.Admin`) bypass the free-play lock so they can always test boards (matching existing admin test flows).
4. **Dedicated Free Play Data**: new migration `051_free_play_runs.sql` with a standalone `free_play_runs` table keyed by `discord_user_id` (not `participant_id`, so non-members work too). Free play NEVER reads/writes season game/play/ledger tables.
5. **Random seeding per start across all 8 free-play games** (scored season mode untouched):
   - Free the Block: Go procedural 4×5 Klotski generator + exact BFS optimum solver (`internal/freetheblock`), supporting 2×2 idol, 1×2 vertical, 2×1 horizontal, and 1×1 soldiers; Easy (6–12 opt moves), Medium (16–26 opt moves), Hard (32–85 opt moves). Served via `GET /games/free-the-block/puzzle?difficulty=...&seed=...` and embedded initial board.
   - Hold the Line: fresh random seed on every free-play real run (fixing the fixed `WIND_SEED = 1` default in `hold-the-line.js` when `!ACTION` and no `?seed=`).
   - Fire Making: already uses fresh random seed per run (`newFire`), plus seeded free-play breeze/stick variation.
   - Tilt Table: seeded procedural obstacle layout (passable staggered rails + randomized mounds + shuffled cup colors) per free-play run; scored keeps `SCORED`.
   - Stack 'Em Up: random seeded Survivor word (6–9 letters from curated list) per free-play run; scored keeps `SURVIVOR`.
   - Inside Track: seeded track angles/lengths/colors per free-play run; scored keeps fixed `TRACKS`.
   - Castawordle: `GET /games/castawordle?practice=1` + `POST /games/castawordle/free/guess` (stateless HMAC-signed puzzle token derived from server secret, random common 5-letter word from curated pool validated against full SCOWL dictionary; zero rows written to `castawordle_games`/`castawordle_plays`).
   - Island Scramble: `GET /games/scramble?practice=1` + `POST /games/scramble/free/check` (stateless HMAC-signed puzzle token, random Survivor phrase from ~40-phrase bank + 3–6 random decoys + seeded tray shuffle; zero rows written to `scramble_games`/`scramble_plays`).
6. **Visual distinction across the website**:
   - `/games` hub: Season section first (for members) with warm torch/scored badges (`Scored · Counts for <Season>`), clearly separated from a collapsible **Free Play · For Fun** arcade section with distinct cool-teal styling, `"Not scored · Random seed"`, personal best summary from `free_play_runs`, and explicit locked card state (`Finish Episode N first →`) linking to the open season game when gated.
   - Every game page (all 8): unmistakable mode pill in HUD / intro / end card distinguishing **Season · Scored** (warm gold/crimson) vs. **Free Play · For Fun** (cool teal/slate), plus seed/difficulty info and a clear "Back to Games" link.
   - `/me` / profile: label the existing season game list clearly as `"Season games"` so it is never confused with free play.

## Planned Integration Test Updates (for Advisor Review)

Existing integration tests that currently assert the old "free play locked until a game closes" or "Inside Track free play open while player has unplayed open game" behavior will need targeted assertion updates to match the new user-requested rule:
- `tilt_table_integration_test.go`:
  - `:66` (`fast` before any game exists): old expected 303 redirect; new expects 200 free-play board (no `data-action`).
  - Keep `:97`, `:100` unchanged (while open & unfinished, `fast` is gated into scored board and hub omits `?practice=1`).
  - Add assertion: once `fast` finishes while still open, `?practice=1` unlocks (200, no `data-action`).
- `stack_em_up_integration_test.go`: same as Tilt Table (`:66` becomes 200 free play before any game exists; `:97`, `:100` stay locked while open & unfinished; add unlock-after-finish check).
- `fire_making_integration_test.go`:
  - `:70` (`fast` before game opens): old expected 303; new expects 200 free play.
  - `:108`, `:111` (`outsider` while a season game is open): outsider has no season game, so free play IS immediately available (200 free play board, hub shows `?practice=1`, still no season section).
  - Keep `:101`, `:104` unchanged (`fast` with open unfinished game stays gated!).
- `hold_the_line_integration_test.go`:
  - `:66` (`long` before any game exists): old expected 303; new expects 200 free play.
  - Keep `:110` unchanged (while Hold the Line is open, `long` stays locked out of free play because unlimited scored runs count until cutoff).
- `track_integration_test.go`:
  - `:93` (`ace` while Inside Track is open & unfinished): old expected 200 unscored; new expects gated (falls through to open scored game with `data-action`), then add check after `ace` finishes that `/games/inside-track?practice=1` returns 200 unscored!
- Keep all scoring, ledger, anti-cheat, replay, and resolution assertions across all tests 100% untouched.

## Verification

- Unit tests: `internal/freetheblock` generator/solver tests across Easy/Medium/Hard seeds (validity, exact optimum bands, determinism, speed); free-play Castawordle/Scramble token & check unit tests; `site_test.go` template/auth return-to checks.
- Integration tests: all existing integration tests + new tests covering `free_play_runs` persistence, personal bests, non-member access, in-season lock/unlock across games, and zero leakage into season tables.
- JS self-checks / node syntax & logic tests for procedural generators (Tilt Table, Inside Track, Stack 'Em Up, Hold the Line, Free the Block).
- Full `golangci-lint run`, `go test ./...`, `go build ./cmd/server`, and integration suite if Postgres is available.
