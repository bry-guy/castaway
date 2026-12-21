{ // own block: page scripts share one global scope
// Hold the Line, first person, phone held upright in both hands. You stand on a balance beam on
// the beach, looking out to sea at a board hanging in front of you on two ropes, a ball on it and a hole near
// each end. The ropes run down to your hands: each thumb holds one rope's grip at the bottom of the screen, and
// pulling a grip down raises that end of the board; let go and that rope goes slack and its end drops. The phone
// is your balance: your lean follows the phone's roll in the screen plane directly (leanFor); the whole view
// tilts with it, and too far a lean is a fall off the beam. The ball waits locked in the board's middle until both
// ropes are held and you've found level for a moment. Every lean drags the ropes (your hands move with you) and
// tips the board, and a jerky phone jostles the ball. The board sways on its ropes all the time (seeded, like the
// wind), so the ball never sits still. Ball in a hole, or a fall, ends the run. Every
// 30 s a new stage makes the ropes touchier, the lean drag stronger and the wind gustier. The wind comes from a
// seeded timeline indexed by run time, so everyone on the same seed gets the same gusts; a flag on the beach and
// streaks in the air show it a moment before it pushes the ball (only the ball: counter it with your thumbs, or by
// leaning to tip the board).
const DEG = Math.PI / 180;
const BOARD_L = 1.0, HOLE_IN = 0.4, HOLE_W = 0.065; // the board (m); each hole from HOLE_IN to HOLE_IN + HOLE_W from its middle
const BALL_R = 0.03;
const RANGE = 0.24;            // how far a pulled rope lifts its end (m)
const SLACK_H = -0.08;         // where a slack rope's end drops to, below the range
const ROPE_RESP = 10;          // how fast a held end follows the thumb (1/s)
const SLACK_V = 1.2;           // how fast a slack end drops (m/s)
const MAX_BOARD = 20 * DEG;    // the board's tilt, at most
const BALL_G = 3.0;            // the ball's pull along a tilted board, g·sin(tilt) slowed down (m/s²)
const ROLL = 0.25;             // rolling friction (1/s): it coasts, so a late correction overshoots
const GAIN = 2.5;              // your lean per unit of phone roll: holding a phone upright is easy, so it's magnified
const SMALL_GAIN = 2, SMALL_W = 1.5 * DEG; // extra lean per unit of roll at level, fading out over SMALL_W (gone by ~8°), so a tremor shows
// The roll's One Euro filter: a low-pass whose cutoff (Hz) rises with speed (Hz per rad/s), so it's steady at rest
// and has no lag in a turn; EURO_D smooths the speed it reads.
const EURO_MIN = 1.2, EURO_BETA = 12, EURO_D = 1;
const WOBBLE = 0.6 * DEG;      // a gentle sway in your stance
// The board's own sway, wind or no wind: three slow sines (base periods SWAY_T s, weights SWAY_W) whose rates and
// shared size wander on smooth seeded noise (knots SWAY_K s apart): each sine runs up to SWAY_RATE faster or slower
// than its base, and the size drifts between SWAY_LOW and 1 of SWAY, so it never settles into a rhythm. Phases and
// noise come from the game's seed, so everyone on a seed gets the same sway; it eases in over 2 s from the ball's
// release. At most SWAY of tilt: slow enough to see coming, but left alone it rolls the ball into a hole.
const SWAY = 2.5 * DEG, SWAY_T = [9.1, 4.3, 2.3], SWAY_W = [1, 0.7, 0.35], SWAY_K = 5, SWAY_RATE = 0.6, SWAY_LOW = 0.3;
// Stumbles: now and then something knocks you sideways. "Whoa!" pops up on the side you're about to tip toward WHOA s
// before your lean gets an extra push that way, smoothstepped up to its angle over its ramp and held. Your own roll
// still counts, so you push back the whole time; once the push is in and your net lean has stayed within LEVEL_TOL
// of level for LEVEL_HOLD s, "Level!": the push and your correction go together (where you now hold the phone
// becomes level, any leftover easing out over LEVEL_EASE s), so you're level without holding it. Not found level by
// the next stumble? That one's push adds to this one's. Seeded like the
// wind (practice: random). The first comes STUMBLE_FIRST to +STUMBLE_FIRST_VAR s in, then one every STUMBLE_GAP to
// +STUMBLE_GAP_VAR s, the gaps up to STUMBLE_TIGHTEN shorter and the pushes deeper and quicker as the run goes on:
// about STUMBLE_MIN over RAMP_SLOW s at first, up to STUMBLE_MAX over RAMP_FAST s from STUMBLE_FULL s (practice
// stops at stage 2's). Before STUMBLE_CLEAR s none peaks in a big gust's hold. Uncountered, a push drags the ropes
// (the lean's coupling) and rolls the ball off.
const LURCH = 2.5;             // the push's lurch through your hands kicks the ball its way: m/s per radian of push
const WHOA = 0.7, LEVEL_TOL = 1 * DEG, LEVEL_HOLD = 0.2, LEVEL_EASE = 0.3;
const STUMBLE_FIRST = 15, STUMBLE_FIRST_VAR = 5, STUMBLE_GAP = 12, STUMBLE_GAP_VAR = 13, STUMBLE_TIGHTEN = 0.3;
const STUMBLE_MIN = 5 * DEG, STUMBLE_MAX = 20 * DEG, RAMP_SLOW = 1.2, RAMP_FAST = 0.4, STUMBLE_FULL = 120, STUMBLE_CLEAR = 75;
const ORIENT_GAP = 0.25;        // s: a longer gap between orientation samples isn't counted as a turn (see screenTurn)
const LEVEL_S = 3;             // the start gate: seconds to find level, both ropes held, before the ball is released
const FALL_ROLL = 8 * DEG;     // past this much phone roll's lean you fall off the beam
const JOLT_MIN = 0.6, JOLT = 0.12; // phone roll faster than this (rad/s) jostles the ball: m/s² per rad/s over it
const MAX_TILT = 30 * DEG;     // phone roll used
const STAGE_S = 30;
// Stage 1's coupling (m of rope per radian of lean); each stage adds to rope sensitivity (thumb → height) and coupling.
const K0 = 0.15;
// Wind, in units where 1 is a big gust's typical peak at BIG_AFTER; + blows right (and pushes the ball right). Mild gusts come one after another either way,
// each starting no sooner than the last one starts to fade, so they never stack; big ones never before BIG_AFTER s,
// then at most one per BIG_EVERY s window, likelier each stage and stronger by BIG_GROW of their base every STAGE_S s
// of run time (the growth stops at WIND_STAGES' start, or stage 2's in practice): sooner or later one is too much.
const WIND_SEED = 1;                    // free play's real-run seed unless ?seed=; a scored game serves its own (data-seed)
const MILD = 0.16, MILD_RISE = 2, MILD_HOLD = 4, MILD_HOLD_VAR = 4, MILD_GAP = 3; // mild gusts' peak (×0.6–1); rise (and fall) s, hold MILD_HOLD to +MILD_HOLD_VAR s (8–12 s in all); up to MILD_GAP s more after one starts to fade, stage 1
const BIG = 1.0, BIG_AFTER = 30, BIG_EVERY = 20, BIG_CHANCE = 0.4, BIG_GROW = 1.2; // big gusts: peak (×0.85–1.15) at BIG_AFTER, and their chance per BIG_EVERY s window in stage 2
const BIG_RISE = 3, BIG_HOLD = 6, BIG_HOLD_VAR = 4; // seconds a big gust takes to build (and to ease off), and holds (6–10 s)
const WIND_STAGES = 6;                  // the wind stops getting worse after this stage
// The wind's push on the ball goes with its square, like drag (m/s² at 1 unit): a mild gust nudges it, a big one
// sends it. It builds up over BALL_LAG s: the ball is heavy, so it creeps rather than blows.
const WIND_BALL = 0.18, BALL_LAG = 0.7; // 3× PR #21's 0.06; mild gusts' peaks are 0.8× as high, so their push is 1.9×
const WARN = 0.6;                       // the flag and streaks show the wind this many seconds early
const DEBUG = location.search.includes("debug") && new URLSearchParams(location.search).get("debug") !== "1"; // desktop test mode; ?debug=1 is the phone readout
const READOUT = new URLSearchParams(location.search).has("debug");

// <physics> (pure: no page state; a self-check can evaluate this part alone)
const stageOf = (t) => 1 + Math.floor(t / STAGE_S);
function tuning(stage) {
  const n = stage - 1;
  return { sens: 1 + 0.15 * n, k: K0 * (1 + 0.25 * n) };
}
function mulberry32(a) {
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// The wind timeline: gusts { t0, rise, hold, fall, a (signed peak) }, sorted by start. Practice stays at stage 2's
// wind at most. Every window draws the same number of randoms, so a tweak to one stage doesn't reshuffle the rest.
const WIND_END = 1800; // shortcut: calm after 30 min of run time; generate lazily if anyone gets that far
function makeWind(seed, practice) {
  const ev = [], st = (t) => Math.min(practice ? 2 : WIND_STAGES, stageOf(t)) - 1, mild = mulberry32(seed), big = mulberry32(seed ^ 0x5bd1e995);
  for (let t = 1 + 2 * mild(); t < WIND_END;) {
    const n = st(t), hold = MILD_HOLD + MILD_HOLD_VAR * mild(), dir = mild() < 0.5 ? -1 : 1, a = MILD * (0.6 + 0.4 * mild()) * (1 + 0.1 * n);
    ev.push({ t0: t, rise: MILD_RISE, hold, fall: MILD_RISE, a: dir * a });
    t += MILD_RISE + hold + MILD_GAP / (1 + 0.15 * n) * mild(); // from its fade on, a new gust only crossfades in
  }
  for (let t = BIG_AFTER; t < WIND_END; t += BIG_EVERY) {
    const n = st(t), roll = big(), at = t + big() * (BIG_EVERY - 2 * BIG_RISE - BIG_HOLD - BIG_HOLD_VAR), dir = big() < 0.5 ? -1 : 1, k = 0.85 + 0.3 * big(), hold = BIG_HOLD + BIG_HOLD_VAR * big();
    if (roll < Math.min(0.8, BIG_CHANCE + 0.15 * (n - 1))) ev.push({ t0: at, rise: BIG_RISE, hold, fall: BIG_RISE, a: dir * BIG * k * (1 + BIG_GROW * Math.max(0, Math.min(at, (practice ? 2 : WIND_STAGES) * STAGE_S) - BIG_AFTER) / STAGE_S), big: true });
  }
  return ev.sort((a, b) => a.t0 - b.t0);
}
const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
function windAt(ev, t) { // the gusts overlapping t, each eased in and out
  let lo = 0, hi = ev.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (ev[m].t0 < t - 20) lo = m + 1; else hi = m; } // no gust lasts 20 s
  let w = 0;
  for (let i = lo; i < ev.length && ev[i].t0 <= t; i++) {
    const e = ev[i], u = t - e.t0;
    w += e.a * Math.min(smooth(u / e.rise), smooth((e.rise + e.hold + e.fall - u) / e.fall));
  }
  return w;
}
// The stumble timeline: { t0 (the push starts), dir (±1, + tips you right), ang, ramp (s) }, sorted.
function makeStumbles(seed, practice, wind) {
  const ev = [], r = mulberry32(seed ^ 0x2545f491);
  let same = 0, last = 0;
  for (let t = STUMBLE_FIRST + STUMBLE_FIRST_VAR * r(); t < WIND_END;) {
    const u = Math.max(0, Math.min(1, (Math.min(t, practice ? 2 * STAGE_S : t) - STUMBLE_FIRST) / (STUMBLE_FULL - STUMBLE_FIRST)));
    const ang = (STUMBLE_MIN + (STUMBLE_MAX - STUMBLE_MIN) * u) * (0.85 + 0.15 * r()), ramp = RAMP_SLOW + (RAMP_FAST - RAMP_SLOW) * u;
    let dir = r() < 0.5 ? -1 : 1, gap = (STUMBLE_GAP + STUMBLE_GAP_VAR * r()) * (1 - STUMBLE_TIGHTEN * u);
    if (dir === last && same >= 2) dir = -dir; // never three the same way: each Level! moves where level is held
    const peak = t + ramp, gust = t < STUMBLE_CLEAR && wind.find((g) => g.big && peak > g.t0 + g.rise - 1 && peak < g.t0 + g.rise + g.hold + 1);
    if (gust) { t = gust.t0 + gust.rise + gust.hold + gust.fall; continue; } // after the gust instead
    same = dir === last ? same + 1 : 1; last = dir;
    ev.push({ t0: t, dir, ang, ramp });
    t += ramp + gap;
  }
  return ev;
}
function newState(seed, practice) {
  const r = mulberry32(seed + 1), wind = makeWind(seed, practice);
  return { hL: RANGE / 2, hR: RANGE / 2, x: 0, v: 0, lean: 0, leanV: 0, t: 0, w: r() * 6, wind, wb: 0,
    sway: SWAY_T.map(() => r() * 2 * Math.PI), swayK: (r() * 2 ** 31) | 0,
    stumbles: makeStumbles(seed, practice, wind), si: 0, cur: null, base: 0, trim: 0, resid: 0, levels: 0 };
}
// The phone's attitude from a deviceorientation sample (rad): the spec's R = Rz(α)·Rx(β)·Ry(γ), row-major, whose
// columns are the phone's x (right), y (up the screen) and z (out of the screen) axes in the world. It's the
// orientation iOS's CoreMotion fuses from the gyro, accelerometer and compass, so it neither drifts nor guesses axes.
function attitude(a, b, g) {
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  return [ca * cg - sa * sb * sg, -cb * sa, ca * sg + cg * sa * sb,
    cg * sa + ca * sb * sg, ca * cb, sa * sg - ca * cg * sb,
    -cb * sg, sb, cb * cg];
}
// The turn from attitude p to attitude q in the phone's own frame, D = pᵀ·q, as small-step rates about its x, y and z
// axes (rad over the step); z, the screen normal, is the only one the game uses: + is counter-clockwise as you look
// at the screen. Pitching (about x) and turning side to side (about y) leave z alone, however the phone is held.
function screenTurn(p, q) {
  const d = (i, j) => p[i] * q[j] + p[3 + i] * q[3 + j] + p[6 + i] * q[6 + j]; // (pᵀq)[i][j]
  return { x: Math.atan2(d(2, 1) - d(1, 2), d(1, 1) + d(2, 2)), y: Math.atan2(d(0, 2) - d(2, 0), d(0, 0) + d(2, 2)),
    z: Math.atan2(d(1, 0) - d(0, 1), d(0, 0) + d(1, 1)) };
}
// One Euro filter (Casiez et al. 2012): call it with each reading and the seconds since the last one.
function oneEuro() {
  let x = null, last = 0, dx = 0;
  const a = (fc, dt) => 1 / (1 + 1 / (2 * Math.PI * fc * dt));
  return (v, dt) => {
    if (x == null || !(dt > 0)) { last = v; return (x ??= v); }
    dx += ((v - last) / dt - dx) * a(EURO_D, dt); last = v;
    return (x += (v - x) * a(EURO_MIN + EURO_BETA * Math.abs(dx), dt));
  };
}
// Your lean for a phone roll: GAIN times it, plus SMALL_GAIN more near level fading out over a few degrees.
const leanFor = (phi) => GAIN * phi + SMALL_GAIN * SMALL_W * Math.tanh(phi / SMALL_W);
const FALL_LEAN = leanFor(FALL_ROLL);
// The phone's roll in the screen plane, + right side down: the direction of gravity across the screen, from
// deviceorientation's beta and gamma. Up in the phone's frame is (−sin γ cos β, sin β, cos γ cos β) whatever alpha
// is, so turning about the vertical changes nothing; near flat it has no direction (null). tipBack: how far the
// screen leans back from upright (rad).
function screenRoll(beta, gamma) {
  const x = Math.sin(gamma) * Math.cos(beta), y = Math.sin(beta);
  return Math.hypot(x, y) < 0.3 ? null : Math.atan2(x, y);
}
const tipBack = (beta, gamma) => Math.asin(Math.max(-1, Math.min(1, Math.cos(gamma) * Math.cos(beta))));
// A held rope's end height for a pull (0..1, the grip from its top to its bottom), and the inverse.
const ropeTarget = (p, sens) => Math.max(0, Math.min(RANGE, RANGE / 2 + sens * (p - 0.5) * RANGE));
const pullFor = (h, sens) => 0.5 + (h - RANGE / 2) / (sens * RANGE);
// The board's end heights with the lean's drag: leaning right raises the left end and lowers the right one.
function ends(s, k) { const c = k * s.lean; return { l: s.hL + c, r: s.hR - c }; }
// Smooth seeded noise in −1..1: random values at whole x, eased between with a quintic (smooth rate, too).
function hash(k, i) { let t = Math.imul(k ^ Math.imul(i, 0x9e3779b1), 0x85ebca6b); t ^= t >>> 13; t = Math.imul(t, 0xc2b2ae35); t ^= t >>> 16; return (t >>> 0) / 2 ** 31 - 1; }
function noise(k, x) { const i = Math.floor(x), f = x - i, a = hash(k, i); return a + (hash(k, i + 1) - a) * f * f * f * (f * (6 * f - 15) + 10); }
// The board's sway at run time t (rad, + right end lower). The quintic's slope is at most 1.875 per unit, so a phase
// warp of SWAY_RATE/3.75·SWAY_K·noise changes a sine's rate by at most SWAY_RATE.
const swayAt = (s) => {
  const t = s.t, amp = SWAY_LOW + (1 - SWAY_LOW) * (noise(s.swayK, t / (1.4 * SWAY_K)) + 1) / 2;
  return SWAY * smooth(t / 2) * amp * SWAY_T.reduce((a, T, i) => a + SWAY_W[i] * Math.sin(2 * Math.PI * (t + SWAY_RATE / 3.75 * SWAY_K * noise(s.swayK + 1 + i, t / SWAY_K)) / T + s.sway[i]), 0) / (SWAY_W[0] + SWAY_W[1] + SWAY_W[2]);
};
// The stumble now: its lean offset (rad), or null the step it ends (Level!). own: your lean from the phone. A new
// stumble before you've found level again lands on top of the last one's push (base), so ignoring them doesn't pay.
function stumbleAt(s, own, dt) {
  if (s.si < s.stumbles.length && s.t >= s.stumbles[s.si].t0) {
    if (s.cur) s.base += s.cur.e.dir * s.cur.e.ang;
    s.cur = { e: s.stumbles[s.si++], held: 0 };
  }
  if (!s.cur) return 0;
  const e = s.cur.e, u = (s.t - e.t0) / e.ramp, off = s.base + e.dir * e.ang * smooth(u);
  if (u < 1) return off;
  s.cur.held = Math.abs(own + off + s.resid) < LEVEL_TOL ? s.cur.held + dt : 0;
  if (s.cur.held < LEVEL_HOLD) return off;
  s.levels++; s.resid += own + off; endStumble(s);
  return null;
}
// Drop the stumble, and any whose "Whoa!" would now be cut short: the next one gets its full warning.
function endStumble(s) { s.cur = null; s.base = 0; while (s.si < s.stumbles.length && s.stumbles[s.si].t0 < s.t + WHOA) s.si++; }
// tilt: + is the right end lower, so the ball rolls right.
function tilt(s, k) { const e = ends(s, k); return Math.max(-MAX_BOARD, Math.min(MAX_BOARD, Math.atan2(e.l - e.r, BOARD_L) + swayAt(s))); }
// One step. inp: { pL, pR (pull 0..1, or null when that thumb is off), phi (the phone's roll from level, + is right
// side down), phiV (how fast it's rolling, rad/s) }. Returns "ball", "ropes" (both let go: the board drops) or
// "beam" when the run is over, else null. gated: the start gate, with no wind, the ball held, the clock stopped
// and nothing ending it.
function physics(s, inp, dt, stage, gated) {
  const tu = tuning(stage);
  for (const [h, p] of [["hL", inp.pL], ["hR", inp.pR]]) {
    if (p == null) s[h] = Math.max(SLACK_H, s[h] - SLACK_V * dt);
    else s[h] += (ropeTarget(p, tu.sens) - s[h]) * (1 - Math.exp(-ROPE_RESP * dt));
  }
  const wind = gated ? 0 : windAt(s.wind, s.t);
  s.wb += (wind * Math.abs(wind) - s.wb) * (1 - Math.exp(-dt / BALL_LAG));
  const wobble = gated ? 0 : WOBBLE * (Math.sin(1.3 * s.t + s.w) + 0.7 * Math.sin(2.9 * s.t + 2 * s.w)) / 1.7;
  let own = leanFor(inp.phi - s.trim), off = gated ? 0 : stumbleAt(s, own, dt);
  if (off == null) { s.trim = inp.phi; own = off = 0; } // Level!: your correction is the new level
  else if (s.cur && !gated) { const push = off - s.base; s.v += LURCH * (push - (s.cur.last ?? 0)); s.cur.last = push; }
  s.resid *= Math.exp(-dt / LEVEL_EASE);
  s.lean = own + off + s.resid + wobble; // direct: no spin, no lag (the roll is filtered)
  if (gated) { s.x = 0; s.v = 0; return null; }
  const jolt = Math.max(0, Math.abs(inp.phiV || 0) - JOLT_MIN) * Math.sign(inp.phiV || 0);
  s.v += (BALL_G * Math.sin(tilt(s, tu.k)) - ROLL * s.v + JOLT * jolt + WIND_BALL * s.wb) * dt;
  s.x += s.v * dt;
  s.t += dt;
  if (Math.abs(s.x) > HOLE_IN + BALL_R / 2) return "ball";
  if (inp.pL == null && inp.pR == null && s.hL <= SLACK_H && s.hR <= SLACK_H) return "ropes";
  if (Math.abs(s.lean) > FALL_LEAN) return "beam";
  return null;
}
// </physics>

const $ = (id) => document.getElementById(id);
const canvas = $("c"), ctx = canvas.getContext("2d");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// Layout (CSS px): the board's resting line, the horizon and the shore, the point the view sways about, and the
// rope grips' columns and their pull range.
let W = 0, H = 0, scale = 1, L = {}, bg = null;
function resize() {
  const d = devicePixelRatio || 1;
  W = innerWidth; H = innerHeight; canvas.width = W * d; canvas.height = H * d;
  scale = Math.min(W * 0.82 / BOARD_L, H * 0.5 / BOARD_L);
  L = { board: H * 0.33, horizon: H * 0.27, shore: H * 0.55, pivot: { x: W / 2, y: H * 0.7 },
    grip: { l: W * 0.15, r: W * 0.85, top: H * 0.66, bot: H * 0.9 } };
  ctx.setTransform(d, 0, 0, d, 0, 0); bg = null;
}
addEventListener("resize", resize);
// world (m, x right of the board's middle, y up from mid-range) → screen, before the view's sway
const sx = (x) => W / 2 + x * scale, sy = (y) => L.board - (y - RANGE / 2) * scale;

// ---- tilt: the phone's roll about the screen normal, relative to a calibrated "level": each deviceorientation
// sample's turn about the screen normal (screenTurn) added up, or, with no alpha or with ?tilt=gravity, the gravity
// roll alone (as in Stack 'Em Up). rotationRate isn't used: only the ?debug=1 readout shows it.
const Q = new URLSearchParams(location.search), GRAVITY_ONLY = Q.get("tilt") === "gravity";
const BUILD = document.body.dataset.build || "dev";
let raw = null, cal = 0, fake = null, sensed = false, lastRR = null, spin = null, att = null, attAt = 0, turnRate = null;
addEventListener("deviceorientation", (e) => {
  if (e.beta == null || e.gamma == null) return;
  raw = { b: e.beta * DEG, g: e.gamma * DEG }; sensed = true;
  if (e.alpha == null || GRAVITY_ONLY) return;
  const now = performance.now() / 1000, q = attitude(e.alpha * DEG, raw.b, raw.g), dt = now - attAt;
  if (spin == null) spin = screenRoll(raw.b, raw.g) ?? 0; // starts at the gravity roll, so the two read alike
  else if (dt > 0 && dt <= ORIENT_GAP) {
    const t = screenTurn(att, q);
    spin -= t.z; // + right side down is clockwise
    turnRate = { x: t.x / dt, y: t.y / dt, z: t.z / dt };
  }
  att = q; attAt = now;
});
addEventListener("devicemotion", (e) => { lastRR = e.rotationRate; });
const oriented = () => spin != null && performance.now() / 1000 - attAt < 0.5;
const roll = () => (oriented() ? spin : raw ? screenRoll(raw.b, raw.g) : null);
const euro = oneEuro();
function level() { const r = roll(); if (r != null) cal = r; }
function readPhi(prev, dt) { // every frame, so the view moves every frame
  if (fake != null) return fake;
  const r = roll();
  if (r == null) return prev;
  return clamp(euro(Math.atan2(Math.sin(r - cal), Math.cos(r - cal)), dt), -MAX_TILT, MAX_TILT);
}

// ---- thumbs: a touch on the left half holds the left rope's grip, the right half the right one; lower = more pull ----
const thumbs = { L: null, R: null }; // { id, y }
const pullAt = (y) => clamp((y - L.grip.top) / (L.grip.bot - L.grip.top), 0, 1);
canvas.addEventListener("pointerdown", (e) => {
  thumbs[e.clientX < W / 2 ? "L" : "R"] = { id: e.pointerId, y: e.clientY };
  try { canvas.setPointerCapture(e.pointerId); } catch {}
});
canvas.addEventListener("pointermove", (e) => {
  for (const t of Object.values(thumbs)) if (t?.id === e.pointerId) t.y = e.clientY;
});
function letGo(e) {
  if (DEBUG && e.pointerType === "mouse") return; // a desktop has one mouse: a rope stays held where you left it
  for (const k of ["L", "R"]) if (thumbs[k]?.id === e.pointerId) thumbs[k] = null;
}
canvas.addEventListener("pointerup", letGo);
canvas.addEventListener("pointercancel", letGo);
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
const input = () => ({ pL: thumbs.L ? pullAt(thumbs.L.y) : null, pR: thumbs.R ? pullAt(thumbs.R.y) : null, phi, phiV });

// ---- game state ----
// phase: intro, menu, practice, countdown, run, over (falling, before the card), done.
// Scored runs: the server puts data-action, data-seed (the game's wind) and data-best (your best ms) on <body>.
const DATA = document.body.dataset, ACTION = DATA.action || "";
const FIXED_SEED = (+DATA.seed >>> 0) || (+new URLSearchParams(location.search).get("seed") >>> 0);
let runSeed = FIXED_SEED || WIND_SEED;
let s = newState(runSeed, false), phase = "intro", phi = 0, phiV = 0, stage = 1, cause = null, overFor = 0, ballFall = null;
const BEST_KEY = "hold-the-line-best";
let scoredBest = +DATA.best || 0;
const best = () => ACTION ? scoredBest : +localStorage.getItem(BEST_KEY) || 0;
// The server keeps a scored run's clock: "start" at the release, a heartbeat every 2 s, "end" when it's over. A run
// that stops heartbeating (a closed tab, a reload, the page in the background) ends 2.5 s after the last one.
let started = null, beats = null, ended = null;
function saveNote(text) {
  let el = $("savenote");
  if (!el) { el = document.createElement("p"); el.id = "savenote"; el.setAttribute("role", "status");
    el.style.cssText = "position:fixed;left:50%;bottom:12px;transform:translateX(-50%);margin:0;padding:6px 12px;border-radius:8px;background:#c8372d;color:#fff;font:600 14px sans-serif;z-index:50;max-width:90vw;text-align:center"; document.body.append(el); }
  el.textContent = text; el.hidden = !text;
}
async function send(event, extra) {
  try {
    const r = await fetch(ACTION + "/progress", { method: "POST", keepalive: true, redirect: "manual", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ event, ...extra }) });
    if (r.ok) return r.json();
    if (r.type === "opaqueredirect" || r.status === 401) saveNote("Not saved: you're signed out. Sign in again, then reload.");
    else { const e = await r.json().catch(() => ({})); saveNote(`Not saved: ${e.error || "the server refused this run"}.`); }
  } catch { saveNote("Not saved: no connection."); }
  return null;
}
function startClock() {
  if (!ACTION) return;
  saveNote(""); ended = null;
  started = send("start").then((ok) => {
    if (ok && phase === "run") beats = setInterval(() => send("heartbeat").then((ok) => { if (!ok) stopClock(); }), 2000);
    return ok;
  });
}
function stopClock() { clearInterval(beats); beats = null; }
function fmt(ms) { const t = Math.max(0, ms) / 1000; return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`; }
function pop(text) { // in a run, up in the sky, clear of the board (practice has its banner and coaching up there)
  const el = $("pop"); el.textContent = text; el.classList.toggle("long", text.length > 12); el.classList.toggle("sky", phase === "run" || phase === "over"); el.classList.remove("go"); void el.offsetWidth; el.classList.add("go"); }
// practice gets a fresh random wind each time; free-play real runs also pick a new random seed every run unless ?seed=.
function reset(practice, freshSeed = false) {
  if (practice) {
    s = newState((Math.random() * 2 ** 32) >>> 0, true);
  } else {
    if (freshSeed && !ACTION && !FIXED_SEED) runSeed = ((Math.random() * 2 ** 32) >>> 0) || 1;
    s = newState(runSeed, false);
  }
  stage = 1; cause = null; ballFall = null; overFor = 0; gate = "grab"; gateT = 0; $("stage").textContent = 1;
}
// The start gate, in practice and the real run, and after each practice respawn: "grab" until both ropes are held
// (letting go goes back to it), then "level" for LEVEL_S s with a dashed true-level line, then null: the ball is
// released, and in the real run the clock and the wind start from there.
let gate = "grab", gateT = 0, freedAt = -1e9;
function hud() { $("time").textContent = fmt(s.t * 1000); $("best").textContent = best() ? fmt(best()) : "–"; }
const show = (id, on) => $(id).classList.toggle("hidden", !on);
function menu() { phase = "menu"; reset(true); hud(); show("practicing", false); show("real", false); show("coach", false); show("menu", true); }
function startPractice() {
  show("menu", false); show("done", false); reset(true); hud(); level(); phase = "practice";
  show("practicing", true); show("real", true); show("coach", true); pop("Practice");
}
function startRun() {
  show("menu", false); show("done", false); show("practicing", false); show("real", false); show("coach", true);
  phase = "countdown"; reset(false, true); hud();
  const el = $("count"); el.classList.add("msg"); show("count", true); el.textContent = "Hold still";
  setTimeout(() => { // calibrate on the steady phone, then 3-2-1
    level(); el.classList.remove("msg");
    let n = 3; el.textContent = n;
    const tick = setInterval(() => {
      n--;
      if (n > 0) { el.textContent = n; return; }
      clearInterval(tick); show("count", false); show("coach", false);
      reset(false); phase = "run";
    }, 800);
  }, 1400);
}
const CAUSES = { ball: "Ball dropped", ropes: "Ball dropped: you let go", beam: "Fell off the beam" };
function over(why) { // the ball falls or you do; in a run the card follows, in practice you go again
  cause = why; overFor = 0; navigator.vibrate?.([40, 30, 40]);
  if (why !== "beam") { const p = boardFrame().at(s.x, BALL_R); ballFall = { x: p.x, y: p.y, vx: s.v, vy: 0 }; }
  if (phase === "run") {
    phase = "over"; pop(CAUSES[why] + "!");
    if (started) { // a run that timed out still ends: the server caps it
      stopClock(); const c = why === "beam" ? "fell" : "ball";
      ended = started.then((ok) => ok && send("end", { cause: c })); started = null;
    }
    return;
  }
  pop(why === "beam" ? "Fell off! Back on" : "Dropped! New ball");
  setTimeout(() => {
    if (phase !== "practice") return;
    s.lean = s.leanV = 0; s.x = 0; s.v = 0; s.trim = s.resid = 0; endStumble(s);
    cause = null; ballFall = null; gate = "grab"; gateT = 0;
  }, 900);
}
function recordFreePlay(ms) {
  if (ACTION) return Promise.resolve(null);
  return fetch("/games/free-play/runs", {
    method: "POST", keepalive: true, credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      game_kind: "hold_the_line",
      seed: runSeed.toString(16),
      solved: true,
      duration_ms: ms,
      details: { stage, cause },
    }),
  }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
}
function finish() {
  phase = "done";
  const ms = Math.round(s.t * 1000), prev = best(), isBest = ms > prev;
  if (isBest && !ACTION) localStorage.setItem(BEST_KEY, ms);
  const freeSaved = recordFreePlay(ms);
  $("cause").textContent = CAUSES[cause]; $("final").textContent = fmt(ms);
  const seedTag = !ACTION ? ` · seed #${runSeed.toString(16)}` : "";
  $("summary").textContent = `Stage ${stage}${seedTag}` + (prev && !isBest ? ` · best ${fmt(prev)}` : "") + (ACTION ? ". Saving…" : ". Free play · not scored.");
  const row = $("stamps"); row.textContent = "";
  show("done", true); hud();
  if (!ACTION) freeSaved.then((res) => {
    if (res && res.best) $("summary").textContent = `Stage ${stage}${seedTag} · Free play ${res.best.toLowerCase()} (unscored).`;
  });
  if (ACTION) (ended || Promise.resolve(null)).then((res) => { // the server's clock is the one that counts
    if (!res) { $("summary").textContent = `Stage ${stage}. Not saved: see the note below.`; return; }
    $("final").textContent = res.time; scoredBest = Math.max(scoredBest, res.time_ms); hud();
    $("summary").textContent = `Stage ${stage} · your best ${fmt(scoredBest)}. Saved: your best counts when it closes.`;
  });
  if (isBest) setTimeout(() => { const el = document.createElement("span"); el.className = "stamp ace"; el.textContent = "New best"; row.append(el); navigator.vibrate?.(25); }, 400);
}

