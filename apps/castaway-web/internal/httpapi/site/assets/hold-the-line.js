{ // own block: page scripts share one global scope
// Hold the Line (admin prototype), side view, phone held sideways in both hands. The castaway stands on a beam
// holding two ropes; each rope runs up over a pulley and lifts one end of a board with a ball on it, and near each
// end of the board is a hole. Each thumb is a rope: slide it down to pull, which raises that end; lift it and the
// rope goes slack and that end drops. Tilting the phone keeps the castaway upright on the beam, but every lean drags
// the ropes (the hands move with the body) and tilts the board. Ball in a hole, or a fall off the beam, ends the
// run. Every 30 s a new stage makes the ropes touchier, the lean drag stronger and the wind gustier.
const DEG = Math.PI / 180;
const BOARD_L = 1.0, HOLE_IN = 0.4, HOLE_W = 0.065; // the board (m); each hole from HOLE_IN to HOLE_IN + HOLE_W from its middle
const BALL_R = 0.022;
const RANGE = 0.24;            // how far a pulled rope lifts its end (m)
const SLACK_H = -0.08;         // where a slack rope's end drops to, below the range
const ROPE_RESP = 10;          // how fast a held end follows the thumb (1/s)
const SLACK_V = 1.2;           // how fast a slack end drops (m/s)
const MAX_BOARD = 20 * DEG;    // the board's tilt, at most
const BALL_G = 3.0;            // the ball's pull along a tilted board, g·sin(tilt) slowed down (m/s²)
const ROLL = 0.25;             // rolling friction (1/s): it coasts, so a late correction overshoots
const INSTAB = 2.2;            // the lean falls away from upright: an inverted pendulum (1/s²)
const LEAN_DAMP = 0.6;         // (1/s)
const CTRL = 3.0;              // how hard a tilted phone pushes the lean back (1/s² per radian)
const LEAN0 = 0.8 * DEG;       // the lean at the start, either way
const FALL_LEAN = 25 * DEG;    // past this the castaway falls off the beam
const MAX_TILT = 30 * DEG, DEAD = 0.5 * DEG; // phone roll used, and ignored jitter
const STAGE_S = 30;
// Stage 1's coupling (m of rope per radian of lean), gust strength (1/s²) and seconds between gusts; each stage
// adds to rope sensitivity (thumb → height), coupling and gusts.
const K0 = 0.12, GUST0 = 0.35, GUST_EVERY = 2.5;
const VIEW = { x0: -0.75, x1: 0.75, y0: 0, y1: 1.08 };
const DEBUG = location.search.includes("debug");

// <physics> (pure: no page state; a self-check can evaluate this part alone)
const stageOf = (t) => 1 + Math.floor(t / STAGE_S);
function tuning(stage) {
  const n = stage - 1;
  return { sens: 1 + 0.15 * n, k: K0 * (1 + 0.25 * n), gust: GUST0 * (1 + 0.3 * n), every: GUST_EVERY / (1 + 0.15 * n) };
}
function newState(rand) {
  return { hL: RANGE / 2, hR: RANGE / 2, x: 0, v: 0, lean: (rand() < 0.5 ? -1 : 1) * LEAN0, leanV: 0, gust: 0, gustTo: 0, gustIn: 1, t: 0 };
}
// A held rope's end height for a pull (0..1, the thumb's place top to bottom), and the inverse.
const ropeTarget = (p, sens) => Math.max(0, Math.min(RANGE, RANGE / 2 + sens * (p - 0.5) * RANGE));
const pullFor = (h, sens) => 0.5 + (h - RANGE / 2) / (sens * RANGE);
// The board's end heights with the lean's drag: leaning right raises the left end and lowers the right one.
function ends(s, k) { const c = k * s.lean; return { l: s.hL + c, r: s.hR - c }; }
// tilt: + is the right end lower, so the ball rolls right.
function tilt(s, k) { const e = ends(s, k); return Math.max(-MAX_BOARD, Math.min(MAX_BOARD, Math.atan2(e.l - e.r, BOARD_L))); }
// One step. inp: { pL, pR (pull 0..1, or null when that thumb is off), phi (the phone's roll, + is right side
// down) }. Returns "ball", "ropes" (both let go: the board drops) or "beam" when the run is over, else null.
function physics(s, inp, dt, stage, rand) {
  const tu = tuning(stage);
  for (const [h, p] of [["hL", inp.pL], ["hR", inp.pR]]) {
    if (p == null) s[h] = Math.max(SLACK_H, s[h] - SLACK_V * dt);
    else s[h] += (ropeTarget(p, tu.sens) - s[h]) * (1 - Math.exp(-ROPE_RESP * dt));
  }
  if ((s.gustIn -= dt) <= 0) { s.gustTo = (rand() * 2 - 1) * tu.gust; s.gustIn = tu.every * (0.5 + rand()); }
  s.gust += (s.gustTo - s.gust) * (1 - Math.exp(-2 * dt));
  s.leanV += (INSTAB * Math.sin(s.lean) - LEAN_DAMP * s.leanV + CTRL * inp.phi + s.gust) * dt;
  s.lean += s.leanV * dt;
  s.v += (BALL_G * Math.sin(tilt(s, tu.k)) - ROLL * s.v) * dt;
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
let scale = 1, cx = 0, cy = 0, W = 0, H = 0, bg = null;
function resize() {
  const d = devicePixelRatio || 1, top = 34, bottom = 56;
  W = innerWidth; H = innerHeight; canvas.width = W * d; canvas.height = H * d;
  scale = Math.min(W / (VIEW.x1 - VIEW.x0), (H - top - bottom) / (VIEW.y1 - VIEW.y0));
  cx = W / 2 - ((VIEW.x0 + VIEW.x1) / 2) * scale;
  cy = H - bottom - (H - top - bottom - (VIEW.y1 - VIEW.y0) * scale) / 2 + VIEW.y0 * scale;
  ctx.setTransform(d, 0, 0, d, 0, 0); bg = null;
}
addEventListener("resize", resize);
const sx = (x) => cx + x * scale, sy = (y) => cy - y * scale;

// ---- tilt: the phone's roll in the screen plane, from deviceorientation, relative to a calibrated "level".
// Gravity in the phone's frame is (sin γ cos β, −sin β), whichever way the screen is turned; the screen's angle
// (90 or −90 held sideways) turns that into the roll on screen. Near flat it has no direction, so keep the last.
let raw = null, cal = 0, fake = null, sensed = false;
addEventListener("deviceorientation", (e) => {
  if (e.beta == null || e.gamma == null) return;
  raw = { b: e.beta * DEG, g: e.gamma * DEG }; sensed = true;
});
const screenAngle = () => (screen.orientation?.angle ?? window.orientation ?? 0) * DEG;
function roll() {
  if (!raw) return null;
  const x = Math.sin(raw.g) * Math.cos(raw.b), y = Math.sin(raw.b);
  return Math.hypot(x, y) < 0.3 ? null : Math.atan2(x, y) + screenAngle();
}
function level() { const r = roll(); if (r != null) cal = r; }
function readPhi(prev) {
  if (fake != null) return fake;
  const r = roll();
  if (r == null) return prev;
  let d = Math.atan2(Math.sin(r - cal), Math.cos(r - cal));
  d = Math.abs(d) < DEAD ? 0 : d - Math.sign(d) * DEAD;
  return clamp(d, -MAX_TILT, MAX_TILT);
}

// ---- thumbs: the left half of the screen is the left rope, the right half the right one. Lower = more pull. ----
const thumbs = { L: null, R: null }; // { id, x, y }
const pullAt = (y) => clamp((y - H * 0.18) / (H * 0.64), 0, 1);
canvas.addEventListener("pointerdown", (e) => {
  const side = e.clientX < W / 2 ? "L" : "R";
  thumbs[side] = { id: e.pointerId, x: e.clientX, y: e.clientY };
  try { canvas.setPointerCapture(e.pointerId); } catch {}
});
canvas.addEventListener("pointermove", (e) => {
  for (const t of Object.values(thumbs)) if (t?.id === e.pointerId) { t.x = e.clientX; t.y = e.clientY; }
});
function letGo(e) {
  if (DEBUG && e.pointerType === "mouse") return; // a desktop has one mouse: a rope stays held where you left it
  for (const k of ["L", "R"]) if (thumbs[k]?.id === e.pointerId) thumbs[k] = null;
}
canvas.addEventListener("pointerup", letGo);
canvas.addEventListener("pointercancel", letGo);
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
const input = (phi) => ({ pL: thumbs.L ? pullAt(thumbs.L.y) : null, pR: thumbs.R ? pullAt(thumbs.R.y) : null, phi });

// ---- game state ----
// phase: intro, practice, countdown, run, over (falling, before the card), done.
let s = newState(Math.random), phase = "intro", phi = 0, stage = 1, cause = null, overFor = 0, ballFall = null;
const BEST_KEY = "hold-the-line-best";
const best = () => +localStorage.getItem(BEST_KEY) || 0;
function fmt(ms) { const t = Math.max(0, ms) / 1000; return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`; }
function pop(text) { const el = $("pop"); el.textContent = text; el.classList.toggle("long", text.length > 12); el.classList.remove("go"); void el.offsetWidth; el.classList.add("go"); }
function reset() { s = newState(Math.random); stage = 1; cause = null; ballFall = null; overFor = 0; $("stage").textContent = 1; }
function hud() { $("time").textContent = fmt(s.t * 1000); $("best").textContent = best() ? fmt(best()) : "–"; }
function holdLevel(then) {
  const el = $("count"); el.classList.add("msg"); el.classList.remove("hidden"); el.textContent = "Hold your phone level";
  setTimeout(() => { el.classList.remove("msg"); el.classList.add("hidden"); level(); then(); }, 1400);
}
function startPractice() {
  reset(); hud(); phase = "practice";
  $("practicing").classList.remove("hidden"); $("ready").classList.remove("hidden"); pop("Practice!");
}
function startCountdown() {
  phase = "countdown"; $("practicing").classList.add("hidden"); $("ready").classList.add("hidden");
  reset(); hud();
  holdLevel(() => {
    let n = 3;
    const el = $("count"); el.classList.remove("hidden"); el.textContent = n;
    const tick = setInterval(() => {
      n--;
      if (n > 0) { el.textContent = n; return; }
      clearInterval(tick); el.classList.add("hidden");
      reset(); phase = "run"; pop("Go!");
    }, 800);
  });
}
const CAUSES = { ball: "Ball dropped", ropes: "Ball dropped: you let go", beam: "Fell off the beam" };
function over(why) { // the ball falls or the castaway does; the card follows
  cause = why; overFor = 0; navigator.vibrate?.([40, 30, 40]);
  if (why !== "beam") { const f = boardFrame(); const p = f.at(s.x, BALL_R); ballFall = { x: p.x, y: p.y, vx: s.v * Math.cos(f.rot), vy: 0 }; }
  pop(CAUSES[why] + "!");
  if (phase === "practice") { setTimeout(() => { if (phase === "practice") { reset(); pop("Again!"); } }, 1300); return; }
  phase = "over";
}
function finish() {
  phase = "done";
  const ms = Math.round(s.t * 1000), prev = best(), isBest = ms > prev;
  if (isBest) localStorage.setItem(BEST_KEY, ms);
  $("cause").textContent = CAUSES[cause]; $("final").textContent = fmt(ms);
  $("summary").textContent = `Stage ${stage}` + (prev && !isBest ? ` · best ${fmt(prev)}` : "") + ". Not scored.";
  const row = $("stamps"); row.textContent = "";
  $("done").classList.remove("hidden"); hud();
  if (isBest) setTimeout(() => { const el = document.createElement("span"); el.className = "stamp ace"; el.textContent = "New best"; row.append(el); navigator.vibrate?.(25); }, 400);
}

// ---- the game step (fixed 240 Hz) ----
function step(dt) {
  if (phase === "practice" && !cause || phase === "run") {
    const why = physics(s, input(phi), dt, phase === "run" ? stageOf(s.t) : 1, Math.random);
    if (phase === "run" && stageOf(s.t) !== stage) {
      stage = stageOf(s.t); $("stage").textContent = stage; pop(`Stage ${stage}: hands down the rope`); navigator.vibrate?.(20);
    }
    if (why) over(why);
    return;
  }
  if (cause) { // after the end: the ball drops through, or the castaway keeps falling
    overFor += dt;
    if (ballFall) { ballFall.vy -= 9.8 * dt; ballFall.x += ballFall.vx * dt; ballFall.y += ballFall.vy * dt; }
    else if (Math.abs(s.lean) < 80 * DEG) { s.leanV += 6 * Math.sign(s.lean) * dt; s.lean += s.leanV * dt; }
    if (phase === "over" && overFor > 1.1) finish();
  }
}

// ---- the board in the world: its middle hangs at BOARD_Y plus the ends' mean height ----
const BOARD_Y = 0.68, BOARD_T = 0.022, PULLEY = { x: BOARD_L / 2, y: 0.99, r: 0.026 }, FEET = { x: 0, y: 0.13 };
function boardFrame() {
  const k = tuning(stage).k, e = ends(s, k), rot = tilt(s, k), mid = BOARD_Y + (e.l + e.r) / 2;
  const c = Math.cos(rot), n = Math.sin(rot);
  return { rot, at: (u, v) => ({ x: u * c + v * n, y: mid - u * n + v * c }) }; // u along the board, v up from its top
}
const body = (u, v) => { const c = Math.cos(s.lean), n = Math.sin(s.lean); return { x: FEET.x + u * c + v * n, y: FEET.y - u * n + v * c }; };

// ---- drawing: flat, matte, Tilt Table's jungle ----
const INK = "#2b2418", ROPE = "#d9c08a";
const rnd = ((seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647))(51);
const FRONDS = Array.from({ length: 26 }, () => ({ x: rnd(), y: rnd() * 0.7, a: rnd() * 6.3, s: 0.6 + rnd() * 0.9, k: rnd() < 0.5 }));
function leaf(g, x, y, a, sz, color, vein) {
  g.save(); g.translate(x, y); g.rotate(a); g.scale(sz, sz);
  g.fillStyle = color; g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(18, -26, 62, -24, 84, 0); g.bezierCurveTo(62, 24, 18, 26, 0, 0); g.fill();
  g.strokeStyle = vein; g.lineWidth = 2; g.beginPath(); g.moveTo(2, 0); g.lineTo(80, 0); g.stroke();
  g.restore();
}
function jungle() { // sky through the canopy, fronds, sand: drawn once per size
  if (bg) return bg;
  const d = devicePixelRatio || 1, c = document.createElement("canvas"); c.width = W * d; c.height = H * d;
  const g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0);
  const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, "#9cc9a4"); sky.addColorStop(0.6, "#4f7f4a"); sky.addColorStop(1, "#2c4a2b");
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  FRONDS.forEach((l) => leaf(g, l.x * W, l.y * H, l.a, l.s, l.k ? "rgba(40,80,40,.55)" : "rgba(30,60,30,.5)", "rgba(20,40,15,.35)"));
  const sand = sy(0.04);
  g.fillStyle = "#c9ad74"; g.fillRect(0, sand, W, H - sand);
  g.fillStyle = "rgba(120,90,40,.25)"; for (let i = 0; i < W / 3; i++) g.fillRect(rnd() * W, sand + rnd() * (H - sand), 2, 2);
  bg = c; return c;
}
function bamboo(x0, y0, x1, y1, w, color = "#c9b25e") {
  const len = Math.hypot(x1 - x0, y1 - y0);
  ctx.save(); ctx.translate(x0, y0); ctx.rotate(Math.atan2(y1 - y0, x1 - x0));
  ctx.fillStyle = color; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(0, -w / 2, len, w, w / 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "rgba(255,255,230,.35)"; ctx.fillRect(w * 0.3, -w / 2 + 2, len - w * 0.6, w * 0.22);
  ctx.restore();
}
function line(a, b, w, color) { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(sx(a.x), sy(a.y)); ctx.lineTo(sx(b.x), sy(b.y)); ctx.stroke(); }
function drawFrame() { // two posts, a crossbar and a pulley over each end of the board
  const k = scale;
  bamboo(sx(-0.64), sy(0.03), sx(-0.64), sy(1.05), 0.04 * k);
  bamboo(sx(0.64), sy(0.03), sx(0.64), sy(1.05), 0.04 * k);
  bamboo(sx(-0.68), sy(1.03), sx(0.68), sy(1.03), 0.035 * k);
  for (const d of [-1, 1]) {
    ctx.fillStyle = "#6b4423"; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(sx(d * PULLEY.x), sy(PULLEY.y), PULLEY.r * k, 0, 7); ctx.fill(); ctx.stroke();
  }
}
function drawBeam() {
  const k = scale;
  for (const x of [-0.3, 0.3]) { ctx.fillStyle = "#7a5230"; ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.rect(sx(x - 0.03), sy(0.11), 0.06 * k, 0.08 * k); ctx.fill(); ctx.stroke(); }
  bamboo(sx(-0.4), sy(0.115), sx(0.4), sy(0.115), 0.03 * k, "#a0703e");
}
function drawCastaway() { // a buff-wearing castaway, leaning from the feet; arms up to the ropes
  const k = scale, pulls = input(phi);
  // danger marks: past these the castaway falls
  for (const d of [-1, 1]) { const a = body(0, 0), b = { x: FEET.x + Math.sin(d * FALL_LEAN) * 0.5, y: FEET.y + Math.cos(FALL_LEAN) * 0.5 }; ctx.setLineDash([4, 6]); line(a, b, 1.5, "rgba(200,55,45,.55)"); ctx.setLineDash([]); }
  const hip = body(0, 0.17), neck = body(0, 0.31), head = body(0, 0.36);
  line(body(-0.025, 0), hip, 0.03 * k, "#5a4630"); line(body(0.025, 0), hip, 0.03 * k, "#5a4630");
  line(hip, neck, 0.06 * k, "#2f6b3a");
  const hand = (d, p) => body(d * 0.14, 0.27 + 0.12 * (1 - (p ?? 0.15))); // pulling draws the hand down
  const hands = { L: hand(-1, pulls.pL), R: hand(1, pulls.pR) };
  for (const d of [-1, 1]) line(body(d * 0.04, 0.3), hands[d < 0 ? "L" : "R"], 0.022 * k, "#b07a4f");
  ctx.fillStyle = "#b07a4f"; ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(sx(head.x), sy(head.y), 0.04 * k, 0, 7); ctx.fill(); ctx.stroke();
  const buff = body(0, 0.385); ctx.fillStyle = "#c8372d"; ctx.beginPath(); ctx.ellipse(sx(buff.x), sy(buff.y), 0.04 * k, 0.014 * k, s.lean, 0, 7); ctx.fill();
  return hands;
}
function drawRopes(hands, f) { // board end → up to the pulley → down to the hand: straight when pulled, sagging when slack
  const pulls = input(phi), k = scale;
  for (const d of [-1, 1]) {
    const side = d < 0 ? "L" : "R", end = f.at(d * BOARD_L / 2 * 0.96, 0), top = { x: d * PULLEY.x, y: PULLEY.y };
    line(end, { x: end.x, y: top.y }, 0.008 * k, ROPE);
    const from = { x: d * (PULLEY.x - PULLEY.r), y: PULLEY.y }, to = hands[side];
    ctx.strokeStyle = ROPE; ctx.lineWidth = 0.008 * k; ctx.beginPath(); ctx.moveTo(sx(from.x), sy(from.y));
    if ((side === "L" ? pulls.pL : pulls.pR) == null) ctx.quadraticCurveTo(sx((from.x + to.x) / 2), sy(Math.min(from.y, to.y) - 0.22), sx(to.x), sy(to.y));
    else ctx.lineTo(sx(to.x), sy(to.y));
    ctx.stroke();
  }
}
function drawBoard(f) { // the board, a hole near each end
  const k = scale, a = HOLE_IN, b = HOLE_IN + HOLE_W, L = BOARD_L / 2;
  const p = f.at(0, 0);
  ctx.save(); ctx.translate(sx(p.x), sy(p.y)); ctx.rotate(f.rot);
  ctx.fillStyle = "#a0703e"; ctx.strokeStyle = INK; ctx.lineWidth = 2;
  for (const [u0, u1] of [[-L, -b], [-a, a], [b, L]]) { ctx.beginPath(); ctx.rect(u0 * k, 0, (u1 - u0) * k, BOARD_T * k); ctx.fill(); ctx.stroke(); }
  ctx.fillStyle = "rgba(20,12,4,.55)"; for (const d of [-1, 1]) ctx.fillRect((d < 0 ? -b : a) * k, 0, HOLE_W * k, BOARD_T * k * 0.4);
  ctx.restore();
}
function drawBall(f) {
  const p = ballFall ?? f.at(s.x, BALL_R), k = scale, r = BALL_R * k;
  const g = ctx.createRadialGradient(sx(p.x) - r * 0.4, sy(p.y) - r * 0.4, r * 0.1, sx(p.x), sy(p.y), r); g.addColorStop(0, "#f3e9d2"); g.addColorStop(1, "#8e7d5c");
  ctx.fillStyle = g; ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y), r, 0, 7); ctx.fill(); ctx.stroke();
}
function drawThumbs() { // a grip ring under each thumb, or a pulsing "hold here" where one should be
  const t = performance.now() / 1000, pulse = 0.5 + 0.5 * Math.sin(t * 5), live = phase === "practice" || phase === "run" || phase === "countdown";
  for (const side of ["L", "R"]) {
    const th = thumbs[side];
    if (th) { ctx.strokeStyle = "rgba(236,230,214,.7)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(th.x, th.y, 30, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.moveTo(th.x - 16, th.y); ctx.lineTo(th.x + 16, th.y); ctx.stroke(); }
    else if (live) {
      const x = side === "L" ? W * 0.1 : W * 0.9, y = H * 0.5;
      ctx.strokeStyle = `rgba(232,185,35,${0.4 + 0.5 * pulse})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, 30, 0, 7); ctx.stroke();
      ctx.fillStyle = "#e8b923"; ctx.font = "600 12px Futura, sans-serif"; ctx.textAlign = "center"; ctx.fillText("HOLD", x, y + 4);
    }
  }
}
function draw() {
  ctx.drawImage(jungle(), 0, 0, W, H);
  drawFrame(); drawBeam();
  const hands = drawCastaway(), f = boardFrame();
  drawRopes(hands, f); drawBoard(f); drawBall(f); drawThumbs();
}

