{ // own block: page scripts share one global scope
// Fire Making, first person, phone upright in portrait. You kneel at a fire pit on the beach, looking down and a
// little forward at a kindling platform (a nest of coconut husk on a raft of little logs) with a rope strung
// between two posts above it. Four steps, each one's tools popping into the tray at the bottom (tools left, wood
// right), so only what you need now is there:
// 1. Shavings: drag the magnesium block over the nest, then scrape the knife along it: shavings fall on the tinder.
// 2. Spark: drag the ferro rod into the nest, then strike down it. Only a stroke in the right speed band throws
//    sparks onto the tinder (too slow: nothing; too fast: a few that fly wide), each catching with a chance that
//    grows with the shavings and the stroke.
// 3. Blow: fan the phone toward the fire (back and forth along the screen's normal): steady fanning grows the ember
//    to a flame, stopping lets it die back, and fanning wildly at a tiny ember blows it out.
// 4. Build: drag sticks onto the fire. Thin ones catch fast and burn out fast; thick ones need a strong fire, or
//    they soak up its heat and smother it. Get the flame up to the rope and hold it there until it burns through.
// A fire that dies goes back a step: embers left, blow again; nothing left, strike again.

// Shavings: a full pile is 1.
const SHAVE_PER_LEN = 0.015;   // pile per block length of scraping
const SHAVE_VMAX = 5;          // block lengths/s counted at most: frantic scraping chips no faster
const SHAVE_MIN = 0.2;         // the pile you need before you can move on to the spark
// Striking: the striker's speed down the rod, in rod lengths/s.
const V_SLOW = 2.5, V_FAST = 7; // the band that throws sparks
const SPARKS = 16;             // sparks per rod length struck in the band (fewer above it, by (V_FAST/v)²)
const LAND = 0.85;             // the share of them landing in the nest in the band (less above it, by (V_FAST/v)³)
const BAND_EDGE = 0.3;         // a spark's quality is 1 in the band's middle, 1 − BAND_EDGE at its edges and above
const SPARK_CATCH = 0.035, SHAVE_EXP = 1.5; // a landed spark catches with SPARK_CATCH · shavings^SHAVE_EXP · quality
// Blowing. Fanning strength is the mean peak (m/s²) of the phone's back-and-forth acceleration along the screen
// normal over the last FAN_WINDOW s, once there are FAN_HALVES half-swings in it (a single jerk is two or three):
// high-passed over FAN_HP s, ignoring wiggles under FAN_NOISE.
const FAN_HP = 0.4, FAN_NOISE = 0.6, FAN_WINDOW = 2, FAN_HALVES = 4;
const AIR_MIN = 1.5, AIR_GOOD = 5, AIR_WILD = 22; // no air below AIR_MIN, full air from AIR_GOOD, too much past AIR_WILD
const AIR_KEY = 7;             // the desktop fallback's air (Space or the Blow button): steady, gentle fanning
const EMBER0 = 0.12;           // a caught spark's ember (a flame at 1)
const EMBER_GROW = 0.10;       // per second at full air
const EMBER_DECAY = 0.025;     // per second with no air
const EMBER_FRAGILE = 0.35, OVER_KILL = 1.2; // under FRAGILE, over-fanning takes OVER_KILL per s per AIR_WILD over it
const EMBER_COALS = 0.7;       // the most a bed of coals starts the ember at
// Building. Heat is the fire's size: the flame reaches the rope at ROPE_H. It follows what's burning, losing COOL of
// itself per second; cold wood on the fire soaks up ABSORB · d² · l per second until it lights.
const HEAT0 = 1.2, COOL = 0.45, ROPE_H = 16, ROPE_BURN = 3.5, HEAT_OUT = 0.25; // the rope burns through after ROPE_BURN s at ROPE_H; under HEAT_OUT it's out
const TINDER_P = 1.5, TINDER_LIFE = 16, TINDER_RELIGHT = 0.5; // the lit nest's heat, how long it lasts, and the fresh husk a relight from coals gets
// Sticks: thickness d (1 twig, 2 finger, 3 wrist, 4 log) and length l (0.55–1). A stick lights once warmed through:
// warmth rises at (heat − IGN·d)/(WARM·d) per second (falls below that heat), then it gives POW·d·l heat for
// LIFE·d^LIFE_EXP·l s, fading over the last FADE of it.
const IGN = 1.2, WARM = 1.4, ABSORB = 0.13, POW = 1.12, LIFE = 7.5, LIFE_EXP = 1.35, FADE = 0.3;
const AIR_BOOST = 0.3;         // fanning a lit fire adds this share of its heat
const COAL_K = 0.02, COAL_DECAY = 0.05, COAL_MIN = 0.15; // coals: per unit of heat burned, their decay per s, and the least you can blow back up
const TRAY_STICKS = 5, STOCK_EVERY = 1.0, STOCK_FIRST = 0.25; // the wood tray: sticks, refill gap (s), and the first fill's gap
const BAG = [1, 1, 1, 2, 2, 3, 4]; // sticks come in shuffled bags of these thicknesses

// <model> (pure: no page state; a self-check can evaluate this part alone)
function mulberry32(a) {
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const air01 = (air) => Math.max(0, Math.min(1, (air - AIR_MIN) / (AIR_GOOD - AIR_MIN)));
const need = (d) => IGN * d;
const lifeOf = (d, l) => LIFE * d ** LIFE_EXP * l;
// phase: shave, spark, blow, build, won.
function newFire(seed) {
  return { phase: "shave", t: 0, shavings: 0, glow: 0, heat: 0, tinder: 1, coal: 0, rope: 0, sticks: [], tray: [],
    stockT: 0, filled: false, bag: [], outs: 0, smother: false, rnd: mulberry32(seed >>> 0) };
}
function shave(f, lens, dt) { // lens: block lengths scraped over dt s
  const add = SHAVE_PER_LEN * Math.min(lens, SHAVE_VMAX * dt);
  f.shavings = Math.min(1, f.shavings + add);
  return add;
}
// A stroke at v rod lengths/s: its verdict, sparks per rod length, the share landing in the nest, their quality.
function strike(v) {
  if (!(v >= V_SLOW)) return { verdict: "slow", perLen: 0, land: 0, q: 0 };
  if (v <= V_FAST) {
    const m = Math.log(v / V_SLOW) / Math.log(V_FAST / V_SLOW); // 0..1 across the band
    return { verdict: "good", perLen: SPARKS, land: LAND, q: 1 - BAND_EDGE * Math.abs(2 * m - 1) };
  }
  const k = V_FAST / v;
  return { verdict: "fast", perLen: SPARKS * k * k, land: LAND * k * k * k, q: 1 - BAND_EDGE };
}
const catchChance = (S, q) => Math.min(1, SPARK_CATCH * S ** SHAVE_EXP * q);
function spark(f, q, roll) { // a spark of quality q lands on the tinder; roll: a uniform random number
  if (f.phase !== "spark" || roll >= catchChance(f.shavings, q)) return false;
  f.phase = "blow"; f.glow = EMBER0;
  return true;
}
function blowStep(f, air, dt) { // → "flame", "blown" (over-fanned out), "died" (no air) or null
  const over = Math.max(0, air - AIR_WILD) / AIR_WILD, a = air01(air);
  let d = a > 0 ? EMBER_GROW * a : -EMBER_DECAY;
  if (over > 0 && f.glow < EMBER_FRAGILE) d -= OVER_KILL * over;
  f.glow += d * dt; f.coal -= COAL_DECAY * f.coal * dt;
  if (f.glow >= 1) { f.phase = "build"; f.glow = 1; f.heat = HEAT0; f.tinder = Math.max(f.tinder, TINDER_RELIGHT); return "flame"; }
  if (f.glow <= 0) { f.glow = 0; f.phase = "spark"; f.tinder = 1; f.coal = 0; f.outs++; return over > 0 ? "blown" : "died"; }
  return null;
}
function stock(f, dt) { // the wood tray refills: a new stick, or null
  if (f.tray.length >= TRAY_STICKS) { f.filled = true; return null; }
  if ((f.stockT += dt) < (f.filled ? STOCK_EVERY : STOCK_FIRST)) return null;
  f.stockT = 0;
  if (!f.bag.length) {
    f.bag = BAG.slice();
    for (let i = f.bag.length - 1; i > 0; i--) { const j = Math.floor(f.rnd() * (i + 1)); [f.bag[i], f.bag[j]] = [f.bag[j], f.bag[i]]; }
    if (!f.filled) f.bag.push(2, 1, 1); // first deal always starts with twigs so a fresh flame isn't starved
  }
  const st = { d: f.bag.pop(), l: 0.55 + 0.45 * f.rnd() };
  f.tray.push(st);
  return st;
}
function addStick(f, st) { // from the tray onto the fire
  const i = f.tray.indexOf(st);
  if (i >= 0) f.tray.splice(i, 1);
  Object.assign(st, { warm: 0, lit: false, fuel: lifeOf(st.d, st.l), life: lifeOf(st.d, st.l) });
  f.sticks.push(st);
}
const power = (st) => POW * st.d * st.l * Math.min(1, st.fuel / (FADE * st.life));
function buildStep(f, air, dt) { // → "won", "embers" (out, coals left: blow), "dead" (out: strike) or null
  let gen = 0, absorb = 0;
  if (f.tinder > 0) { gen += TINDER_P; f.tinder = Math.max(0, f.tinder - dt / TINDER_LIFE); }
  for (const st of f.sticks) {
    if (st.lit) { gen += power(st); st.fuel -= dt; continue; }
    st.warm = Math.max(0, st.warm + (f.heat - need(st.d)) / (WARM * st.d) * dt);
    absorb += ABSORB * st.d * st.d * st.l;
    if (st.warm >= 1) st.lit = true;
  }
  f.sticks = f.sticks.filter((st) => !st.lit || st.fuel > 0);
  gen *= 1 + AIR_BOOST * air01(air);
  f.smother = absorb > gen - COOL * f.heat && absorb > 0.3;
  f.heat = Math.max(0, f.heat + (gen - absorb - COOL * f.heat) * dt);
  f.coal += (COAL_K * gen - COAL_DECAY * f.coal) * dt;
  if (f.heat >= ROPE_H && (f.rope += dt / ROPE_BURN) >= 1) { f.phase = "won"; return "won"; }
  if (f.heat < HEAT_OUT) { // smothered or burned out: the cold wood comes off
    f.sticks = []; f.heat = 0; f.outs++; f.smother = false;
    if (f.coal >= COAL_MIN) { f.phase = "blow"; f.glow = Math.min(EMBER_COALS, Math.max(EMBER0, f.coal)); return "embers"; }
    f.phase = "spark"; f.tinder = 1; f.coal = 0;
    return "dead";
  }
  return null;
}
// Fanning: feed it the acceleration along the screen normal (m/s²) and the time (s); strength(t) is the air.
function fanTracker() {
  let mean = null, last = null, sign = 0, peak = 0, half = [];
  return {
    push(az, t) {
      const dt = last == null ? 0 : Math.min(0.1, t - last); last = t;
      mean = mean == null ? az : mean + (az - mean) * Math.min(1, dt / FAN_HP);
      const x = az - mean, sg = x > FAN_NOISE ? 1 : x < -FAN_NOISE ? -1 : 0;
      if (sg && sg !== sign) { if (sign) half.push({ t, a: peak }); sign = sg; peak = 0; }
      if (sg && sg === sign) peak = Math.max(peak, Math.abs(x));
      if (half.length && t - half[0].t > FAN_WINDOW) half = half.filter((h) => t - h.t <= FAN_WINDOW);
    },
    strength(t) {
      const h = half.filter((x) => t - x.t <= FAN_WINDOW);
      return h.length < FAN_HALVES ? 0 : h.reduce((s, x) => s + x.a, 0) / h.length;
    },
  };
}
// </model>

const DEG = Math.PI / 180;
const Q = new URLSearchParams(location.search), DEBUG = Q.has("debug");
const $ = (id) => document.getElementById(id);
const canvas = $("c"), ctx = canvas.getContext("2d");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (u) => { u = clamp(u, 0, 1); const c = 1.7; return 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2; }; // easeOutBack: the pop-in
const INK = "#2b2418", ROPE = "#d9c08a";

// ---- layout (CSS px): looking down at the pit, the sea a strip at the top; U scales the props to the screen ----
let W = 0, H = 0, U = 1, L = {}, bg = null;
function resize() {
  const d = devicePixelRatio || 1;
  W = innerWidth; H = innerHeight; canvas.width = W * d; canvas.height = H * d;
  U = Math.min(W / 390, H / 760);
  const top = H * 0.665, bot = H - Math.max(10, H * 0.015);
  L = { horizon: H * 0.135, shore: H * 0.2, ropeY: H * 0.25, posts: [W * 0.08, W * 0.92],
    pit: { x: W / 2, y: H * 0.47, rx: W * 0.37, ry: H * 0.068 }, nest: { x: W / 2, y: H * 0.452, rx: 50 * U, ry: 15 * U },
    meterY: H * 0.625, tray: { top, bot, h: bot - top } };
  L.block = { x: W / 2, y: L.nest.y - 62 * U, w: 120 * U, h: 30 * U };
  const rodLen = 170 * U, a = 58 * DEG, tip = { x: L.nest.x + 8 * U, y: L.nest.y - 6 * U };
  L.rod = { tip, top: { x: tip.x - Math.cos(a) * rodLen, y: tip.y - Math.sin(a) * rodLen }, len: rodLen, ang: a };
  ctx.setTransform(d, 0, 0, d, 0, 0); bg = null;
  for (const it of items) home(it);
}
addEventListener("resize", () => resize());

// ---- items: the tools and sticks you can drag; each pops in at its home in the tray ----
// kind: block, scraper, rod, striker, stick. slot: its place in the tray. placed: snapped in place in the scene.
let items = [];
const SIZES = { block: [120, 30], scraper: [96, 18], rod: [170, 12], striker: [66, 20] };
const THICK = [0, 5, 9, 13, 19];
function size(it) { return it.kind === "stick" ? [it.st.l * 150 * U, THICK[it.st.d] * U] : SIZES[it.kind].map((v) => v * U); }
function home(it) {
  const t = L.tray;
  if (it.placed) {
    if (it.kind === "block") Object.assign(it, { x: L.block.x, y: L.block.y, ang: 0 });
    if (it.kind === "rod") Object.assign(it, { x: (L.rod.tip.x + L.rod.top.x) / 2, y: (L.rod.tip.y + L.rod.top.y) / 2, ang: L.rod.ang });
    return;
  }
  const y = it.kind === "stick" ? t.top + t.h * (0.17 + 0.185 * it.slot) : t.top + t.h * (it.slot ? 0.7 : 0.34);
  it.hx = it.kind === "stick" ? W * 0.75 : W * 0.25; it.hy = y;
  if (!it.held) Object.assign(it, { x: it.hx, y: it.hy, ang: 0 });
}
function addItem(kind, slot, delay = 0, st = null) {
  const it = { kind, slot, st, born: performance.now() / 1000 + delay, gone: null, placed: false, held: false, ang: 0 };
  home(it); items.push(it); return it;
}
function retire(kinds) { const now = performance.now() / 1000; for (const it of items) if (kinds.includes(it.kind) && it.gone == null) { it.gone = now; it.held = false; } }
const live = (it) => it.gone == null && performance.now() / 1000 >= it.born;
function hit(it, x, y) { // inside its (rotated) box, with a margin for fingers
  const [w, h] = size(it), c = Math.cos(-it.ang), s = Math.sin(-it.ang), dx = x - it.x, dy = y - it.y;
  return Math.abs(dx * c - dy * s) < w / 2 + 14 * U && Math.abs(dx * s + dy * c) < h / 2 + 18 * U;
}

// ---- game state ----
// phase (the page): intro, play, done. f.phase (the fire): shave, spark, blow, build, won.
let f = newFire(1), phase = "intro", tip = "", msg = null, done = null;
const BEST_KEY = "fire-making-best";
const best = () => +localStorage.getItem(BEST_KEY) || 0;
const show = (id, on) => $(id).classList.toggle("hidden", !on);
function fmt(ms) { const t = Math.max(0, ms) / 1000; return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`; }
function pop(text) { const el = $("pop"); el.textContent = text; el.classList.toggle("long", text.length > 12); el.classList.remove("go"); void el.offsetWidth; el.classList.add("go"); }
function say(text, color = "#fffbe6", x = W / 2, y = L.nest.y - 100 * U) { msg = { text, color, x, y, at: performance.now() / 1000 }; } // a short word by the action
const STEPS = { shave: 1, spark: 2, blow: 3, build: 4, won: 4 };
const NAMES = { shave: "Shavings", spark: "Spark", blow: "Blow", build: "Build", won: "Fire!" };
function hud() {
  $("time").textContent = fmt(f.t * 1000);
  $("step").textContent = `${STEPS[f.phase]}/4 ${NAMES[f.phase]}`;
}
function restart() {
  f = newFire((Math.random() * 2 ** 32) >>> 0); items = []; particles = []; held = null; stroke = null; msg = null; done = null; burst = 0;
  show("done", false); phase = "play"; enter("shave");
}
// Each step pops in its tools; the last step's go.
function enter(p, why) {
  show("next", false); msg = null;
  if (p === "shave") { addItem("block", 0, 0.1); addItem("scraper", 1, 0.25); }
  if (p === "spark") {
    retire(["block", "scraper", "stick"]); stockSticks = false;
    if (!items.some((it) => it.kind === "rod" && it.gone == null)) { addItem("rod", 0, 0.25); addItem("striker", 1, 0.4); }
    if (why) pop(why === "blown" ? "Blew it out!" : "It's out");
  }
  if (p === "blow") {
    retire(["rod", "striker", "stick"]); stockSticks = false;
    pop(why ? "Embers! Blow" : "It caught!"); navigator.vibrate?.(30);
  }
  if (p === "build") { stockSticks = true; pop("Flame!"); navigator.vibrate?.([20, 40, 20]); for (const st of f.tray) addItem("stick", slotFor(), 0, st); }
  hud();
}
let stockSticks = false;
function slotFor() { for (let i = 0; i < TRAY_STICKS; i++) if (!items.some((it) => it.kind === "stick" && it.gone == null && !it.onFire && it.slot === i)) return i; return 0; }
function win() {
  phase = "done"; burst = performance.now() / 1000; navigator.vibrate?.([30, 50, 30, 50, 60]);
  hud(); show("tip", false); show("blow", false); show("next", false);
  const ms = Math.round(f.t * 1000), prev = best(), isBest = !prev || ms < prev;
  if (isBest) localStorage.setItem(BEST_KEY, ms);
  $("final").textContent = fmt(ms);
  $("summary").textContent = (f.outs ? `${f.outs} restart${f.outs > 1 ? "s" : ""}` : "No restarts") + (prev && !isBest ? ` · best ${fmt(prev)}` : "") + ". Not scored.";
  const row = $("stamps"); row.textContent = "";
  setTimeout(() => { show("done", true); if (isBest) setTimeout(() => { const el = document.createElement("span"); el.className = "stamp ace"; el.textContent = "New best"; row.append(el); }, 400); }, 1600);
}

// ---- input: drag a tool or a stick; the scraper scrapes and the striker strikes while you drag them ----
let held = null, stroke = null, sparkAcc = 0;
canvas.addEventListener("pointerdown", (e) => {
  if (phase !== "play" || held) return;
  const it = [...items].reverse().find((it) => live(it) && !it.placed && !it.onFire && hit(it, e.clientX, e.clientY));
  if (!it) return;
  held = { it, id: e.pointerId, dx: it.x - e.clientX, dy: it.y - e.clientY, x: e.clientX, y: e.clientY, t: e.timeStamp, v: 0 };
  it.held = true;
  try { canvas.setPointerCapture(e.pointerId); } catch {}
});
canvas.addEventListener("pointermove", (e) => {
  if (!held || e.pointerId !== held.id) return;
  for (const ev of e.getCoalescedEvents?.() ?? [e]) move(ev.clientX, ev.clientY, ev.timeStamp);
});
function letGo(e) {
  if (!held || e.pointerId !== held.id) return;
  const it = held.it; held = null; it.held = false; endStroke();
  if (it.kind === "block" && f.phase === "shave" && Math.hypot(it.x - L.block.x, it.y - L.block.y) < 90 * U) { it.placed = true; navigator.vibrate?.(10); }
  else if (it.kind === "rod" && f.phase === "spark" && Math.hypot(it.x - L.nest.x, it.y - (L.nest.y - 60 * U)) < 110 * U) { it.placed = true; navigator.vibrate?.(10); }
  else if (it.kind === "stick" && f.phase === "build" && Math.abs(it.x - L.nest.x) < L.pit.rx && Math.abs(it.y - L.nest.y) < 120 * U) {
    addStick(f, it.st); it.onFire = { ang: (f.sticks.length % 2 ? 1 : -1) * (0.3 + 0.35 * Math.random()), dx: (Math.random() - 0.5) * 30 * U, lift: Math.min(5, f.sticks.length - 1) };
    navigator.vibrate?.(10);
    if (f.heat < need(it.st.d)) say(it.st.d >= 3 ? "Too thick for it yet!" : "Wait for it…", "#ffd27a");
  }
  home(it);
}
canvas.addEventListener("pointerup", letGo);
canvas.addEventListener("pointercancel", letGo);
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
function move(x, y, ts) {
  const it = held.it, dt = (ts - held.t) / 1000, mx = x - held.x, my = y - held.y;
  held.x = x; held.y = y; held.t = ts;
  it.x = x + held.dx; it.y = y + held.dy;
  if (!(dt > 0)) return;
  if (it.kind === "scraper") scrape(it, mx, dt);
  if (it.kind === "striker") rub(it, mx, my, dt);
}
function scrape(it, mx, dt) { // the knife's edge along the held block
  const b = items.find((o) => o.kind === "block" && o.placed && o.gone == null);
  if (!b || f.phase !== "shave" || Math.abs(it.y - L.block.y) > 26 * U || Math.abs(it.x - L.block.x) > L.block.w / 2 + 10 * U) return;
  const before = f.shavings, add = shave(f, Math.abs(mx) / L.block.w, dt);
  if (add > 0) for (let i = 0; i < Math.ceil(add * 400); i++) particles.push({ k: "flake", x: it.x + (Math.random() - 0.5) * 16 * U, y: L.block.y + 12 * U, vx: (Math.random() - 0.5) * 40, vy: 30 + 60 * Math.random(), t: 0 });
  if (before < SHAVE_MIN && f.shavings >= SHAVE_MIN) { show("next", true); say("Enough to try", "#fffbe6"); }
  if (f.shavings >= 1 && before < 1) { say("Full pile!"); setTimeout(() => f.phase === "shave" && toSpark(), 500); }
}
function toSpark() { if (f.phase !== "shave") return; f.phase = "spark"; enter("spark"); }
// The striker on the rod: how far down it (rod lengths) it moved, how fast (smoothed), and the sparks that throws.
function rub(it, mx, my, dt) {
  const rod = items.find((o) => o.kind === "rod" && o.placed && o.gone == null), R = L.rod;
  if (!rod || f.phase !== "spark") return;
  const ux = (R.tip.x - R.top.x) / R.len, uy = (R.tip.y - R.top.y) / R.len, px = it.x - R.top.x, py = it.y - R.top.y;
  const along = (px * ux + py * uy) / R.len, off = Math.abs(px * uy - py * ux), d = (mx * ux + my * uy) / R.len;
  held.v += (d / dt - held.v) * Math.min(1, dt / 0.04);
  if (off > 34 * U || along < -0.05 || along > 1.02) { endStroke(); return; }
  if (d < -0.02) { endStroke(); return; } // going back up for the next stroke
  if (d <= 0) return;
  stroke ??= { len: 0, vsum: 0 };
  stroke.len += d; stroke.vsum += held.v * d;
  const sk = strike(held.v);
  sparkAcc += sk.perLen * d;
  for (; sparkAcc >= 1; sparkAcc--) throwSpark(it.x, it.y, ux, uy, Math.random() < sk.land, sk.q, held.v);
}
function endStroke() {
  if (!stroke) return;
  const s = stroke; stroke = null; sparkAcc = 0;
  if (s.len < 0.2) return;
  const v = s.vsum / s.len, k = strike(v).verdict;
  lastSpeed = v;
  say(k === "slow" ? "Too slow" : k === "fast" ? "Too fast" : "Good!", k === "good" ? "#9be08a" : "#ffb38a", L.rod.top.x - 10 * U, L.rod.top.y + 40 * U);
}
let lastSpeed = null;
function throwSpark(x, y, ux, uy, land, q, v) { // landers arc into the nest; the rest spray off and die
  const T = 0.18 + 0.12 * Math.random(), g = 900;
  if (land) {
    const tx = L.nest.x + (Math.random() - 0.5) * L.nest.rx * 1.4, ty = L.nest.y - 4 * U + (Math.random() - 0.5) * L.nest.ry;
    particles.push({ k: "spark", x, y, vx: (tx - x) / T, vy: (ty - y) / T - g * T / 2, g, t: 0, T, land, q });
  } else {
    const sp = 300 + 120 * v, a = Math.atan2(uy, ux) + (Math.random() - 0.5) * 2.2;
    particles.push({ k: "spark", x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g, t: 0, T: 0.25 + 0.2 * Math.random(), land: false, q });
  }
}

// ---- blowing: devicemotion along the screen normal, or (no motion, a desktop) Space or the Blow button ----
const fan = fanTracker();
let motionSeen = false, keyBlow = false, fakeAir = null;
addEventListener("devicemotion", (e) => {
  const z = e.acceleration?.z ?? e.accelerationIncludingGravity?.z;
  if (z == null) return;
  motionSeen = true; fan.push(z, e.timeStamp / 1000);
});
const air = () => (fakeAir != null ? fakeAir : keyBlow ? AIR_KEY : fan.strength(performance.now() / 1000));
addEventListener("keydown", (e) => { if (e.code === "Space") { keyBlow = true; e.preventDefault(); } });
addEventListener("keyup", (e) => { if (e.code === "Space") keyBlow = false; });
for (const [ev, on] of [["pointerdown", true], ["pointerup", false], ["pointercancel", false], ["pointerleave", false]]) $("blow").addEventListener(ev, () => { keyBlow = on; });

// ---- the step: the fire's model runs at 120 Hz while you play ----
let particles = [], burst = 0, airNow = 0;
const STEP = 1 / 120;
function step(dt) {
  if (phase !== "play") return;
  f.t += dt; airNow = air();
  if (f.phase === "blow") {
    const ev = blowStep(f, airNow, dt);
    if (ev === "flame") enter("build");
    else if (ev) enter("spark", ev);
  } else if (f.phase === "build") {
    const lit = f.sticks.filter((s) => s.lit).length, ev = buildStep(f, airNow, dt);
    if (f.sticks.filter((s) => s.lit).length > lit) navigator.vibrate?.(8);
    if (ev === "won") win();
    else if (ev === "embers") { f.phase = "blow"; enter("blow", ev); }
    else if (ev === "dead") enter("spark", "died");
  }
  if (stockSticks && f.phase === "build") { const st = stock(f, dt); if (st) addItem("stick", slotFor(), 0, st); }
  for (const it of items) if (it.onFire && !f.sticks.includes(it.st)) it.gone ??= performance.now() / 1000; // burned up, or knocked off
}
function phaseTip() {
  const b = items.some((o) => o.kind === "block" && o.placed && o.gone == null), r = items.some((o) => o.kind === "rod" && o.placed && o.gone == null);
  switch (f.phase) {
    case "shave": return !b ? "Drag the block over the tinder" : f.shavings < SHAVE_MIN ? "Scrape the knife along the block" : "More shavings, easier catch. Strike when ready";
    case "spark": return !r ? "Drag the rod into the nest" : "Strike down the rod: firm, not frantic";
    case "blow": return motionSeen ? (airNow > AIR_WILD && f.glow < EMBER_FRAGILE ? "Easy! Too hard blows it out" : "Fan the phone at the fire, gently and steadily") : "Hold Blow (or Space) to blow on the ember";
    case "build": return f.smother ? "It's smothering! Thin sticks first" : f.heat > ROPE_H * 0.7 ? "Keep it up: burn the rope!" : "Feed it thin sticks first, then thicker";
    default: return "The rope burned through!";
  }
}

// ---- drawing: the beach just past noon, flat and matte, as in Hold the Line ----
const SUN = { x: 0.87, y: 0.092 };
function beach() {
  if (bg) return bg;
  const d = devicePixelRatio || 1, c = document.createElement("canvas"); c.width = W * d; c.height = H * d;
  const g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0);
  const sky = g.createLinearGradient(0, 0, 0, L.horizon); sky.addColorStop(0, "#3f97d6"); sky.addColorStop(1, "#bfe3f2");
  g.fillStyle = sky; g.fillRect(0, 0, W, L.horizon);
  const sun = { x: W * SUN.x, y: H * SUN.y }, glow = g.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, W * 0.4);
  glow.addColorStop(0, "rgba(255,252,225,.95)"); glow.addColorStop(0.12, "rgba(255,247,200,.6)"); glow.addColorStop(1, "rgba(255,247,200,0)");
  g.fillStyle = glow; g.fillRect(0, 0, W, L.horizon);
  g.fillStyle = "#fffbe6"; g.beginPath(); g.arc(sun.x, sun.y, W * 0.045, 0, 7); g.fill();
  g.fillStyle = "rgba(255,255,255,.85)";
  for (const [cx, cy, w] of [[0.18, 0.115, 0.22], [0.45, 0.125, 0.12]]) { g.beginPath(); g.ellipse(W * cx, H * cy, W * w / 2, H * 0.006, 0, 0, 7); g.fill(); }
  const sea = g.createLinearGradient(0, L.horizon, 0, L.shore); sea.addColorStop(0, "#1f6f9c"); sea.addColorStop(0.6, "#2b9bb5"); sea.addColorStop(1, "#5cc8c2");
  g.fillStyle = sea; g.fillRect(0, L.horizon, W, L.shore - L.horizon);
  g.fillStyle = "rgba(255,250,220,.35)";
  for (let i = 0; i < 40; i++) { const t = i / 40, y = L.horizon + (L.shore - L.horizon) * t * t, w = 4 + 26 * t; g.fillRect(sun.x - w * 2 + ((i * 37) % 11) * w * 0.35, y, w, 1.5); }
  const sand = g.createLinearGradient(0, L.shore, 0, H); sand.addColorStop(0, "#d9c18c"); sand.addColorStop(1, "#ead7a8");
  g.fillStyle = sand; g.fillRect(0, L.shore, W, H - L.shore);
  g.fillStyle = "rgba(150,115,60,.22)"; let seed = 7;
  for (let i = 0; i < 900; i++) { seed = (seed * 16807) % 2147483647; const a = seed / 2147483647; seed = (seed * 16807) % 2147483647; g.fillRect(a * W, L.shore + (seed / 2147483647) * (H - L.shore), 2, 2); }
  // the pit: a scorched bed in a ring of stones (the near ones are drawn over the fire, in drawStones)
  const p = L.pit, ash = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.rx);
  ash.addColorStop(0, "#5a4a3a"); ash.addColorStop(0.7, "#8a7559"); ash.addColorStop(1, "rgba(160,135,95,.0)");
  g.fillStyle = ash; g.beginPath(); g.ellipse(p.x, p.y, p.rx * 0.95, p.ry * 0.95, 0, 0, 7); g.fill();
  stones(g, true);
  // the platform: little logs side by side under the nest
  const n = L.nest;
  for (let i = 0; i < 4; i++) {
    const y = n.y + (2 + i * 4) * U, x0 = n.x - 70 * U + i * 3 * U, w = 140 * U - i * 6 * U;
    g.fillStyle = "rgba(60,40,20,.35)"; g.beginPath(); g.ellipse(n.x - 6 * U, y + 9 * U, w / 2, 4 * U, 0, 0, 7); g.fill();
    g.fillStyle = i % 2 ? "#8b6440" : "#9b7350"; g.strokeStyle = INK; g.lineWidth = 1.5; g.beginPath(); g.roundRect(x0, y, w, 9 * U, 4 * U); g.fill(); g.stroke();
    g.fillStyle = "#c9a477"; g.beginPath(); g.ellipse(x0 + w, y + 4.5 * U, 3 * U, 4.5 * U, 0, 0, 7); g.fill(); g.stroke();
  }
  // the posts' shadows: a high sun, cast a little left
  g.fillStyle = "rgba(90,70,40,.25)";
  for (const x of L.posts) { g.beginPath(); g.ellipse(x - 10 * U, L.pit.y + 6 * U, 16 * U, 4 * U, 0, 0, 7); g.fill(); }
  bg = c; return bg;
}
function stones(g, back) { // the ring, back half or front half
  const p = L.pit;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * 2 * Math.PI + 0.1, y = p.y + Math.sin(a) * p.ry;
    if ((Math.sin(a) > 0.15) === back) continue;
    const x = p.x + Math.cos(a) * p.rx, r = (11 + ((i * 7) % 5)) * U * (0.85 + 0.25 * Math.sin(a));
    g.fillStyle = "rgba(60,45,25,.3)"; g.beginPath(); g.ellipse(x - 3 * U, y + r * 0.45, r, r * 0.4, 0, 0, 7); g.fill();
    g.fillStyle = ["#8d8a80", "#a19d92", "#7a776e"][i % 3]; g.strokeStyle = INK; g.lineWidth = 1.5;
    g.beginPath(); g.ellipse(x, y, r, r * 0.62, (i % 3 - 1) * 0.2, 0, 7); g.fill(); g.stroke();
    g.fillStyle = "rgba(255,255,255,.18)"; g.beginPath(); g.ellipse(x + r * 0.2, y - r * 0.25, r * 0.45, r * 0.18, 0, 0, 7); g.fill();
  }
}
function waves(t) { // swells rolling in and the foam line lapping up the sand and back
  ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = 2;
  for (let k = 0; k < 2; k++) {
    const u = ((t / 7 + k / 2) % 1), y = L.horizon + (L.shore - L.horizon) * (0.2 + 0.8 * u * u);
    ctx.globalAlpha = Math.sin(u * Math.PI); ctx.beginPath();
    for (let x = 0; x <= W + 24; x += 24) ctx.lineTo(x, y + Math.sin(x / 45 + k * 2) * 1.2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const wash = L.shore + H * 0.008 + Math.sin(t * 0.8) * H * 0.008, edge = (x) => wash + Math.sin(x / 38 + t * 0.9) * 2.5;
  ctx.fillStyle = "rgba(92,200,194,.55)"; ctx.beginPath(); ctx.moveTo(0, L.shore - 2);
  for (let x = 0; x <= W + 16; x += 16) ctx.lineTo(x, edge(x));
  ctx.lineTo(W + 16, L.shore - 2); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineWidth = 2.5; ctx.beginPath();
  for (let x = 0; x <= W + 16; x += 16) ctx.lineTo(x, edge(x));
  ctx.stroke();
}
function drawPostsAndRope(t) {
  const y = L.ropeY, [a, b] = L.posts, base = L.pit.y + 4 * U, w = 14 * U;
  for (const x of [a, b]) {
    ctx.fillStyle = "#8a6238"; ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(x - w / 2, y - 22 * U, w, base - y + 22 * U, 3 * U); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,.15)"; ctx.fillRect(x + w / 2 - 5 * U, y - 20 * U, 2.5 * U, base - y + 18 * U);
    ctx.fillStyle = ROPE; ctx.beginPath(); ctx.roundRect(x - w / 2 - 2 * U, y - 6 * U, w + 4 * U, 9 * U, 2 * U); ctx.fill(); ctx.stroke(); // the lashing
  }
  const sag = 8 * U, mid = (a + b) / 2, char = clamp(f.rope, 0, 1), cut = f.phase === "won";
  if (!cut) {
    ctx.strokeStyle = INK; ctx.lineWidth = 6 * U; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(a, y); ctx.quadraticCurveTo(mid, y + 2 * sag, b, y); ctx.stroke();
    ctx.strokeStyle = ROPE; ctx.lineWidth = 4 * U; ctx.stroke();
    if (char > 0) { // charring from the middle out
      const g = ctx.createRadialGradient(mid, y + sag, 0, mid, y + sag, 10 * U + 40 * U * char);
      g.addColorStop(0, `rgba(30,20,10,${0.4 + 0.6 * char})`); g.addColorStop(1, "rgba(30,20,10,0)");
      ctx.strokeStyle = g; ctx.lineWidth = 5 * U; ctx.stroke();
    }
  } else { // burned through: each half swings down from its post
    const u = clamp((performance.now() / 1000 - burst) / 1.2, 0, 1), len = (b - a) / 2;
    for (const [x, s] of [[a, 1], [b, -1]]) {
      const ang = (1 - ease(u) * 0.95) * 0 + ease(u) * 1.35 + Math.sin(u * 9) * 0.12 * (1 - u), ex = x + s * Math.cos(ang) * len, ey = y + Math.sin(ang) * len;
      ctx.strokeStyle = INK; ctx.lineWidth = 6 * U; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.strokeStyle = ROPE; ctx.lineWidth = 4 * U; ctx.stroke();
      ctx.fillStyle = "#ff9a3a"; ctx.beginPath(); ctx.arc(ex, ey, 3 * U * (1 - u * 0.7), 0, 7); ctx.fill();
    }
  }
}
function drawNest(t) {
  const n = L.nest;
  ctx.fillStyle = "#7a5530"; ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(n.x, n.y, n.rx, n.ry, 0, 0, 7); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = "rgba(205,160,100,.75)"; ctx.lineWidth = 1.2; // husk fibres
  for (let i = 0; i < 26; i++) { const a = i * 2.4, r = (0.3 + ((i * 37) % 10) / 14) * n.rx; ctx.beginPath(); ctx.moveTo(n.x + Math.cos(a) * r * 0.4, n.y + Math.sin(a) * r * 0.25); ctx.quadraticCurveTo(n.x + Math.cos(a + 0.6) * r, n.y + Math.sin(a + 0.6) * r * 0.3 - 4 * U, n.x + Math.cos(a + 1) * r, n.y + Math.sin(a + 1) * r * 0.28); ctx.stroke(); }
  ctx.fillStyle = "#4a3018"; ctx.beginPath(); ctx.ellipse(n.x, n.y - 1 * U, n.rx * 0.45, n.ry * 0.45, 0, 0, 7); ctx.fill(); // its hollow
  const k = Math.round(f.shavings * 90); // the shavings: a silver drift in the hollow, growing
  for (let i = 0; i < k; i++) {
    const a = i * 2.39996, r = Math.sqrt((i + 0.5) / 90) * n.rx * 0.75;
    ctx.fillStyle = i % 3 ? "#e8e6df" : "#bdbab0"; ctx.fillRect(n.x + Math.cos(a) * r - 1.5 * U, n.y + Math.sin(a) * r * 0.32 - 1 * U - (1 - r / n.rx) * 3 * U * f.shavings, 3 * U, 1.6 * U);
  }
}
function drawStick(st, x, y, ang, sc, lit) {
  const l = st.l * 150 * U * sc, th = THICK[st.d] * U * sc, burnt = st.life ? 1 - st.fuel / st.life : 0, warm = st.warm ?? 0;
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  ctx.fillStyle = "rgba(60,40,20,.3)"; ctx.fillRect(-l / 2 - 2 * U, th / 2, l, 3 * U);
  const base = lit ? `rgb(${60 - 40 * burnt},${40 - 28 * burnt},${25 - 18 * burnt})` : warm > 0.1 ? "#6a4426" : ["", "#a07a4e", "#8f6a40", "#7d5a36", "#6e4c2c"][st.d];
  ctx.fillStyle = base; ctx.strokeStyle = INK; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.roundRect(-l / 2, -th / 2, l, th, th / 2); ctx.fill(); ctx.stroke();
  if (!lit) { ctx.strokeStyle = "rgba(40,25,10,.35)"; ctx.lineWidth = 1; for (let i = 1; i < 5; i++) { const xx = -l / 2 + (l * i) / 5 + ((st.d * i * 7) % 5); ctx.beginPath(); ctx.moveTo(xx, -th / 2 + 1); ctx.lineTo(xx + 6 * U, th / 2 - 1); ctx.stroke(); } }
  ctx.fillStyle = lit ? "#ff8a2a" : "#d8b88a"; ctx.beginPath(); ctx.ellipse(l / 2, 0, Math.max(1.5, th * 0.25), th / 2, 0, 0, 7); ctx.fill(); ctx.stroke();
  if (lit) { ctx.strokeStyle = `rgba(255,140,40,${0.5 + 0.3 * Math.sin(performance.now() / 120 + st.l * 9)})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(-l / 2, -th / 2, l, th, th / 2); ctx.stroke(); }
  ctx.restore();
}
function flame(cx, y0, h, w, t) { // three layered tongues, flickering
  if (h < 2) return;
  for (const [col, k, ph] of [["rgba(205,60,30,.88)", 1, 0], ["rgba(245,140,35,.92)", 0.74, 1.7], ["rgba(255,225,110,.95)", 0.45, 3.1]]) {
    const hh = h * k * (1 + 0.08 * Math.sin(t * 11 + ph)), ww = w * k, N = 12;
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(cx - ww / 2, y0);
    for (let i = 1; i <= N; i++) { const u = i / N, half = (ww / 2) * (1 - u) ** 0.7 * (1 + 0.18 * Math.sin(t * 13 + u * 9 + ph)); ctx.lineTo(cx - half + Math.sin(t * 6 + u * 5 + ph) * ww * 0.12 * u, y0 - hh * u); }
    for (let i = N - 1; i >= 0; i--) { const u = i / N, half = (ww / 2) * (1 - u) ** 0.7 * (1 + 0.18 * Math.sin(t * 12 + u * 8 + ph + 2)); ctx.lineTo(cx + half + Math.sin(t * 6 + u * 5 + ph) * ww * 0.12 * u, y0 - hh * u); }
    ctx.closePath(); ctx.fill();
  }
}
function drawFire(t) {
  const n = L.nest, reach = n.y - L.ropeY;
  const glowR = f.phase === "build" || f.phase === "won" ? 40 * U + 120 * U * Math.min(1, f.heat / ROPE_H) : f.phase === "blow" ? 18 * U + 30 * U * f.glow : 0;
  if (glowR) { // the light on the sand and stones
    const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, glowR * 1.6);
    g.addColorStop(0, `rgba(255,150,50,${f.phase === "blow" ? 0.25 + 0.35 * f.glow : 0.45})`); g.addColorStop(1, "rgba(255,150,50,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(n.x, n.y, glowR * 1.6, glowR * 0.6, 0, 0, 7); ctx.fill();
  }
  for (const it of items) if (it.onFire && it.gone == null) drawStick(it.st, n.x + it.onFire.dx, n.y - (4 + 3 * it.onFire.lift) * U, it.onFire.ang, 0.75, it.st.lit);
  if (f.phase === "blow") { // the ember: a glow in the hollow, brighter with air
    const r = (5 + 14 * f.glow) * U, pulse = 0.75 + 0.25 * Math.sin(t * 7) + 0.4 * air01(airNow);
    const g = ctx.createRadialGradient(n.x, n.y - 2 * U, 0, n.x, n.y - 2 * U, r * 2);
    g.addColorStop(0, `rgba(255,230,140,${Math.min(1, 0.7 * pulse)})`); g.addColorStop(0.4, "rgba(255,120,30,.7)"); g.addColorStop(1, "rgba(200,50,20,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(n.x, n.y - 2 * U, r * 2, r, 0, 0, 7); ctx.fill();
    if (f.glow > 0.6) flame(n.x, n.y - 2 * U, (f.glow - 0.6) * 60 * U, 18 * U, t);
    if (Math.random() < 0.15) particles.push({ k: "smoke", x: n.x + (Math.random() - 0.5) * 20 * U, y: n.y - 6 * U, vx: (Math.random() - 0.5) * 8, vy: -25 - 15 * Math.random(), t: 0 });
  }
  if (f.phase === "build" || f.phase === "won") {
    const h = Math.min(1.25, f.heat / ROPE_H) * reach + (f.phase === "won" ? 30 * U * Math.max(0, 1 - (t - burst) / 1.5) : 0);
    flame(n.x, n.y - 2 * U, h, (36 + 70 * Math.min(1, f.heat / 8)) * U, t);
    if (Math.random() < Math.min(0.6, f.heat / 20)) particles.push({ k: "ember", x: n.x + (Math.random() - 0.5) * 30 * U, y: n.y - h * 0.6, vx: (Math.random() - 0.5) * 30, vy: -60 - 60 * Math.random(), t: 0 });
    if (f.smother && Math.random() < 0.4) particles.push({ k: "smoke", x: n.x + (Math.random() - 0.5) * 30 * U, y: n.y - 10 * U, vx: (Math.random() - 0.5) * 12, vy: -30 - 20 * Math.random(), t: 0, thick: true });
  }
}
function drawParticles(dt) {
  const n = L.nest, keep = [];
  for (const p of particles) {
    p.t += dt;
    if (p.k === "spark") {
      p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.t >= p.T) { if (p.land && f.phase === "spark" && phase === "play" && spark(f, p.q, Math.random())) enter("blow"); continue; }
      ctx.strokeStyle = p.land ? "#fff6c0" : "#ffcf6a"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.02, p.y - p.vy * 0.02); ctx.stroke();
    } else if (p.k === "flake") {
      p.vy += 300 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.y > n.y - 3 * U) continue;
      ctx.fillStyle = "#e8e6df"; ctx.fillRect(p.x, p.y, 2.5 * U, 1.5 * U);
    } else { // smoke and embers drift up
      p.x += p.vx * dt; p.y += p.vy * dt;
      const life = p.k === "ember" ? 1.2 : 2.2;
      if (p.t > life) continue;
      const a = 1 - p.t / life;
      if (p.k === "ember") { ctx.fillStyle = `rgba(255,170,60,${a})`; ctx.fillRect(p.x, p.y, 2.5 * U, 2.5 * U); }
      else { ctx.fillStyle = `rgba(${p.thick ? "90,85,80" : "235,232,225"},${0.35 * a})`; ctx.beginPath(); ctx.arc(p.x, p.y, (4 + 14 * p.t) * U, 0, 7); ctx.fill(); }
    }
    keep.push(p);
  }
  particles = keep.length > 600 ? keep.slice(-600) : keep;
}
function drawStones() { stones(ctx, false); }
function drawTray() {
  const t = L.tray, x0 = 8 * U, w = W - 16 * U;
  ctx.fillStyle = "rgba(60,40,20,.3)"; ctx.beginPath(); ctx.roundRect(x0 - 4 * U, t.top + 6 * U, w, t.h, 12 * U); ctx.fill();
  ctx.fillStyle = "#b98d55"; ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(x0, t.top, w, t.h, 12 * U); ctx.fill(); ctx.stroke();
  ctx.save(); ctx.clip(); ctx.strokeStyle = "rgba(90,60,25,.35)"; ctx.lineWidth = 3 * U; // a woven palm mat
  for (let x = -t.h; x < W; x += 14 * U) { ctx.beginPath(); ctx.moveTo(x, t.top); ctx.lineTo(x + t.h, t.bot); ctx.stroke(); }
  ctx.strokeStyle = "rgba(255,240,200,.15)"; for (let x = 0; x < W + t.h; x += 14 * U) { ctx.beginPath(); ctx.moveTo(x, t.top); ctx.lineTo(x - t.h, t.bot); ctx.stroke(); }
  ctx.restore();
  ctx.strokeStyle = "rgba(43,36,24,.45)"; ctx.lineWidth = 2; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.moveTo(W / 2, t.top + 10 * U); ctx.lineTo(W / 2, t.bot - 10 * U); ctx.stroke(); ctx.setLineDash([]);
  ctx.font = `700 ${11 * U}px Futura, sans-serif`; ctx.fillStyle = "rgba(43,36,24,.7)"; ctx.textAlign = "left"; ctx.fillText("TOOLS", x0 + 10 * U, t.top + 16 * U);
  ctx.textAlign = "right"; ctx.fillText("WOOD", W - x0 - 10 * U, t.top + 16 * U);
  if (f.phase === "blow" || (f.phase === "build" && motionSeen)) drawFanIcon(W * 0.25, t.top + t.h * 0.5, performance.now() / 1000);
}
function drawFanIcon(x, y, t) { // a phone rocking toward the fire and back, with air lines
  const a = Math.sin(t * 6) * 0.35, k = air01(airNow);
  ctx.save(); ctx.translate(x, y); ctx.globalAlpha = f.phase === "blow" ? 1 : 0.5;
  ctx.strokeStyle = INK; ctx.lineWidth = 2;
  for (let i = 0; i < 3; i++) { ctx.globalAlpha = (f.phase === "blow" ? 1 : 0.5) * (0.3 + 0.7 * k); ctx.beginPath(); ctx.arc(0, -40 * U, (14 + i * 9) * U, -2.2, -0.9); ctx.stroke(); }
  ctx.globalAlpha = f.phase === "blow" ? 1 : 0.5; ctx.scale(1, Math.cos(a)); // foreshortened as it tips
  ctx.fillStyle = "#ece6d6"; ctx.beginPath(); ctx.roundRect(-18 * U, -30 * U, 36 * U, 62 * U, 6 * U); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#2f6b3a"; ctx.fillRect(-13 * U, -24 * U, 26 * U, 46 * U);
  ctx.restore();
  if (motionSeen) { ctx.font = `700 ${12 * U}px Futura, sans-serif`; ctx.fillStyle = INK; ctx.textAlign = "center"; ctx.fillText(f.phase === "blow" ? "FAN IT" : "FAN TO BOOST", x, y + 48 * U); }
}
function drawItem(it, now) {
  const age = now - it.born, out = it.gone != null ? 1 - clamp((now - it.gone) / 0.25, 0, 1) : 1, sc = ease(age / 0.35) * out;
  if (age < 0 || sc <= 0.01 || it.onFire) return;
  ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(it.ang); ctx.scale(sc, sc);
  if (it.held) { ctx.shadowColor = "rgba(0,0,0,.3)"; ctx.shadowBlur = 8; ctx.shadowOffsetY = 6; }
  const [w, h] = size(it); ctx.strokeStyle = INK; ctx.lineWidth = 1.6;
  if (it.kind === "block") {
    const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2); g.addColorStop(0, "#e2e4e6"); g.addColorStop(1, "#9ea3a8");
    ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, 4 * U); ctx.fill(); ctx.stroke(); ctx.shadowColor = "transparent";
    ctx.fillStyle = "#6f757b"; ctx.font = `700 ${11 * U}px Futura, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("Mg", 0, 1);
    ctx.strokeStyle = "rgba(255,255,255,.6)"; ctx.beginPath(); ctx.moveTo(-w / 2 + 4, -h / 2 + 3); ctx.lineTo(w / 2 - 4, -h / 2 + 3); ctx.stroke();
  } else if (it.kind === "scraper") { // a knife: handle left, blade right
    ctx.fillStyle = "#7b5131"; ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w * 0.42, h, 5 * U); ctx.fill(); ctx.stroke(); ctx.shadowColor = "transparent";
    ctx.fillStyle = "#c9ced3"; ctx.beginPath(); ctx.moveTo(-w / 2 + w * 0.42, -h / 2 + 2); ctx.lineTo(w / 2, -h / 2 + 2); ctx.lineTo(w / 2 - 8 * U, h / 2 - 2); ctx.lineTo(-w / 2 + w * 0.42, h / 2 - 2); ctx.closePath(); ctx.fill(); ctx.stroke();
  } else if (it.kind === "rod") { // the handle at the top end (−x), the rod running to the tip (+x)
    ctx.fillStyle = "#3d3f42"; ctx.beginPath(); ctx.roundRect(-w / 2 + 34 * U, -h * 0.35, w - 34 * U, h * 0.7, 3 * U); ctx.fill(); ctx.stroke(); ctx.shadowColor = "transparent";
    ctx.fillStyle = "rgba(255,255,255,.25)"; ctx.fillRect(-w / 2 + 36 * U, -h * 0.3, w - 40 * U, 1.5);
    ctx.fillStyle = "#a8743f"; ctx.beginPath(); ctx.roundRect(-w / 2, -h, 40 * U, 2 * h, 5 * U); ctx.fill(); ctx.stroke();
  } else if (it.kind === "striker") {
    ctx.fillStyle = "#b9bfc6"; ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, 3 * U); ctx.fill(); ctx.stroke(); ctx.shadowColor = "transparent";
    ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(-w / 2 + 9 * U, 0, 3 * U, 0, 7); ctx.fill();
    ctx.strokeStyle = "#7b8087"; ctx.beginPath(); ctx.moveTo(-w / 2 + 18 * U, h / 2 - 2); ctx.lineTo(w / 2 - 2, h / 2 - 2); ctx.stroke();
  } else drawStick(it.st, 0, 0, 0, 1, false);
  ctx.restore();
}
function nextTool() { // the tool to use now pulses
  const k = f.phase === "shave" ? (items.some((o) => o.kind === "block" && o.placed && o.gone == null) ? "scraper" : "block")
    : f.phase === "spark" ? (items.some((o) => o.kind === "rod" && o.placed && o.gone == null) ? "striker" : "rod") : null;
  return items.find((o) => o.kind === k && o.gone == null && !o.held);
}
function drawTarget(now) { // where the held block or rod goes: a dashed outline
  const it = held?.it;
  if (!it || (it.kind !== "block" && it.kind !== "rod")) return;
  ctx.save(); ctx.setLineDash([6, 5]); ctx.strokeStyle = "rgba(255,251,230,.9)"; ctx.lineWidth = 2;
  if (it.kind === "block") { ctx.beginPath(); ctx.roundRect(L.block.x - L.block.w / 2, L.block.y - L.block.h / 2, L.block.w, L.block.h, 4 * U); ctx.stroke(); }
  else { ctx.lineWidth = 8 * U; ctx.globalAlpha = 0.6; ctx.beginPath(); ctx.moveTo(L.rod.top.x, L.rod.top.y); ctx.lineTo(L.rod.tip.x, L.rod.tip.y); ctx.stroke(); }
  ctx.restore();
}
function drawMeter() { // one bar between the scene and the tray: what this step is building up
  const y = L.meterY, x = W * 0.3, w = W * 0.62, h = 12 * U;
  let label = "", fill = 0, mark = null;
  if (f.phase === "shave") { label = "SHAVINGS"; fill = f.shavings; mark = SHAVE_MIN; }
  else if (f.phase === "blow") { label = "EMBER"; fill = f.glow; }
  else if (f.phase === "build" || f.phase === "won") { label = "FIRE"; fill = Math.min(1, f.heat / ROPE_H); }
  ctx.font = `700 ${12 * U}px Futura, sans-serif`; ctx.textAlign = "right"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  const text = f.phase === "spark" ? "SPEED" : label;
  ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeText(text, x - 8 * U, y); ctx.fillStyle = "#fffbe6"; ctx.fillText(text, x - 8 * U, y);
  ctx.fillStyle = "rgba(43,36,24,.55)"; ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(x, y - h / 2, w, h, h / 2); ctx.fill(); ctx.stroke();
  if (f.phase === "spark") { // speed zones on a log scale, and the last stroke's needle
    const pos = (v) => clamp(Math.log(v / 1) / Math.log(15), 0, 1) * w;
    ctx.fillStyle = "#9b9284"; ctx.fillRect(x + 2, y - h / 2 + 2, pos(V_SLOW) - 2, h - 4);
    ctx.fillStyle = "#4f9a4a"; ctx.fillRect(x + pos(V_SLOW), y - h / 2 + 2, pos(V_FAST) - pos(V_SLOW), h - 4);
    ctx.fillStyle = "#c8372d"; ctx.fillRect(x + pos(V_FAST), y - h / 2 + 2, w - pos(V_FAST) - 2, h - 4);
    ctx.font = `600 ${9 * U}px Futura, sans-serif`; ctx.textAlign = "center"; ctx.fillStyle = "#fffbe6";
    ctx.fillText("SLOW", x + pos(V_SLOW) / 2, y + 1); ctx.fillText("GOOD", x + (pos(V_SLOW) + pos(V_FAST)) / 2, y + 1); ctx.fillText("FAST", x + (pos(V_FAST) + w) / 2, y + 1);
    const v = stroke ? held.v : lastSpeed;
    if (v != null) { const px = x + pos(Math.max(1, v)); ctx.fillStyle = "#fffbe6"; ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(px, y - h / 2 - 1); ctx.lineTo(px - 6 * U, y - h / 2 - 9 * U); ctx.lineTo(px + 6 * U, y - h / 2 - 9 * U); ctx.closePath(); ctx.fill(); ctx.stroke(); }
    return;
  }
  const col = f.phase === "shave" ? "#e8e6df" : f.phase === "blow" ? "#ff9a3a" : f.smother ? "#8a8278" : "#f4a43a";
  if (fill > 0.01) { ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(x + 2, y - h / 2 + 2, Math.max(h - 4, (w - 4) * fill), h - 4, (h - 4) / 2); ctx.fill(); }
  if (mark != null) { ctx.fillStyle = INK; ctx.fillRect(x + w * mark - 1, y - h / 2 - 3, 2, h + 6); }
  if (f.phase === "build" || f.phase === "won") { ctx.font = `600 ${10 * U}px Futura, sans-serif`; ctx.textAlign = "right"; ctx.fillStyle = "#fffbe6"; ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeText("ROPE", x + w - 6 * U, y - h - 2 * U); ctx.fillText("ROPE", x + w - 6 * U, y - h - 2 * U); }
}
function drawMsg(now) {
  if (!msg) return;
  const u = now - msg.at, a = clamp(Math.min(u / 0.1, (1.3 - u) / 0.3), 0, 1);
  if (a <= 0) return;
  ctx.globalAlpha = a; ctx.font = `700 ${22 * U * (0.8 + 0.2 * Math.min(1, u / 0.1))}px Futura, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.strokeText(msg.text, msg.x, msg.y - u * 12); ctx.fillStyle = msg.color; ctx.fillText(msg.text, msg.x, msg.y - u * 12);
  ctx.globalAlpha = 1;
}
let frameDt = 0;
function draw() {
  const now = performance.now() / 1000;
  ctx.drawImage(beach(), 0, 0, W, H);
  waves(now);
  drawNest(now); drawFire(now); drawStones(); drawPostsAndRope(now);
  for (const it of items) if (it.placed && !it.held) drawItem(it, now);
  drawParticles(frameDt);
  drawTray(); drawMeter();
  const nt = phase === "play" && !held && nextTool();
  if (nt && now > nt.born + 0.35) { const p = 0.5 + 0.5 * Math.sin(now * 5), [w, h] = size(nt); ctx.save(); ctx.translate(nt.x, nt.y); ctx.rotate(nt.ang); ctx.strokeStyle = `rgba(232,185,35,${0.5 + 0.5 * p})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(-w / 2 - 8 - 3 * p, -h / 2 - 8 - 3 * p, w + 16 + 6 * p, h + 16 + 6 * p, 8); ctx.stroke(); ctx.restore(); }
  drawTarget(now);
  for (const it of items) if (!it.placed && !it.held) drawItem(it, now);
  if (held) drawItem(held.it, now);
  drawMsg(now);
  items = items.filter((it) => it.gone == null || now - it.gone < 0.3);
}

let last = performance.now(), acc = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; acc += dt; frameDt = dt;
  while (acc >= STEP) { step(STEP); acc -= STEP; }
  if (phase === "play") {
    hud();
    const t = phaseTip(); if (t !== tip) $("tip").textContent = tip = t;
    show("blow", !motionSeen && (f.phase === "blow" || f.phase === "build"));
  }
  draw();
  requestAnimationFrame(frame);
}

// ---- start: iOS asks for motion access on a tap (as in Hold the Line); without it, the Blow button stands in ----
async function wake() { try { await navigator.wakeLock?.request("screen"); } catch {} }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && phase !== "intro") wake(); });
$("go").onclick = async () => {
  try { await window.DeviceMotionEvent?.requestPermission?.(); } catch {} // denied: the Blow button shows instead
  screen.orientation?.lock?.("portrait").catch(() => {});
  wake(); show("intro", false); show("tip", true); restart();
};
for (const id of ["again", "restart"]) $(id).onclick = () => restart();
$("next").onclick = () => toSpark();
if (DEBUG) window.__fm = { // tests and screenshots: the state, and shortcuts into any step
  state: () => ({ phase, fire: f.phase, t: f.t, shavings: f.shavings, glow: f.glow, heat: f.heat, rope: f.rope, outs: f.outs, sticks: f.sticks.length, tray: f.tray.length, smother: f.smother, tip, held: !!held, items: items.filter((it) => it.gone == null).map((it) => ({ kind: it.kind, x: it.x, y: it.y, placed: it.placed, onFire: !!it.onFire })) }),
  layout: () => L, air: (v) => { fakeAir = v; }, set: (o) => Object.assign(f, o), enter: (p) => { f.phase = p; if (p === "blow" && !f.glow) f.glow = EMBER0; if (p === "build" && !f.heat) f.heat = HEAT0; enter(p); },
  feed: (d) => { const st = f.tray.find((s) => s.d === d) ?? f.tray[0]; const it = items.find((o) => o.st === st); if (!st || !it) return false; addStick(f, st); it.onFire = { ang: (f.sticks.length % 2 ? 1 : -1) * 0.45, dx: (f.sticks.length % 3 - 1) * 12 * U, lift: Math.min(5, f.sticks.length - 1) }; return true; },
};
resize(); hud(); requestAnimationFrame(frame);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
}