// ---- the game step (fixed 240 Hz) ----
function step(dt) {
  if ((phase === "practice" && !cause) || phase === "run") {
    const inp = input();
    if (gate) {
      if (inp.pL == null || inp.pR == null) { gate = "grab"; gateT = 0; }
      else if (gate === "grab") gate = "level";
      else if ((gateT += dt) >= LEVEL_S) { gate = null; freedAt = performance.now(); pop("Go!"); navigator.vibrate?.(20); if (phase === "run") startClock(); }
      physics(s, inp, dt, 1, true);
      return;
    }
    const levels = s.levels, why = physics(s, inp, dt, phase === "run" ? stageOf(s.t) : 1);
    if (s.levels !== levels) { pop("Level!"); navigator.vibrate?.(15); }
    if (phase === "run" && stageOf(s.t) !== stage) {
      stage = stageOf(s.t); $("stage").textContent = stage; pop(`Stage ${stage}: hands down the rope`); navigator.vibrate?.(20);
    }
    if (why && !(why === "ropes" && phase === "practice")) over(why); // practice: let go and the board just hangs low
    return;
  }
  if (cause) { // after the end: the ball drops through, or you keep falling
    overFor += dt;
    if (ballFall) { ballFall.vy -= 9.8 * dt; ballFall.x += ballFall.vx * dt; ballFall.y += ballFall.vy * dt; }
    else if (Math.abs(s.lean) < 50 * DEG) { s.leanV += 4 * Math.sign(s.lean) * dt; s.lean += s.leanV * dt; }
    if (phase === "over" && overFor > 1.1) finish();
  }
}