let last = performance.now(), acc = 0;
const STEP = 1 / 240;
function frame(now) {
  acc += Math.min(0.05, (now - last) / 1000); last = now;
  phi = readPhi(phi);
  while (acc >= STEP) { step(STEP); acc -= STEP; }
  if (phase === "run") $("time").textContent = fmt(s.t * 1000);
  $("bubble").style.transform = `translateX(${-clamp(phi / MAX_TILT, -1, 1) * 15}px)`; // runs uphill
  draw();
  requestAnimationFrame(frame);
}

// ---- start: phones only. iOS asks for motion access on a tap; no tilt events at all means no sensor. ----
const phone = matchMedia("(pointer: coarse)").matches && "DeviceOrientationEvent" in window;
function noGo(text) { $("how").textContent = text; document.querySelector(".flat").style.display = "none"; $("hint").textContent = ""; $("go").classList.add("hidden"); }
async function wake() { try { await navigator.wakeLock?.request("screen"); } catch {} }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && phase !== "intro") wake(); });
if (!phone && !DEBUG) noGo("Hold the Line needs a phone: your thumbs pull the ropes and tilting it keeps you on the beam. Open this page on your phone.");
$("go").onclick = async () => {
  if (!DEBUG) {
    let answer = "";
    try { answer = await DeviceOrientationEvent.requestPermission?.(); } catch { answer = "denied"; } // iOS asks; others may just say "prompt"
    if (answer === "denied") return noGo("Hold the Line needs motion access. On iPhone: Settings → Apps → Safari → Advanced → Website Data, delete this site, then reopen the game and tap Allow.");
    const t = performance.now();
    while (!sensed && performance.now() - t < 1500) await new Promise((r) => setTimeout(r, 50));
    if (!sensed) return noGo("No tilt readings. Hold the Line needs a phone with motion access allowed.");
  }
  screen.orientation?.lock?.("landscape").catch(() => {});
  wake();
  $("intro").classList.add("hidden");
  holdLevel(startPractice);
};
$("ready").onclick = () => startCountdown();
$("level").onclick = () => { level(); pop("Level"); };
$("again").onclick = () => { $("done").classList.add("hidden"); startCountdown(); };

if (DEBUG) { // desktop testing: arrows tilt the phone a degree at a time; the mouse sets a rope and leaves it held
  addEventListener("keydown", (e) => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) fake = clamp((fake ?? 0) + d * DEG, -MAX_TILT, MAX_TILT);
  });
  window.__htl = { state: () => ({ phase, stage, cause, ...s, lean: s.lean / DEG, phi: phi / DEG }), tilt: (deg) => { fake = deg == null ? null : deg * DEG; }, thumbs };
}
resize(); hud(); requestAnimationFrame(frame);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
}