// ---- the board in the world ----
function boardFrame() {
  const k = tuning(stage).k, e = ends(s, k), rot = tilt(s, k), mid = (e.l + e.r) / 2;
  const c = Math.cos(rot), n = Math.sin(rot);
  return { rot, at: (u, v) => ({ x: u * c + v * n, y: mid - u * n + v * c }) }; // u along the board, v up from its top
}

// ---- drawing: the beach just past noon, flat and matte. Static layers are drawn once per size, big enough to
// sway under; the view (everything but your thumbs' grips and the ropes' lower ends) turns with your lean. ----
const INK = "#2b2418", ROPE = "#d9c08a";
const SUN = { x: 0.64, y: 0.1 }; // a little right of overhead (fractions of the screen)
function beach() {
  if (bg) return bg;
  const d = devicePixelRatio || 1, R = Math.ceil(Math.hypot(Math.max(L.pivot.x, W - L.pivot.x), Math.max(L.pivot.y, H - L.pivot.y))) + 8;
  const c = document.createElement("canvas"); c.width = c.height = 2 * R * d;
  const g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); g.translate(R - L.pivot.x, R - L.pivot.y); // screen coordinates
  const x0 = L.pivot.x - R, x1 = L.pivot.x + R, y0 = L.pivot.y - R, y1 = L.pivot.y + R;
  const sky = g.createLinearGradient(0, y0, 0, L.horizon); sky.addColorStop(0, "#3f97d6"); sky.addColorStop(1, "#bfe3f2");
  g.fillStyle = sky; g.fillRect(x0, y0, x1 - x0, L.horizon - y0);
  const sun = { x: W * SUN.x, y: H * SUN.y }, glow = g.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, W * 0.45);
  glow.addColorStop(0, "rgba(255,252,225,.95)"); glow.addColorStop(0.12, "rgba(255,247,200,.6)"); glow.addColorStop(1, "rgba(255,247,200,0)");
  g.fillStyle = glow; g.fillRect(x0, y0, x1 - x0, L.horizon - y0);
  g.fillStyle = "#fffbe6"; g.beginPath(); g.arc(sun.x, sun.y, W * 0.055, 0, 7); g.fill();
  g.fillStyle = "rgba(255,255,255,.85)"; // a few flat clouds, low on the horizon
  for (const [cx, cy, w] of [[0.18, 0.21, 0.22], [0.8, 0.235, 0.16], [0.45, 0.25, 0.12]]) { g.beginPath(); g.ellipse(W * cx, H * cy, W * w / 2, H * 0.008, 0, 0, 7); g.fill(); }
  const sea = g.createLinearGradient(0, L.horizon, 0, L.shore); sea.addColorStop(0, "#1f6f9c"); sea.addColorStop(0.6, "#2b9bb5"); sea.addColorStop(1, "#5cc8c2");
  g.fillStyle = sea; g.fillRect(x0, L.horizon, x1 - x0, L.shore - L.horizon);
  g.fillStyle = "rgba(255,250,220,.35)"; // the sun's glitter on the water, under the sun
  for (let i = 0; i < 70; i++) { const t = i / 70, y = L.horizon + (L.shore - L.horizon) * t * t, w = 4 + 30 * t; g.fillRect(sun.x - w * 2 + ((i * 37) % 11) * w * 0.35, y, w, 1.5); }
  const sand = g.createLinearGradient(0, L.shore, 0, y1); sand.addColorStop(0, "#d9c18c"); sand.addColorStop(1, "#ead7a8");
  g.fillStyle = sand; g.fillRect(x0, L.shore, x1 - x0, y1 - L.shore);
  g.fillStyle = "rgba(150,115,60,.22)"; let seed = 7;
  for (let i = 0; i < 900; i++) { seed = (seed * 16807) % 2147483647; const a = seed / 2147483647; seed = (seed * 16807) % 2147483647; g.fillRect(x0 + a * (x1 - x0), L.shore + (seed / 2147483647) * (y1 - L.shore), 2, 2); }
  // driftwood and a coconut, with the short shadows of a high sun (cast a little left)
  g.fillStyle = "rgba(90,70,40,.3)"; g.beginPath(); g.ellipse(W * 0.2, H * 0.635, W * 0.13, H * 0.008, -0.05, 0, 7); g.fill();
  g.beginPath(); g.ellipse(W * 0.79, H * 0.605, W * 0.035, H * 0.006, 0, 0, 7); g.fill();
  g.fillStyle = "#9b7a55"; g.strokeStyle = INK; g.lineWidth = 1.5; g.beginPath(); g.roundRect(W * 0.09, H * 0.615, W * 0.23, H * 0.017, 6); g.fill(); g.stroke();
  g.fillStyle = "#6b4a2b"; g.beginPath(); g.arc(W * 0.8, H * 0.595, W * 0.026, 0, 7); g.fill(); g.stroke();
  bg = { c, R }; return bg;
}
function waves(t) { // swells rolling in and the foam line washing up and back
  ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = 2;
  for (let k = 0; k < 3; k++) {
    const f = ((t / 7 + k / 3) % 1), y = L.horizon + (L.shore - L.horizon) * (0.25 + 0.75 * f * f);
    ctx.globalAlpha = Math.sin(f * Math.PI);
    ctx.beginPath(); for (let x = -W * 0.4; x <= W * 1.4; x += 24) ctx.lineTo(x, y + Math.sin(x / 45 + k * 2) * 1.5); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const wash = L.shore + H * 0.012 + Math.sin(t * 0.8) * H * 0.012; // laps up the sand and back
  ctx.fillStyle = "rgba(92,200,194,.55)"; ctx.beginPath(); ctx.moveTo(-W * 0.4, L.shore);
  for (let x = -W * 0.4; x <= W * 1.4; x += 16) ctx.lineTo(x, wash + Math.sin(x / 38 + t * 0.9) * 3);
  ctx.lineTo(W * 1.4, L.shore); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineWidth = 3; ctx.beginPath();
  for (let x = -W * 0.4; x <= W * 1.4; x += 16) ctx.lineTo(x, wash + Math.sin(x / 38 + t * 0.9) * 3); ctx.stroke();
}
const DEPTH = 0.05, THICK = 0.035; // the board's top face (seen from just above) and front edge, in m
function drawBoard(f) {
  const k = scale, a = HOLE_IN, b = HOLE_IN + HOLE_W, h = BOARD_L / 2, p = f.at(0, 0);
  ctx.save(); ctx.translate(sx(p.x), sy(p.y)); ctx.rotate(f.rot);
  ctx.fillStyle = "rgba(20,30,40,.18)"; ctx.beginPath(); ctx.ellipse(-0.02 * k, (THICK + 0.25) * k, h * k, 0.02 * k, 0, 0, 7); ctx.fill(); // its shadow, just below
  ctx.strokeStyle = INK; ctx.lineWidth = 2;
  ctx.fillStyle = "#c08a50"; ctx.beginPath(); ctx.rect(-h * k, -DEPTH * k, 2 * h * k, DEPTH * k); ctx.fill(); ctx.stroke(); // top face
  ctx.fillStyle = "#8a5d34"; ctx.beginPath(); ctx.rect(-h * k, 0, 2 * h * k, THICK * k); ctx.fill(); ctx.stroke(); // front edge
  ctx.fillStyle = "#1a120a"; for (const d of [-1, 1]) { ctx.beginPath(); ctx.ellipse(d * (a + b) / 2 * k, -DEPTH / 2 * k, HOLE_W / 2 * k, DEPTH * 0.36 * k, 0, 0, 7); ctx.fill(); }
  ctx.fillStyle = "rgba(255,255,255,.18)"; ctx.fillRect(-h * k + 3, -DEPTH * k + 2, 2 * h * k - 6, 3); // sunlit top
  ctx.restore();
}
function drawBall(f) {
  const p = ballFall ?? f.at(s.x, BALL_R), k = scale, r = BALL_R * k, X = sx(p.x), Y = sy(p.y) - DEPTH * k / 2;
  if (!ballFall) { ctx.fillStyle = "rgba(20,12,4,.35)"; ctx.beginPath(); ctx.ellipse(X - r * 0.2, Y + r * 0.9, r * 0.9, r * 0.3, f.rot, 0, 7); ctx.fill(); }
  const g = ctx.createRadialGradient(X + r * 0.35, Y - r * 0.45, r * 0.1, X, Y, r); g.addColorStop(0, "#fffdf2"); g.addColorStop(1, "#9c8a64");
  ctx.fillStyle = g; ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(X, Y, r, 0, 7); ctx.fill(); ctx.stroke();
}
const sway = (p) => { // screen point after the view's sway: a lean right turns the world left
  const c = Math.cos(-s.lean), n = Math.sin(-s.lean), dx = p.x - L.pivot.x, dy = p.y - L.pivot.y;
  return { x: L.pivot.x + dx * c - dy * n, y: L.pivot.y + dx * n + dy * c };
};
function gripY(side) { const t = thumbs[side]; return t ? clamp(t.y, L.grip.top, L.grip.bot) : (L.grip.top + L.grip.bot) / 2; }
function drawRopes(f) { // each board end down to its grip, then on down to your hand: taut when held, sagging when slack
  const held = input(), now = performance.now() / 1000, pulse = 0.5 + 0.5 * Math.sin(now * 5), live = phase !== "intro" && phase !== "menu" && phase !== "done";
  for (const side of ["L", "R"]) {
    const d = side === "L" ? -1 : 1, end = f.at(d * BOARD_L / 2 * 0.94, -THICK), top = sway({ x: sx(end.x), y: sy(end.y) });
    const gx = side === "L" ? L.grip.l : L.grip.r, gy = gripY(side), on = (side === "L" ? held.pL : held.pR) != null;
    ctx.strokeStyle = ROPE; ctx.lineWidth = 5; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(top.x, top.y);
    if (on) ctx.lineTo(gx, gy); else ctx.quadraticCurveTo((top.x + gx) / 2 + d * 30, Math.max(top.y, gy) + 40, gx, gy);
    ctx.lineTo(gx, H + 10); ctx.stroke();
    ctx.strokeStyle = "rgba(43,36,24,.35)"; ctx.lineWidth = 1; ctx.stroke();
    // the grip: a rope-wrapped handle where the thumb goes
    const w = 30, h = 50;
    ctx.fillStyle = "#b8864f"; ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(gx - w / 2, gy - h / 2, w, h, 10); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = "rgba(60,35,15,.6)"; ctx.lineWidth = 2;
    for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(gx - w / 2 + 2, gy + i * 9 - 4); ctx.lineTo(gx + w / 2 - 2, gy + i * 9 + 4); ctx.stroke(); }
    if (on) { ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(gx, gy, 36, 0, 7); ctx.stroke(); }
    else if (live) {
      ctx.strokeStyle = `rgba(232,185,35,${0.45 + 0.5 * pulse})`; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(gx, gy, 36 + 4 * pulse, 0, 7); ctx.stroke();
      ctx.fillStyle = "#e8b923"; ctx.font = "700 13px Futura, sans-serif"; ctx.textAlign = "center"; ctx.fillText("HOLD", gx, gy - 46);
    }
  }
  ctx.fillStyle = "rgba(236,230,214,.5)"; // the pull range: up = slack-ish, down = pulled
  for (const gx of [L.grip.l, L.grip.r]) { ctx.fillRect(gx + 24, L.grip.top, 2, L.grip.bot - L.grip.top); ctx.fillRect(gx + 20, L.grip.bot, 10, 2); ctx.fillRect(gx + 20, L.grip.top, 10, 2); }
}
// ---- the wind you can see, WARN s ahead of its push: a flag on the beach and streaks drifting through the air ----
function drawFlag(w, t) { // limp in a calm, flapping, then stretched out downwind in a big gust
  const x = W * 0.6, base = H * 0.6, top = H * 0.455, len = W * 0.12, hgt = H * 0.03, ext = Math.min(1, Math.abs(w) / 0.9), dir = w < 0 ? -1 : 1;
  ctx.fillStyle = "rgba(90,70,40,.3)"; ctx.beginPath(); ctx.ellipse(x - 4, base + 2, 7, 2, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(x, base); ctx.lineTo(x, top - 3); ctx.stroke();
  const ang = (0.08 + 0.92 * Math.sqrt(ext)) * 1.45, ux = dir * Math.sin(ang), uy = Math.cos(ang); // along the cloth, from straight down to straight out
  const amp = hgt * (0.06 + 0.22 * ext), k = 9 + 4 * ext, wv = 3 + 9 * ext, N = 12, pt = (i, edge) => {
    const u = i / N, off = amp * u * Math.sin(k * u - wv * t); // ripples run out to the free end
    return { x: x + ux * len * u - uy * off * dir, y: top + edge * hgt + uy * len * u * 0.9 + ux * off * dir };
  };
  ctx.fillStyle = "#c8372d"; ctx.lineWidth = 1.5; ctx.beginPath();
  for (let i = 0; i <= N; i++) { const p = pt(i, 0); ctx.lineTo(p.x, p.y); }
  for (let i = N; i >= 0; i--) { const p = pt(i, 1 - 0.25 * i / N); ctx.lineTo(p.x, p.y); }
  ctx.closePath(); ctx.fill(); ctx.stroke();
}
const streaks = Array.from({ length: 48 }, (_, i) => ({ x: ((i * 0.618) % 1), y: ((i * 0.377) % 1), len: 0.5 + ((i * 0.71) % 0.5), sp: 0.7 + ((i * 0.53) % 0.6) }));
function drawStreaks(w, dt) { // more, longer, thicker and faster with the wind, blowing its way; none in a calm
  const a = Math.min(2, Math.abs(w)), dir = w < 0 ? -1 : 1, n = Math.round(streaks.length * Math.min(1, Math.max(0, a - 0.06) / 0.9));
  ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 1.5 + 1.5 * Math.min(1, a); ctx.lineCap = "round";
  streaks.forEach((p, i) => {
    p.x = ((p.x + 0.1 + dir * p.sp * (0.15 + 0.9 * a) * dt) % 1.2 + 1.2) % 1.2 - 0.1; // wraps within −0.1..1.1 screens
    if (i >= n) return;
    const X = p.x * W, Y = H * (0.06 + 0.6 * p.y) + Math.sin(p.x * 9 + i) * 4, l = p.len * (15 + 55 * a);
    ctx.globalAlpha = Math.min(1, 0.3 + a) * Math.sin(Math.PI * Math.min(1, Math.max(0, (p.x + 0.1) / 1.2)));
    ctx.beginPath(); ctx.moveTo(X, Y); ctx.lineTo(X - dir * l, Y); ctx.stroke();
  });
  ctx.globalAlpha = 1;
}
// ---- the start gate: red chocks lock the ball in the middle (they drop away on release), and while finding level
// a dashed line fixed across the screen shows true level: line the horizon up with it ----
const gating = () => gate && ((phase === "practice" && !cause) || phase === "run");
function drawLock(f) {
  const since = (performance.now() - freedAt) / 1000, a = gating() ? 1 : Math.max(0, 1 - since / 0.4);
  if (!a || ballFall) return;
  const k = scale, z = 0.03 * k, drop = (1 - a) * 0.05 * k;
  ctx.globalAlpha = a; ctx.fillStyle = "#c8372d"; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
  for (const d of [-1, 1]) {
    const p = f.at(d * (BALL_R + 0.014), 0), X = sx(p.x), Y = sy(p.y) - DEPTH * k / 2 + drop;
    ctx.save(); ctx.translate(X, Y); ctx.rotate(f.rot); ctx.beginPath();
    ctx.moveTo(-d * z * 0.25, 0); ctx.lineTo(d * z * 0.9, 0); ctx.lineTo(d * z * 0.9, -z * 1.1); ctx.lineTo(-d * z * 0.25, -z * 0.35); // a wedge against the ball
    ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  }
  ctx.globalAlpha = 1;
}
function drawGate() {
  const since = (performance.now() - freedAt) / 1000, fade = gating() ? (gate === "level" ? 1 : 0) : Math.max(0, 1 - since / 0.5);
  const label = gating() ? (gate === "grab" ? "Grab both ropes" : "Keep it level") : null;
  if (fade > 0) {
    ctx.globalAlpha = fade; ctx.setLineDash([14, 9]); ctx.lineWidth = 3;
    ctx.strokeStyle = INK; ctx.beginPath(); ctx.moveTo(0, L.horizon + 1); ctx.lineTo(W, L.horizon + 1); ctx.stroke();
    ctx.strokeStyle = "#fffbe6"; ctx.lineDashOffset = 0; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, L.horizon); ctx.lineTo(W, L.horizon); ctx.stroke();
    ctx.setLineDash([]);
    if (gate === "level") { // how long until the ball goes
      const w = W * 0.3 * (1 - gateT / LEVEL_S); ctx.fillStyle = "#fffbe6"; ctx.fillRect(W / 2 - w / 2, L.horizon + 30, w, 4);
    }
    ctx.globalAlpha = 1;
  }
  if (label) {
    ctx.font = "700 20px Futura, sans-serif"; ctx.textAlign = "center"; ctx.lineJoin = "round";
    ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.strokeText(label, W / 2, L.horizon - 12);
    ctx.fillStyle = "#fffbe6"; ctx.fillText(label, W / 2, L.horizon - 12);
  }
}
let frameDt = 0;
function draw() {
  const b = beach(), t = performance.now() / 1000, f = boardFrame(), seen = windAt(s.wind, s.t + WARN);
  ctx.save(); ctx.translate(L.pivot.x, L.pivot.y); ctx.rotate(-s.lean); ctx.translate(-L.pivot.x, -L.pivot.y);
  ctx.drawImage(b.c, L.pivot.x - b.R, L.pivot.y - b.R, 2 * b.R, 2 * b.R);
  waves(t); drawFlag(seen, t); drawBoard(f); drawBall(f); drawLock(f);
  ctx.restore();
  drawStreaks(seen, frameDt);
  drawRopes(f);
  drawGate();
  drawStumble();
}
// "Whoa!" on the side you're tipping toward, from WHOA s before the push until it's in, and a soft glow with a
// down-arrow over the other rope: lower that side of the phone to push back. The glow stays until Level!.
function drawStumble() {
  const next = s.stumbles[s.si], e = s.cur?.e ?? (next && next.t0 - s.t <= WHOA ? next : null);
  if (!e || gating() || cause) return;
  const u = s.t - (e.t0 - WHOA), text = Math.min(1, u / 0.15) * Math.max(0, Math.min(1, (e.t0 + e.ramp + 0.5 - s.t) / 0.3));
  if (text > 0) {
    const size = 26 * (0.7 + 0.3 * Math.min(1, u / 0.15));
    ctx.globalAlpha = text; ctx.font = `700 ${size}px Futura, sans-serif`; ctx.textAlign = "center"; ctx.lineJoin = "round";
    ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.strokeText("Whoa!", W / 2 + e.dir * W * 0.27, H * 0.2);
    ctx.fillStyle = "#fffbe6"; ctx.fillText("Whoa!", W / 2 + e.dir * W * 0.27, H * 0.2);
  }
  const x = e.dir > 0 ? L.grip.l : L.grip.r, y = L.grip.top - H * 0.07, a = Math.min(1, u / 0.15) * (0.45 + 0.15 * Math.sin(8 * u));
  const g = ctx.createRadialGradient(x, y, 0, x, y, W * 0.14);
  g.addColorStop(0, "rgba(255,251,230,.55)"); g.addColorStop(1, "rgba(255,251,230,0)");
  ctx.globalAlpha = a; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, W * 0.14, 0, 7); ctx.fill();
  ctx.globalAlpha = Math.min(1, a * 1.6); ctx.strokeStyle = "#fffbe6"; ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.beginPath();
  ctx.moveTo(x, y - 14); ctx.lineTo(x, y + 10); ctx.moveTo(x - 8, y + 2); ctx.lineTo(x, y + 10); ctx.lineTo(x + 8, y + 2); ctx.stroke();
  ctx.globalAlpha = 1;
}

// ---- coaching: both grips held, the phone still and level ----
function coach() { // upright too: tipped back, turning the phone about its long axis would roll it against gravity
  const upright = fake != null || !raw || Math.abs(tipBack(raw.b, raw.g)) < 30 * DEG;
  const held = thumbs.L && thumbs.R, still = upright && Math.abs(phi) < 3 * DEG && Math.abs(phiV) < 0.25;
  $("coach-ropes").classList.toggle("ok", !!held); $("coach-still").classList.toggle("ok", still);
}

let last = performance.now(), acc = 0;
const STEP = 1 / 240;
// ?debug=1 on a phone: the sensor numbers on screen, for reading off a device (rates in deg/s, angles in degrees)
const readout = READOUT ? document.body.appendChild(Object.assign(document.createElement("pre"), { id: "readout" })) : null;
if (readout) readout.style.cssText = "position:fixed;top:4px;left:4px;margin:0;padding:3px 5px;font:10px/1.35 monospace;color:#fff;background:rgba(0,0,0,.55);border-radius:4px;z-index:60;pointer-events:none";
function readoutText() {
  const ang = (v) => (v == null ? "–" : (v >= 0 ? "+" : "") + (v / DEG).toFixed(1) + "°");
  const rel = (r) => (r == null ? null : Math.atan2(Math.sin(r - cal), Math.cos(r - cal)));
  const rate = (k) => (lastRR?.[k] == null ? "–" : lastRR[k].toFixed(0));
  const turn = (k) => (turnRate ? (turnRate[k] / DEG).toFixed(0) : "–");
  return [`build ${BUILD} path ${oriented() ? "orientation" : raw ? "gravity" : "none"}${GRAVITY_ONLY ? " (forced)" : ""}`,
    `turn x ${turn("x")} y ${turn("y")} z ${turn("z")}°/s`, `rate α ${rate("alpha")} β ${rate("beta")} γ ${rate("gamma")}`,
    `tip ${raw ? (tipBack(raw.b, raw.g) / DEG).toFixed(0) + "°" : "–"} gravity ${ang(rel(raw ? screenRoll(raw.b, raw.g) : null))}`,
    `roll ${ang(rel(roll()))} lean ${ang(s.lean)} trim ${ang(s.trim)}`, stumbleText(ang)].join("\n");
}
function stumbleText(ang) { // the stumble now, or the next one: when, how far and how fast
  const e = s.cur?.e ?? s.stumbles[s.si];
  if (!e) return "stumble none";
  const now = s.cur ? ((s.t - e.t0) < e.ramp ? "push" : `hold ${s.cur.held.toFixed(2)}s`) : `in ${(e.t0 - s.t).toFixed(1)}s`;
  return `stumble ${now} at ${e.t0.toFixed(1)}s ${ang(e.dir * e.ang)} over ${e.ramp.toFixed(2)}s`;
}
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; acc += dt; frameDt = dt;
  const prev = phi; phi = readPhi(phi, dt);
  if (dt > 0) phiV += ((phi - prev) / dt - phiV) * (1 - Math.exp(-dt / 0.08));
  while (acc >= STEP) { step(STEP); acc -= STEP; }
  if (phase === "run") $("time").textContent = fmt(s.t * 1000);
  $("bubble").style.transform = `translateX(${-clamp(phi / (10 * DEG), -1, 1) * 15}px)`; // runs uphill; at the edge 10° off level
  coach(); draw();
  if (readout) readout.textContent = readoutText();
  requestAnimationFrame(frame);
}

// ---- start: phones only. iOS asks for motion access on a tap; no tilt events at all means no sensor. ----
const phone = matchMedia("(pointer: coarse)").matches && "DeviceOrientationEvent" in window;
function noGo(text) { $("how").textContent = text; document.querySelector(".flat").style.display = "none"; $("hint").textContent = ""; $("go").classList.add("hidden"); }
async function wake() { try { await navigator.wakeLock?.request("screen"); } catch {} }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && phase !== "intro") wake(); });
if (!phone && !DEBUG) noGo("Hold the Line needs a phone: your thumbs hold the ropes and the phone is your balance. Open this page on your phone.");
$("go").onclick = async () => {
  if (!DEBUG) {
    let answer = "";
    try { // iOS asks (both in the same tap); others may just say "prompt"
      const asks = [DeviceOrientationEvent.requestPermission?.(), window.DeviceMotionEvent?.requestPermission?.()];
      answer = (await Promise.all(asks))[0];
    } catch { answer = "denied"; }
    if (answer === "denied") return noGo("Hold the Line needs motion access. On iPhone: Settings → Apps → Safari → Advanced → Website Data, delete this site, then reopen the game and tap Allow.");
    const t = performance.now();
    while (!sensed && performance.now() - t < 1500) await new Promise((r) => setTimeout(r, 50));
    if (!sensed) return noGo("No tilt readings. Hold the Line needs a phone with motion access allowed.");
  }
  screen.orientation?.lock?.("portrait").catch(() => {});
  wake(); level();
  show("intro", false); menu();
};
for (const id of ["practice", "again-practice"]) $(id).onclick = () => startPractice();
for (const id of ["run", "real", "again"]) $(id).onclick = () => startRun();
$("level").onclick = () => { level(); pop("Level"); };

if (DEBUG) { // desktop testing: arrows tilt the phone a degree at a time; the mouse sets a rope and leaves it held
  addEventListener("keydown", (e) => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) fake = clamp((fake ?? 0) + d * DEG, -MAX_TILT, MAX_TILT);
  });
  window.__htl = { state: () => ({ phase, stage, cause, gate, oriented: oriented(), ...s, wind: windAt(s.wind, s.t), seed: SEED, lean: s.lean / DEG, phi: phi / DEG }),
    seek: (t) => { s.t = t; }, // jump the run clock (the wind follows it)
    tilt: (deg) => { fake = deg == null ? null : deg * DEG; }, gate: () => [gate, gateT],
    hold: (side, pull) => { thumbs[side] = pull == null ? null : { id: side, y: L.grip.top + pull * (L.grip.bot - L.grip.top) }; }, lean: (deg) => { s.lean = deg * DEG; } };
}
if (ACTION) {
  const ep = DATA.episode ? `Episode ${DATA.episode} · ` : "";
  $("kind").textContent = `${ep}Season challenge · Scored`; $("leave").href = ACTION; // the game's page: your best and the results
  if ($("modePill")) $("modePill").textContent = "Season · Scored";
  $("hint").textContent = "Scored: everyone gets the same wind. Play as many real runs as you like while it's open; your best counts. Practice doesn't count.";
} else {
  $("kind").textContent = "Free play · For fun";
  if ($("modePill")) $("modePill").textContent = "Free play · For fun";
  $("hint").textContent = "Free play (not scored): fresh random wind & stumbles every run. Your personal best is saved separately from season scores.";
}
resize(); hud(); requestAnimationFrame(frame);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
}
