{ // own block: page scripts share one global scope
// Fire Making at Tribal Council, first person, phone upright in portrait. You sit at a fire-making station with a
// small wooden table in front of you, looking past a coconut-husk nest and overhead rope toward the Tribal Council
// fire pit, torches, and tiki shelter. Strictly phased — finish each step to unlock the next items on the table:
// 1. Shavings: place the magnesium block on the nest rim, then scrape the machete along it to pile shavings.
// 2. Spark: the block flips to its dark flint spine angled into the nest; drag the machete firmly down the flint in
//    the right speed band to shower sparks onto the shavings.
// 3. Blow: fan the phone front-and-back along the screen normal to nurse the ember into a flame without blowing it out.
// 4. Build: stack sticks upward into a teepee — thin twigs first, then thicker wood — to raise the flame to the rope.
// If the ember or flame dies, you start all over at 1/4 Shavings.

// Shavings: a full pile is 1.
const SHAVE_PER_LEN = 0.015;   // pile per block length of scraping
const SHAVE_VMAX = 5;          // block lengths/s counted at most: frantic scraping chips no faster
const SHAVE_MIN = 0.2;         // the pile you need before you can flip to flint
// Striking: the machete's speed down the flint edge, in flint lengths/s.
const V_SLOW = 2.5, V_FAST = 7; // the band that throws sparks
const SPARKS = 16;             // baseline sparks per flint length (scales up toward the middle of the band)
const LAND = 0.85;             // the share of them landing in the nest in the band (less above it, by (V_FAST/v)³)
const BAND_EDGE = 0.68;        // sweet-spot reward: quality is 1 in the band's middle, 1 − BAND_EDGE at its edges and above
const SPARK_CATCH = 0.048, SHAVE_EXP = 1.5; // a landed spark catches with SPARK_CATCH · shavings^SHAVE_EXP · quality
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
const HESSIAN_MAX = 3, HESSIAN_GLOW = 0.08, HESSIAN_GROW = 0.35, HESSIAN_TINDER = 0.35; // extra hessian bundles during Blow
// Building. Heat is the fire's size: the flame reaches the rope at ROPE_H. Each thickness d (1 twig, 2 finger,
// 3 branch, 4 big log) has an ignition threshold NEED[d], a flame-height ceiling CAP_H[d], power POW[d], warm-up
// time WARM_S[d], and burn duration LIFE[d]. Small wood alone caps well below ROPE_H, so you must genuinely ladder
// 1 → 2 → 3 → 4. Cold wood placed above the fire's current heat chokes and chills it: a giant log on a tiny fire
// smothers it out, while a slightly-too-big stick diminishes it so you can fan it back up and re-ladder.
// Small fires (< SMALL_END) respond to gentle fanning and can still be blown out by wild fanning (< BLOWOUT_H);
// the effect drops off quadratically so a growing fire needs no fanning and stage 3–4 logs are virtually unaffected.
const HEAT0 = 1.4, COOL = 0.42, ROPE_H = 20, ROPE_BURN = 4.5, HEAT_OUT = 0.25; // rope burns after ROPE_BURN s at ROPE_H; under HEAT_OUT it's out
const TINDER_P = 1.15, TINDER_CAP = 2.8, TINDER_LIFE = 24, TINDER_RELIGHT = 0.5; // the lit nest's heat, ceiling, and lifetime
const NEED = [0, 1.0, 3.8, 8.2, 13.5];       // heat required to warm & ignite stick thickness 1..4
const CAP_H = [0, 5.6, 10.8, 16.4, 26.0];    // max fire heat wood of thickness 1..4 can sustain on its own
const POW = [0, 1.72, 3.1, 4.8, 6.8];        // burning heat rate per unit length
const WARM_S = [0, 1.4, 2.5, 3.6, 4.8];      // baseline seconds to ignite once fire is comfortably above NEED[d]
const LIFE = [0, 13, 24, 36, 52];            // burn duration (s) per unit length
const FADE = 0.3;
const SMALL_FULL = 2.2, SMALL_END = 8.2;     // full fanning effect <= SMALL_FULL, quadratically fades to 0 by stage 3 (NEED[3])
const AIR_BOOST_SMALL = 1.15, AIR_STIR = 0.85; // gentle fanning oxygen boost & flare on tiny/diminished fires
const BLOWOUT_H = 3.8, BUILD_OVER_KILL = 7.5; // wild fanning (> AIR_WILD) blows out tiny fires below stage 2 (NEED[2])
const TRAY_STICKS = 5, STOCK_EVERY = 1.1, STOCK_FIRST = 0.22; // the wood table: sticks, refill gap (s), and first fill gap
const BAG = [1, 1, 2, 2, 3, 3, 4, 4]; // sticks come in balanced shuffled bags across all 4 thicknesses

// <model> (pure: no page state; a self-check can evaluate this part alone)
function mulberry32(a) {
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const air01 = (air) => Math.max(0, Math.min(1, (air - AIR_MIN) / (AIR_GOOD - AIR_MIN)));
const need = (d) => NEED[d];
const lifeOf = (d, l) => LIFE[d] * l;
const smallness = (h) => { const u = Math.max(0, Math.min(1, 1 - (h - SMALL_FULL) / (SMALL_END - SMALL_FULL))); return u * u; };
const capFactor = (h, cap) => Math.max(0, Math.min(1, (cap - h) / (cap * 0.38)));
// phase: shave, spark, blow, build, won.
function newFire(seed) {
  return { phase: "shave", t: 0, shavings: 0, glow: 0, hessian: 0, heat: 0, tinder: 1, rope: 0, sticks: [], tray: [],
    stockT: 0, filled: false, bag: [], outs: 0, smother: false, overFan: false, rnd: mulberry32(seed >>> 0) };
}
function resetToShave(f) {
  f.phase = "shave"; f.shavings = 0; f.glow = 0; f.hessian = 0; f.heat = 0; f.tinder = 1; f.rope = 0;
  f.sticks = []; f.tray = []; f.bag = []; f.filled = false; f.stockT = 0; f.smother = false; f.overFan = false; f.outs++;
}
function shave(f, lens, dt) { // lens: block lengths scraped over dt s
  const add = SHAVE_PER_LEN * Math.min(lens, SHAVE_VMAX * dt);
  f.shavings = Math.min(1, f.shavings + add);
  return add;
}
// A stroke at v flint lengths/s: its verdict, sparks per length, share landing in the nest, quality, and center accuracy (0..1).
function strike(v) {
  if (!(v >= V_SLOW)) return { verdict: "slow", perLen: 0, land: 0, q: 0, center: 0 };
  if (v <= V_FAST) {
    const m = Math.log(v / V_SLOW) / Math.log(V_FAST / V_SLOW); // 0..1 across the band
    const center = 1 - Math.abs(2 * m - 1); // 1 at the sweet-spot middle, 0 at the band edges
    return { verdict: "good", perLen: SPARKS * (0.65 + 0.55 * center), land: LAND, q: (1 - BAND_EDGE) + BAND_EDGE * center * center, center };
  }
  const k = V_FAST / v;
  return { verdict: "fast", perLen: SPARKS * 0.65 * k * k, land: LAND * k * k * k, q: 1 - BAND_EDGE, center: 0 };
}
const catchChance = (S, q) => Math.min(1, SPARK_CATCH * S ** SHAVE_EXP * q);
function spark(f, q, roll) { // a spark of quality q lands on the tinder; roll: a uniform random number
  if (f.phase !== "spark" || roll >= catchChance(f.shavings, q)) return false;
  f.phase = "blow"; f.glow = EMBER0; f.hessian = 0;
  return true;
}
function addHessian(f) { // extra fibrous hessian dropped on the ember during Blow to help it catch & grow
  if (f.phase !== "blow" || f.hessian >= HESSIAN_MAX) return false;
  f.hessian++;
  f.glow = Math.min(0.95, f.glow + HESSIAN_GLOW);
  return true;
}
function blowStep(f, air, dt) { // → "flame", "blown" (over-fanned out), "died" (no air) or null
  const over = Math.max(0, air - AIR_WILD) / AIR_WILD, a = air01(air);
  const boost = 1 + HESSIAN_GROW * f.hessian;
  let d = a > 0 ? EMBER_GROW * boost * a : -EMBER_DECAY / (1 + 0.25 * f.hessian);
  if (over > 0 && f.glow < EMBER_FRAGILE) d -= OVER_KILL * over;
  f.glow += d * dt;
  if (f.glow >= 1) {
    f.phase = "build"; f.glow = 1;
    f.heat = HEAT0 + 0.28 * f.hessian;
    f.tinder = Math.max(f.tinder, TINDER_RELIGHT + HESSIAN_TINDER * f.hessian);
    return "flame";
  }
  if (f.glow <= 0) { resetToShave(f); return over > 0 ? "blown" : "died"; }
  return null;
}
function stock(f, dt) { // the wood table refills: a new stick, or null
  if (f.tray.length >= TRAY_STICKS) { f.filled = true; return null; }
  if ((f.stockT += dt) < (f.filled ? STOCK_EVERY : STOCK_FIRST)) return null;
  f.stockT = 0;
  let d;
  if (!f.filled) {
    // First deal spans the whole 1..4 ladder so order is a real choice from the very first stick.
    d = [1, 1, 2, 3, 4][f.tray.length];
  } else {
    // Keep all 4 sizes stocked so a diminished fire is never locked out of twigs and a roaring fire isn't starved of logs.
    const missing = [1, 2, 3, 4].filter((k) => !f.tray.some((s) => s.d === k));
    if (missing.length) {
      d = f.heat >= NEED[3] ? missing[missing.length - 1] : missing[0];
    } else {
      if (!f.bag.length) {
        f.bag = BAG.slice();
        for (let i = f.bag.length - 1; i > 0; i--) { const j = Math.floor(f.rnd() * (i + 1)); [f.bag[i], f.bag[j]] = [f.bag[j], f.bag[i]]; }
      }
      d = f.bag.pop();
    }
  }
  const st = { d, l: 0.6 + 0.4 * f.rnd() };
  f.tray.push(st);
  return st;
}
function addStick(f, st) { // from the table onto the fire
  const i = f.tray.indexOf(st);
  if (i >= 0) f.tray.splice(i, 1);
  Object.assign(st, { warm: 0, lit: false, chill: 1, fuel: lifeOf(st.d, st.l), life: lifeOf(st.d, st.l) });
  f.sticks.push(st);
}
const power = (st) => POW[st.d] * st.l * Math.min(1, st.fuel / (FADE * st.life));
function buildStep(f, air, dt) { // → "won", "blown" (over-fanned small fire out), "dead" (smothered/starved out) or null
  let gen = 0, absorb = 0, choke = 0, wrong = 0;
  if (f.tinder > 0) {
    gen += TINDER_P * capFactor(f.heat, TINDER_CAP);
    f.tinder = Math.max(0, f.tinder - dt / TINDER_LIFE);
  }
  for (const st of f.sticks) {
    if (st.lit) {
      gen += power(st) * capFactor(f.heat, CAP_H[st.d]);
      st.fuel -= dt;
      continue;
    }
    const nd = NEED[st.d];
    if (f.heat >= nd) {
      const rate = Math.min(1.8, 0.4 + (f.heat - nd) / Math.max(1.5, nd * 0.45)) / WARM_S[st.d];
      st.warm += rate * dt;
      st.chill = Math.max(0, (st.chill ?? 0) - dt / 1.5);
      absorb += 0.12 * st.d * st.l;
      if (st.warm >= 1) st.lit = true;
    } else {
      st.warm = Math.max(0, st.warm - 0.35 * dt);
      const gap = 1 - f.heat / nd, mass = 0.65 + 0.35 * st.l;
      st.chill = Math.max(0.45, (st.chill ?? 1) - dt / 4.5);
      // Quadratic gap on fixed smothering: giant log on tiny fire crushes it out; 1 tier too big diminishes without insta-killing.
      const c = 0.44 * st.d * mass * gap * st.chill;
      const fix = 0.145 * st.d * st.d * mass * gap * gap * (0.4 + 0.6 * st.chill);
      const knock = 0.16 * st.d * mass * gap * st.chill * f.heat;
      choke += c; absorb += fix + knock; wrong += c + fix + knock;
    }
  }
  f.sticks = f.sticks.filter((st) => !st.lit || st.fuel > 0);
  const effChoke = Math.min(0.88, choke);
  gen *= 1 - effChoke;
  const sm = smallness(f.heat), over = Math.max(0, air - AIR_WILD) / AIR_WILD;
  const frag = Math.max(0, 1 - f.heat / BLOWOUT_H);
  const a = air01(air) * (frag > 0 ? Math.max(0, 1 - over * 2) : 1);
  if (gen > 0) gen = gen * (1 + AIR_BOOST_SMALL * sm * a) + AIR_STIR * sm * a;
  const blowLoss = over > 0 && frag > 0 ? BUILD_OVER_KILL * frag * over : 0;
  f.overFan = blowLoss > 0.15;
  const net = gen - absorb - COOL * f.heat - blowLoss;
  f.smother = wrong > 0.22 && (effChoke > 0.15 || net < -0.1);
  f.heat = Math.max(0, f.heat + net * dt);
  if (f.heat >= ROPE_H && (f.rope += dt / ROPE_BURN) >= 1) { f.phase = "won"; return "won"; }
  if (f.heat < HEAT_OUT) { const blown = f.overFan; resetToShave(f); return blown ? "blown" : "dead"; }
  return null;
}
// Fanning: feed it the acceleration along the screen normal (m/s²) and the time (s); strength(t) is the air.
function fanTracker() {
  let mean = null, last = null, sign = 0, peak = 0, half = [], cur = 0;
  return {
    push(az, t) {
      const dt = last == null ? 0 : Math.min(0.1, t - last); last = t;
      mean = mean == null ? az : mean + (az - mean) * Math.min(1, dt / FAN_HP);
      const x = az - mean, sg = x > FAN_NOISE ? 1 : x < -FAN_NOISE ? -1 : 0;
      cur = Math.abs(x);
      if (sg && sg !== sign) { if (sign) half.push({ t, a: peak }); sign = sg; peak = 0; }
      if (sg && sg === sign) peak = Math.max(peak, Math.abs(x));
      if (half.length && t - half[0].t > FAN_WINDOW) half = half.filter((h) => t - h.t <= FAN_WINDOW);
    },
    strength(t) {
      const h = half.filter((x) => t - x.t <= FAN_WINDOW);
      return h.length < FAN_HALVES ? 0 : h.reduce((s, x) => s + x.a, 0) / h.length;
    },
    inst(t) { // instantaneous fan motion (m/s²) for subtle speed-matched hand-fan puffs
      if (last == null) return 0;
      const age = Math.max(0, t - last);
      return age > 0.25 ? 0 : cur * Math.exp(-age / 0.06);
    },
  };
}
// </model>

const DEG = Math.PI / 180;
const Q = new URLSearchParams(location.search), DEBUG = Q.has("debug");
const DATA = document.body.dataset, ACTION = DATA.action || "", RESUME = DATA.resume === "1";
const $ = (id) => document.getElementById(id);
const canvas = $("c"), ctx = canvas.getContext("2d");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (u) => { u = clamp(u, 0, 1); const c = 1.7; return 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2; }; // easeOutBack: the pop-in
const INK = "#1c150e", ROPE = "#d9c08a";

// ---- Web Audio sound effects (subtle phone-speaker foley, no constant noise bed, iOS playback session) ----
const sfx = (() => {
  let ac = null, master = null, whiteBuf = null, pinkBuf = null;
  let blowGain = null, blowFilter = null;
  let muted = false, lastScrape = 0, lastSpark = 0, nextCrackle = 0;
  const MASTER_VOL = 0.62;
  function init() {
    // Use "playback" audio session on iOS Safari 17+ so game SFX plays even if the ringer switch is muted.
    if (navigator.audioSession) { try { navigator.audioSession.type = "playback"; } catch {} }
    if (ac) { if (ac.state !== "running") ac.resume().catch(() => {}); return; }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      ac = new Ctx();
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 14; comp.ratio.value = 3; comp.attack.value = 0.005; comp.release.value = 0.14;
      master = ac.createGain(); master.gain.value = muted ? 0 : MASTER_VOL;
      master.connect(comp); comp.connect(ac.destination);
      // Silent 1-sample prime inside the user gesture to unlock iOS WebKit audio reliably.
      const prime = ac.createBufferSource(); prime.buffer = ac.createBuffer(1, 1, 22050); prime.connect(ac.destination); prime.start(0);
      const len = ac.sampleRate * 2;
      whiteBuf = ac.createBuffer(1, len, ac.sampleRate);
      pinkBuf = ac.createBuffer(1, len, ac.sampleRate);
      const wd = whiteBuf.getChannelData(0), pd = pinkBuf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, pk = 0.001;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1; wd[i] = w;
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520; b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
        const p = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926;
        pd[i] = p; if (Math.abs(p) > pk) pk = Math.abs(p);
      }
      for (let i = 0; i < len; i++) pd[i] /= pk;
      // Hand-fan channel: silent when still; gently pulses with instantaneous phone fan motion.
      const bSrc = ac.createBufferSource(); bSrc.buffer = pinkBuf; bSrc.loop = true;
      blowFilter = ac.createBiquadFilter(); blowFilter.type = "bandpass"; blowFilter.frequency.value = 420; blowFilter.Q.value = 0.75;
      blowGain = ac.createGain(); blowGain.gain.value = 0;
      bSrc.connect(blowFilter); blowFilter.connect(blowGain); blowGain.connect(master); bSrc.start();
      if (ac.state !== "running") ac.resume().catch(() => {});
    } catch { ac = null; }
  }
  function noise(dur, type, f0, f1, q, vol, pink = false, delay = 0, atk = 0.012) {
    if (!ac || muted) return;
    if (ac.state !== "running") ac.resume().catch(() => {});
    const now = ac.currentTime + delay, src = ac.createBufferSource(), flt = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = pink ? pinkBuf : whiteBuf; flt.type = type; flt.Q.value = q;
    flt.frequency.setValueAtTime(f0, now);
    if (f1 !== f0) flt.frequency.exponentialRampToValueAtTime(Math.max(50, f1), now + dur);
    g.gain.setValueAtTime(0.001, now); g.gain.linearRampToValueAtTime(vol, now + Math.min(atk, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(flt); flt.connect(g); g.connect(master); src.start(now, Math.random() * 1.2, dur + 0.02);
  }
  function tone(dur, type, f0, f1, vol, delay = 0, atk = 0.006) {
    if (!ac || muted) return;
    if (ac.state !== "running") ac.resume().catch(() => {});
    const now = ac.currentTime + delay, osc = ac.createOscillator(), g = ac.createGain();
    osc.type = type; osc.frequency.setValueAtTime(f0, now);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(50, f1), now + dur);
    g.gain.setValueAtTime(0.001, now); g.gain.linearRampToValueAtTime(vol, now + Math.min(atk, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g); g.connect(master); osc.start(now); osc.stop(now + dur + 0.02);
  }
  return {
    unlock: init,
    toggle() {
      muted = !muted;
      if (master && ac) master.gain.setTargetAtTime(muted ? 0 : MASTER_VOL, ac.currentTime, 0.02);
      return muted;
    },
    snap() { tone(0.055, "triangle", 410, 145, 0.24, 0, 0.002); noise(0.038, "bandpass", 1100, 650, 1.4, 0.20); },
    flip() { tone(0.05, "triangle", 340, 560, 0.20, 0, 0.003); noise(0.025, "bandpass", 1450, 950, 1.5, 0.12); },
    scrape() { // subtle warmer metallic "tink tink tink" chipping magnesium
      const t = performance.now(); if (t - lastScrape < 110) return; lastScrape = t;
      const f = 1550 + Math.random() * 380;
      tone(0.038, "sine", f, f * 0.985, 0.12, 0, 0.0015);
      tone(0.022, "triangle", f * 1.92, f * 1.88, 0.045, 0, 0.001);
      noise(0.011, "bandpass", 2500, 1800, 1.3, 0.045, false, 0, 0.002);
    },
    rustle() { // soft dry fibrous hessian tuft dropped onto the ember
      noise(0.11, "bandpass", 1500, 900, 1.1, 0.14, true, 0, 0.014);
      noise(0.07, "highpass", 2600, 2000, 1.0, 0.05, false, 0.015, 0.01);
    },
    spark(verdict) { // sweeping steel-on-flint "shhhiink"
      const t = performance.now(); if (t - lastSpark < 110) return; lastSpark = t;
      if (verdict === "slow") { noise(0.13, "bandpass", 1100, 740, 1.5, 0.14, false, 0, 0.018); return; }
      if (verdict === "fast") {
        noise(0.085, "highpass", 3900, 2900, 1.1, 0.18, false, 0, 0.008);
        tone(0.045, "sine", 4500, 3850, 0.06, 0.018, 0.002);
        return;
      }
      noise(0.17, "bandpass", 2300 + Math.random() * 350, 5200, 1.4, 0.26, false, 0, 0.018);
      noise(0.13, "highpass", 4200, 5800, 0.9, 0.12, false, 0.01, 0.015);
      tone(0.11, "sine", 3700 + Math.random() * 350, 4150, 0.14, 0.048, 0.004);
      tone(0.085, "triangle", 6200 + Math.random() * 380, 5850, 0.075, 0.052, 0.003);
    },
    catch() {
      noise(0.20, "bandpass", 620, 2000, 1.2, 0.28, true);
      noise(0.12, "highpass", 2800, 2200, 1.0, 0.14);
      tone(0.12, "triangle", 250, 490, 0.17);
    },
    flame() { noise(0.32, "bandpass", 280, 880, 0.9, 0.34, true); tone(0.18, "triangle", 190, 340, 0.17); },
    ignite() { noise(0.045, "bandpass", 2100, 1200, 1.2, 0.20); noise(0.11, "bandpass", 440, 780, 0.95, 0.17, true); },
    hiss() { noise(0.20, "bandpass", 1450, 540, 1.1, 0.25, true); tone(0.09, "triangle", 220, 110, 0.18); },
    crackle(lvl = 0) { // subtle distant crinkling fire pops (no constant background noise)
      const t = performance.now(); if (t < nextCrackle) return;
      nextCrackle = t + (lvl > 0 ? 55 + Math.random() * 95 : 140 + Math.random() * 260);
      const dur = 0.006 + Math.random() * 0.011;
      const f0 = lvl > 0 ? 1600 + Math.random() * 2400 : 1250 + Math.random() * 1550;
      const vol = (lvl > 0 ? 0.055 + lvl * 0.105 : 0.045) + Math.random() * 0.03;
      noise(dur, "bandpass", f0, f0 * 0.65, 2.3, vol, false, 0, 0.0015);
      if (lvl > 0.25 && Math.random() < 0.25) tone(0.009, "triangle", 1100 + Math.random() * 900, 520, 0.045 * lvl, 0, 0.001);
    },
    out() { noise(0.30, "bandpass", 900, 220, 0.95, 0.28, true); tone(0.20, "triangle", 270, 125, 0.16); },
    win() { // rope snap + Survivor-style tribal drum & vocal chant sting: "bung bung bung ahh-ha-ahhh ka duh"
      if (!ac || muted) return;
      if (ac.state !== "running") ac.resume().catch(() => {});
      noise(0.045, "bandpass", 1700, 850, 1.3, 0.26);
      tone(0.05, "triangle", 190, 85, 0.20, 0, 0.002);
      const drum = (d, f0, f1, dur, vol) => {
        tone(dur, "sine", f0, f1, vol, d, 0.002);
        tone(dur * 0.65, "triangle", f0 * 1.65, f1 * 1.35, vol * 0.42, d, 0.002);
        noise(0.028, "bandpass", 640, 260, 1.2, vol * 0.45, true, d, 0.002);
      };
      drum(0.08, 155, 68, 0.24, 0.46); // bung
      drum(0.27, 148, 64, 0.22, 0.44); // bung
      drum(0.44, 174, 74, 0.28, 0.50); // bung
      const now = ac.currentTime, c0 = now + 0.56, cDur = 0.92;
      const vMix = ac.createGain(), vEnv = ac.createGain();
      vMix.gain.value = 0.54;
      vEnv.gain.setValueAtTime(0.001, c0);
      vEnv.gain.linearRampToValueAtTime(0.38, c0 + 0.06); // ahh-
      vEnv.gain.linearRampToValueAtTime(0.08, c0 + 0.24); // -h-
      vEnv.gain.linearRampToValueAtTime(0.44, c0 + 0.32); // -ha-
      vEnv.gain.linearRampToValueAtTime(0.10, c0 + 0.49); // -h-
      vEnv.gain.linearRampToValueAtTime(0.40, c0 + 0.57); // -ahhh
      vEnv.gain.setValueAtTime(0.36, c0 + 0.74);
      vEnv.gain.exponentialRampToValueAtTime(0.001, c0 + cDur);
      for (const [freq, q, g] of [[730, 4.5, 1.0], [1120, 5.5, 0.72], [2480, 6.5, 0.28]]) {
        const flt = ac.createBiquadFilter(), fg = ac.createGain();
        flt.type = "bandpass"; flt.frequency.value = freq; flt.Q.value = q; fg.gain.value = g;
        vMix.connect(flt); flt.connect(fg); fg.connect(vEnv);
      }
      vEnv.connect(master);
      const lfo = ac.createOscillator(), lfoG = ac.createGain();
      lfo.frequency.value = 5.4; lfoG.gain.value = 4.5;
      lfo.connect(lfoG); lfo.start(c0); lfo.stop(c0 + cDur + 0.02);
      for (const [fBase, fLift] of [[293.66, 329.63], [440, 493.88]]) {
        const osc = ac.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(fBase, c0);
        osc.frequency.linearRampToValueAtTime(fLift, c0 + 0.30);
        osc.frequency.linearRampToValueAtTime(fBase * 1.03, c0 + 0.56);
        osc.frequency.linearRampToValueAtTime(fBase, c0 + cDur);
        lfoG.connect(osc.frequency);
        osc.connect(vMix); osc.start(c0); osc.stop(c0 + cDur + 0.02);
      }
      noise(0.055, "bandpass", 1350, 1100, 1.8, 0.07, true, 0.79);
      noise(0.055, "bandpass", 1350, 1100, 1.8, 0.06, true, 1.04);
      noise(0.055, "bandpass", 2400, 1350, 1.6, 0.34, false, 1.50, 0.002); // ka
      tone(0.032, "triangle", 980, 430, 0.24, 1.50, 0.0015);
      drum(1.64, 168, 56, 0.46, 0.56); // duh!
    },
    fan(instSpeed, scale) { // subtle hand-fan puffs ("pfft / pffffffft / pft pft pft"); slower motion = quieter
      if (!ac || !blowGain) return;
      const now = ac.currentTime;
      const u = muted || scale <= 0 ? 0 : clamp((instSpeed - 0.9) / 21, 0, 1);
      const gain = u > 0 ? Math.pow(u, 0.9) * 0.34 * clamp(scale, 0, 1) : 0;
      blowGain.gain.setTargetAtTime(gain, now, u > 0 ? 0.028 : 0.038);
      blowFilter.frequency.setTargetAtTime(320 + u * 640, now, 0.035);
      blowFilter.Q.setTargetAtTime(0.75 + u * 0.25, now, 0.04);
    },
  };
})();

// ---- layout (CSS px): Survivor Tribal Council arena at night, cast-iron fire bowl station, compact wooden table ----
let W = 0, H = 0, U = 1, L = {}, bg = null;
function resize() {
  const d = devicePixelRatio || 1;
  W = innerWidth; H = innerHeight; canvas.width = W * d; canvas.height = H * d;
  U = Math.min(W / 390, H / 760);
  const top = H * 0.805, bot = H - Math.max(8, H * 0.012);
  L = { horizon: H * 0.36, ropeY: H * 0.305, posts: [W * 0.10, W * 0.90],
    pit: { x: W / 2, y: H * 0.565, rx: W * 0.35, ry: H * 0.068 },
    bowl: { x: W / 2, y: H * 0.558, rx: 118 * U, ry: 34 * U, depth: 36 * U },
    nest: { x: W / 2, y: H * 0.554, rx: 52 * U, ry: 15 * U },
    meterY: H * 0.748, tray: { top, bot, h: bot - top } };
  // Magnesium block rests solidly on the back-left rim of the iron fire bowl right above the husk.
  L.block = { x: L.nest.x - 8 * U, y: L.nest.y - 18 * U, w: 110 * U, h: 26 * U, ang: -0.13 };
  // Flipped to its dark flint spine, angled straight down into the shavings in the bowl.
  const flLen = 148 * U, a = 54 * DEG, tip = { x: L.nest.x + 8 * U, y: L.nest.y - 3 * U };
  L.flint = { tip, top: { x: tip.x - Math.cos(a) * flLen, y: tip.y - Math.sin(a) * flLen }, len: flLen, ang: a };
  L.torches = [
    { x: W * 0.07, y: L.horizon - 68 * U, baseY: L.horizon + 26 * U, sc: 0.85 },
    { x: W * 0.93, y: L.horizon - 68 * U, baseY: L.horizon + 26 * U, sc: 0.85 },
    { x: W * 0.21, y: L.horizon - 56 * U, baseY: L.horizon + 6 * U, sc: 0.65 },
    { x: W * 0.79, y: L.horizon - 56 * U, baseY: L.horizon + 6 * U, sc: 0.65 },
    { x: W * 0.33, y: L.horizon - 46 * U, baseY: L.horizon + 2 * U, sc: 0.52 },
    { x: W * 0.67, y: L.horizon - 46 * U, baseY: L.horizon + 2 * U, sc: 0.52 },
  ];
  L.councilFire = { x: W * 0.5, y: L.horizon - 3 * U };
  ctx.setTransform(d, 0, 0, d, 0, 0); bg = null;
  for (const it of items) home(it);
}
addEventListener("resize", () => resize());

// ---- items: strictly phased tools and wood on the small table ----
// kind: block (magnesium), flint (flipped block, flint spine up), machete, hessian (tinder tuft), stick.
let items = [];
const SIZES = { block: [112, 28], flint: [148, 22], machete: [126, 22], hessian: [78, 36] };
const THICK = [0, 4.5, 8.5, 14, 21];
const STICK_SLOTS = [[0.28, 0.30], [0.72, 0.30], [0.22, 0.69], [0.51, 0.69], [0.79, 0.69]];
function size(it) { return it.kind === "stick" ? [it.st.l * 116 * U, THICK[it.st.d] * U] : SIZES[it.kind].map((v) => v * U); }
function home(it) {
  const t = L.tray;
  if (it.placed) {
    if (it.kind === "block") Object.assign(it, { x: L.block.x, y: L.block.y, ang: L.block.ang });
    if (it.kind === "flint") Object.assign(it, { x: (L.flint.tip.x + L.flint.top.x) / 2, y: (L.flint.tip.y + L.flint.top.y) / 2, ang: L.flint.ang });
    return;
  }
  if (it.kind === "stick") {
    const [fx, fy] = STICK_SLOTS[it.slot % STICK_SLOTS.length];
    it.hx = W * fx; it.hy = t.top + t.h * fy;
  } else if (it.kind === "block") {
    it.hx = W * 0.29; it.hy = t.top + t.h * 0.50;
  } else if (it.kind === "hessian") {
    it.hx = W * 0.74; it.hy = t.top + t.h * 0.50;
  } else { // machete: right side during shave, centered during spark
    it.hx = f.phase === "spark" ? W * 0.50 : W * 0.72; it.hy = t.top + t.h * 0.50;
  }
  if (!it.held) Object.assign(it, { x: it.hx, y: it.hy, ang: 0 });
}
function addItem(kind, slot, delay = 0, st = null, placed = false) {
  const it = { kind, slot, st, born: performance.now() / 1000 + delay, gone: null, placed, held: false, ang: 0 };
  home(it); items.push(it); return it;
}
function retire(kinds) { const now = performance.now() / 1000; for (const it of items) if (kinds.includes(it.kind) && it.gone == null) { it.gone = now; it.held = false; } }
const live = (it) => it.gone == null && performance.now() / 1000 >= it.born;
function hit(it, x, y) { // inside its (rotated) box, with a finger margin
  const [w, h] = size(it), c = Math.cos(-it.ang), s = Math.sin(-it.ang), dx = x - it.x, dy = y - it.y;
  return Math.abs(dx * c - dy * s) < w / 2 + 14 * U && Math.abs(dx * s + dy * c) < h / 2 + 18 * U;
}
// Teepee placement: alternating left/right leaning sticks that build UPWARD toward the rope as you add wood.
function placeOnTeepee(st) {
  const active = items.filter((it) => it.onFire && it.gone == null);
  const used = new Set(active.map((it) => it.onFire.slot));
  let slot = 0; while (used.has(slot)) slot++;
  const tier = Math.min(4, Math.floor(slot / 2)), side = slot % 2 ? 1 : -1;
  const spread = Math.max(12, 34 - tier * 4.5 + (Math.random() - 0.5) * 6) * U;
  const ang = side * (0.96 + Math.random() * 0.18 - tier * 0.05); // steep upward teepee lean
  const len = st.l * 116 * U * 0.95, baseX = side * spread, baseY = -(2 + tier * 15) * U;
  const dir = side > 0 ? -1 : 1;
  return { slot, tier, side, ang, back: (slot % 4) >= 2, dx: baseX + dir * Math.cos(ang) * len * 0.5, dy: baseY + dir * Math.sin(ang) * len * 0.5 };
}

// ---- game state ----
// phase (the page): intro, play, done. f.phase (the fire): shave, spark, blow, build, won.
let f = newFire(1), phase = "intro", tip = "", msg = null, burst = 0, runStart = 0, runEnd = 0, hiddenAt = 0;
// Scored play time: the clock pauses while the page is hidden, and a resumed run starts from its saved play time.
const playMs = () => (hiddenAt || performance.now()) - runStart;
const BEST_KEY = "fire-making-best";
const best = () => +localStorage.getItem(BEST_KEY) || 0;
const show = (id, on) => $(id).classList.toggle("hidden", !on);
function fmt(ms) { const t = Math.max(0, ms) / 1000; return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`; }
function pop(text) { const el = $("pop"); el.textContent = text; el.classList.toggle("long", text.length > 12); el.classList.remove("go"); void el.offsetWidth; el.classList.add("go"); }
function say(text, color = "#fffbe6", x = W / 2, y = L.nest.y - 90 * U) { msg = { text, color, x, y, at: performance.now() / 1000 }; }
const STEPS = { shave: 1, spark: 2, blow: 3, build: 4, won: 4 };
const NAMES = { shave: "Shavings", spark: "Flint", blow: "Blow", build: "Build", won: "Fire!" };
function hud() {
  const ms = ACTION
    ? (phase === "play" ? playMs() : phase === "done" ? runEnd - runStart : RESUME ? +DATA.elapsed || 0 : 0)
    : f.t * 1000;
  $("time").textContent = fmt(ms);
  $("step").textContent = `${STEPS[f.phase]}/4 ${NAMES[f.phase]}`;
}
let saving = null, pending = null;
function saveNote(text) {
  let el = $("savenote");
  if (!el) { el = document.createElement("p"); el.id = "savenote"; el.setAttribute("role", "status");
    el.style.cssText = "position:fixed;left:50%;bottom:12px;transform:translateX(-50%);margin:0;padding:6px 12px;border-radius:8px;background:#c8372d;color:#fff;font:600 14px sans-serif;z-index:50;max-width:90vw;text-align:center"; document.body.append(el); }
  el.textContent = text; el.hidden = !text;
}
function save(body) {
  if (!ACTION) return Promise.resolve(null);
  pending = body;
  return saving || (saving = (async () => {
    let res = null;
    for (let tries = 0; pending;) {
      const sent = pending;
      try {
        const r = await fetch(ACTION + "/progress", { method: "POST", keepalive: true, redirect: "manual", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sent) });
        if (r.ok) { res = await r.json(); tries = 0; if (pending === sent) pending = null; saveNote(""); continue; }
        if (r.type === "opaqueredirect" || r.status === 401) { saveNote("Not saved: you're signed out. Sign in again in another tab, then keep playing."); }
        else if (r.status === 409 || r.status === 400) { const e = await r.json().catch(() => ({})); saveNote(`Not saved: ${e.error || "the server refused this run"}. Reload the page.`); pending = null; break; }
        else saveNote("Saving… (retrying)");
      } catch { saveNote("Not saved yet: no connection. Retrying…"); }
      await new Promise((ok) => setTimeout(ok, Math.min(8000, 500 * 2 ** tries++)));
    }
    saving = null;
    return res;
  })());
}
function report(finished = false) {
  if (!ACTION) return Promise.resolve(null);
  const elapsed = Math.max(0, Math.round(finished ? runEnd - runStart : playMs()));
  return save({ stage: finished ? 5 : STEPS[f.phase], outs: f.outs, elapsed_ms: elapsed });
}
const HEARTBEAT_MS = 5000; // saves play time between stage changes, so a reload loses at most this much
setInterval(() => { if (ACTION && phase === "play" && !hiddenAt) report(); }, HEARTBEAT_MS);
let runSeed = 0;
function restart() {
  runSeed = ((Math.random() * 2 ** 32) >>> 0) || 1;
  f = newFire(runSeed); items = []; particles = []; held = null; stroke = null; msg = null; burst = 0; lastSpeed = null;
  show("done", false); phase = "play"; enter("shave");
}
function startScored() {
  runSeed = ((Math.random() * 2 ** 32) >>> 0) || 1;
  f = newFire(runSeed); items = []; particles = []; held = null; stroke = null; msg = null; burst = 0; lastSpeed = null;
  if (RESUME) {
    // Pick up the same run at the start of its saved stage, with its fire-outs and play time.
    f.outs = +DATA.outs || 0;
    runStart = performance.now() - (+DATA.elapsed || 0);
  } else {
    runStart = performance.now();
  }
  hiddenAt = 0;
  show("done", false); phase = "play";
  const at = RESUME ? resumeAt(+DATA.stage || 1) : "shave";
  enter(at);
  if (RESUME) pop(`Back to ${NAMES[at]}!`);
}
// resumeAt sets the fire to how a stage begins: a full pile to strike on, a fresh ember to blow, or a small
// flame to build on.
function resumeAt(stage) {
  const p = ["shave", "shave", "spark", "blow", "build"][Math.min(4, Math.max(1, stage))];
  if (p !== "shave") f.shavings = 1;
  if (p === "blow") f.glow = EMBER0;
  if (p === "build") { f.glow = 1; f.heat = HEAT0; f.tinder = Math.max(f.tinder, TINDER_RELIGHT); }
  f.phase = p;
  return p;
}
// Strictly phased: each step retires previous items and pops only what you need now.
function enter(p, why) {
  show("next", false); msg = null; held = null; endStroke();
  if (p === "shave") {
    retire(["block", "flint", "machete", "hessian", "stick"]); stockSticks = false; lastSpeed = null;
    addItem("block", 0, 0.12); addItem("machete", 1, 0.24);
    if (why) { sfx.out(); pop(why === "blown" ? "Blew it out!" : "Fire's out!"); }
  }
  if (p === "spark") {
    retire(["block", "machete", "hessian", "stick"]); stockSticks = false; lastSpeed = null;
    addItem("flint", 0, 0.05, null, true); // magnesium block flips right onto its flint spine in the nest
    addItem("machete", 1, 0.18);
    sfx.flip();
    say("Flint side up!", "#fffbe6", L.nest.x, L.nest.y - 86 * U);
  }
  if (p === "blow") {
    retire(["flint", "machete", "hessian", "stick"]); stockSticks = false;
    addItem("hessian", 0, 0.24);
    sfx.catch(); pop("It caught!"); navigator.vibrate?.(30);
  }
  if (p === "build") {
    retire(["flint", "machete", "hessian"]); stockSticks = true;
    sfx.flame(); pop("Flame!"); navigator.vibrate?.([20, 40, 20]);
    for (const st of f.tray) addItem("stick", slotFor(), 0, st);
  }
  hud();
  if (phase === "play") report();
}
let stockSticks = false;
function slotFor() { for (let i = 0; i < TRAY_STICKS; i++) if (!items.some((it) => it.kind === "stick" && it.gone == null && !it.onFire && it.slot === i)) return i; return 0; }
function win() {
  phase = "done"; runEnd = performance.now(); burst = runEnd / 1000; sfx.fan(0, 0); sfx.win(); navigator.vibrate?.([30, 50, 30, 50, 60]);
  hud(); show("tip", false); show("blow", false); show("next", false);
  const row = $("stamps"); row.textContent = "";
  if (ACTION) {
    const saved = report(true);
    let official = null;
    saved.then((res) => { if (res?.time) { official = res.time; $("final").textContent = $("time").textContent = res.time; } });
    Promise.all([saved, new Promise((ok) => setTimeout(ok, 1600))]).then(([res]) => {
      const kept = !!res;
      $("final").textContent = official ?? fmt(runEnd - runStart);
      $("summary").textContent = !kept
        ? "Not saved: see the note below, then reload."
        : (f.outs ? `${f.outs} fire-out${f.outs > 1 ? "s" : ""}` : "No fire-outs") + ". Fastest +3 and second +2 when it closes.";
      show("done", true);
      if (kept) setTimeout(() => { const el = document.createElement("span"); el.className = "stamp"; el.textContent = "Done +1"; row.append(el); navigator.vibrate?.(25); }, 400);
    });
    return;
  }
  const ms = Math.round(f.t * 1000), prev = best(), isBest = !prev || ms < prev;
  if (isBest) localStorage.setItem(BEST_KEY, ms);
  const seedHex = runSeed.toString(16);
  const freeSaved = fetch("/games/free-play/runs", {
    method: "POST", keepalive: true, credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      game_kind: "fire_making",
      seed: seedHex,
      solved: true,
      duration_ms: ms,
      details: { outs: f.outs },
    }),
  }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  $("final").textContent = fmt(ms);
  const base = (f.outs ? `${f.outs} restart${f.outs > 1 ? "s" : ""}` : "No restarts") + ` · seed #${seedHex}`;
  $("summary").textContent = base + (prev && !isBest ? ` · best ${fmt(prev)}` : "") + " · Free play (not scored).";
  freeSaved.then((res) => {
    if (res && res.best) $("summary").textContent = `${base} · Free play ${res.best.toLowerCase()} (unscored).`;
  });
  setTimeout(() => { show("done", true); if (isBest) setTimeout(() => { const el = document.createElement("span"); el.className = "stamp ace"; el.textContent = "New best"; row.append(el); }, 400); }, 1600);
}

// ---- input: drag a tool or stick; the machete scrapes magnesium in 1/4 and strikes flint in 2/4 ----
let held = null, stroke = null, sparkAcc = 0, shaveAcc = 0, lastSpeed = null;
canvas.addEventListener("pointerdown", (e) => {
  sfx.unlock();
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
  const it = held.it; held = null; it.held = false; it.ang = 0; shaveAcc = 0; endStroke();
  if (it.kind === "block" && f.phase === "shave" && Math.hypot(it.x - L.block.x, it.y - L.block.y) < 105 * U) {
    it.placed = true; sfx.snap(); navigator.vibrate?.(10);
  } else if (it.kind === "hessian" && f.phase === "blow" && Math.abs(it.x - L.nest.x) < L.pit.rx * 1.1 && it.y < L.meterY && it.y > L.ropeY) {
    if (addHessian(f)) {
      it.gone = performance.now() / 1000; sfx.rustle(); navigator.vibrate?.(8);
      say("+ Hessian!", "#ffd98a");
      for (let i = 0; i < 8; i++) particles.push({ k: "ember", x: L.nest.x + (Math.random() - 0.5) * 34 * U, y: L.nest.y - 6 * U, vx: (Math.random() - 0.5) * 35, vy: -28 - 30 * Math.random(), t: 0.35 });
      if (f.hessian < HESSIAN_MAX) addItem("hessian", 0, 0.45);
      return;
    }
  } else if (it.kind === "stick" && f.phase === "build" && Math.abs(it.x - L.nest.x) < L.pit.rx * 1.1 && it.y < L.meterY && it.y > L.ropeY) {
    const nd = need(it.st.d), tooBig = f.heat < nd;
    addStick(f, it.st); it.onFire = placeOnTeepee(it.st);
    if (tooBig) {
      sfx.hiss(); navigator.vibrate?.([15, 25, 15]);
      say("Too big!", (nd - f.heat) / nd > 0.6 ? "#ff9b7a" : "#ffd27a");
    } else {
      sfx.snap(); navigator.vibrate?.(10);
    }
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
  if (it.kind === "machete" && f.phase === "shave") scrape(it, mx, my, dt);
  if (it.kind === "machete" && f.phase === "spark") rub(it, mx, my, dt);
}
function scrape(it, mx, my, dt) { // the machete blade along the propped magnesium block
  const b = items.find((o) => o.kind === "block" && o.placed && o.gone == null);
  if (!b || f.phase !== "shave") return;
  const c = Math.cos(L.block.ang), s = Math.sin(L.block.ang), dx = it.x - L.block.x, dy = it.y - L.block.y;
  const along = dx * c + dy * s, off = Math.abs(-dx * s + dy * c);
  if (off > 30 * U || Math.abs(along) > L.block.w / 2 + 12 * U) { it.ang = 0; shaveAcc = 0; return; }
  it.ang = L.block.ang - 0.18;
  const dAlong = Math.abs(mx * c + my * s), before = f.shavings, add = shave(f, dAlong / L.block.w, dt);
  if (add > 0) {
    shaveAcc += dAlong / L.block.w;
    if (shaveAcc >= 0.14) { shaveAcc = 0; sfx.scrape(); }
    for (let i = 0; i < Math.ceil(add * 400); i++) {
      particles.push({ k: "flake", x: it.x + (Math.random() - 0.5) * 14 * U, y: it.y + 8 * U, vx: (Math.random() - 0.5) * 35, vy: 28 + 55 * Math.random(), t: 0 });
    }
  }
  if (before < SHAVE_MIN && f.shavings >= SHAVE_MIN) { show("next", true); say("Enough to spark", "#fffbe6"); }
  if (f.shavings >= 1 && before < 1) { say("Full pile!"); setTimeout(() => f.phase === "shave" && toSpark(), 450); }
}
function toSpark() { if (f.phase !== "shave") return; f.phase = "spark"; enter("spark"); }
// Dragging the machete down the dark flint spine: distance (in flint lengths), smoothed speed, and sparks thrown.
function rub(it, mx, my, dt) {
  const fl = items.find((o) => o.kind === "flint" && o.placed && o.gone == null), R = L.flint;
  if (!fl || f.phase !== "spark") return;
  const ux = (R.tip.x - R.top.x) / R.len, uy = (R.tip.y - R.top.y) / R.len, px = it.x - R.top.x, py = it.y - R.top.y;
  const along = (px * ux + py * uy) / R.len, off = Math.abs(px * uy - py * ux), d = (mx * ux + my * uy) / R.len;
  held.v += (d / dt - held.v) * Math.min(1, dt / 0.04);
  if (off > 38 * U || along < -0.06 || along > 1.04) { it.ang = 0; endStroke(); return; }
  it.ang = R.ang - Math.PI * 0.42; // angle blade across the flint edge
  if (d < -0.02) { endStroke(); return; } // lifting back up for the next stroke
  if (d <= 0) return;
  stroke ??= { len: 0, vsum: 0, sfx: null };
  stroke.len += d; stroke.vsum += held.v * d;
  const sk = strike(held.v);
  if (stroke.len >= 0.08 && (stroke.sfx == null || (stroke.sfx === "slow" && sk.verdict === "good"))) {
    stroke.sfx = sk.verdict; sfx.spark(sk.verdict);
  }
  sparkAcc += sk.perLen * d;
  for (; sparkAcc >= 1; sparkAcc--) throwSpark(it.x, it.y, ux, uy, Math.random() < sk.land, sk.q, held.v);
}
function endStroke() {
  if (!stroke) return;
  const s = stroke; stroke = null; sparkAcc = 0;
  if (s.len < 0.2) return;
  const v = s.vsum / s.len, sk = strike(v), k = sk.verdict;
  lastSpeed = v;
  say(k === "slow" ? "Too slow!" : k === "fast" ? "Too fast!" : sk.center >= 0.6 ? "Sweet spot!" : "Good!", k === "good" ? "#9be08a" : "#ffb38a", L.flint.top.x + 12 * U, L.flint.top.y + 30 * U);
}
function throwSpark(x, y, ux, uy, land, q, v) { // landers arc into the shavings; the rest spray wide and die
  const T = 0.18 + 0.12 * Math.random(), g = 900;
  if (land) {
    const tx = L.nest.x + (Math.random() - 0.5) * L.nest.rx * 1.35, ty = L.nest.y - 3 * U + (Math.random() - 0.5) * L.nest.ry;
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
addEventListener("keydown", (e) => { if (e.code === "Space" && (!ACTION || DEBUG)) { sfx.unlock(); keyBlow = true; e.preventDefault(); } });
addEventListener("keyup", (e) => { if (e.code === "Space") keyBlow = false; });
for (const [ev, on] of [["pointerdown", true], ["pointerup", false], ["pointercancel", false], ["pointerleave", false]]) {
  $("blow").addEventListener(ev, () => { if (ACTION && !DEBUG) return; if (on) sfx.unlock(); keyBlow = on; });
}

// ---- the step: the fire's model runs at 120 Hz while you play ----
let particles = [], airNow = 0;
const STEP = 1 / 120;
function step(dt) {
  if (phase !== "play") return;
  f.t += dt; airNow = air();
  if (f.phase === "blow") {
    const ev = blowStep(f, airNow, dt);
    if (ev === "flame") enter("build");
    else if (ev) enter("shave", ev);
    if (Math.random() < 0.012) sfx.crackle(0);
  } else if (f.phase === "build") {
    const lit = f.sticks.filter((s) => s.lit).length, ev = buildStep(f, airNow, dt);
    if (f.sticks.filter((s) => s.lit).length > lit) { sfx.ignite(); navigator.vibrate?.(8); }
    const lvl = Math.min(1, f.heat / ROPE_H);
    if (Math.random() < 0.015 + lvl * 0.045) sfx.crackle(lvl);
    if (ev === "won") win();
    else if (ev === "dead" || ev === "blown") enter("shave", ev === "blown" ? "blown" : "died");
  } else if (Math.random() < 0.010) {
    sfx.crackle(0);
  }
  if (stockSticks && f.phase === "build") { const st = stock(f, dt); if (st) addItem("stick", slotFor(), 0, st); }
  for (const it of items) if (it.onFire && !f.sticks.includes(it.st)) it.gone ??= performance.now() / 1000;
}
function phaseTip() {
  const b = items.some((o) => o.kind === "block" && o.placed && o.gone == null);
  switch (f.phase) {
    case "shave": return !b ? "Set magnesium on the nest" : f.shavings < SHAVE_MIN ? "Scrape magnesium with machete" : "Flip to flint when ready";
    case "spark": return "Drag down the flint — aim for the middle";
    case "blow": return motionSeen
      ? (airNow > AIR_WILD && f.glow < EMBER_FRAGILE ? "Too fast!" : f.hessian < HESSIAN_MAX ? "Fan gently — add hessian to help it catch" : "Fan gently at the ember")
      : (f.hessian < HESSIAN_MAX ? "Hold Blow — add hessian to help it catch" : "Hold Blow to nurse the ember");
    case "build":
      if (f.overFan) return "Too fast!";
      if (f.smother) return f.heat < SMALL_END ? "Too big — add twigs & fan" : "Too big — add thinner wood";
      if (f.heat < HEAT0 * 0.9) return motionSeen ? "Fading — add twigs & fan" : "Fading — add twigs & blow";
      if (f.heat >= ROPE_H) return "Hold it — burning the rope!";
      if (f.heat >= NEED[4]) return "Add thick logs!";
      if (f.heat >= NEED[3]) return "Add thicker branches";
      if (f.heat >= NEED[2]) return "Add finger-thick sticks";
      return motionSeen ? "Start with twigs — fan gently" : "Start with twigs";
    default: return "The rope burned through!";
  }
}

// ---- drawing: Survivor Fiji Tribal Council at night + raised cast-iron fire bowl station + compact wooden table ----
function drawTotemPillar(g, x, topY, botY, w) { // carved tribal timber column with geometric bands
  g.fillStyle = "#2b1d13"; g.strokeStyle = "#0e0906"; g.lineWidth = 1.4;
  g.fillRect(x - w / 2, topY, w, botY - topY); g.strokeRect(x - w / 2, topY, w, botY - topY);
  // Subtle warm torchlight rim on the side facing center
  const side = x < W / 2 ? 1 : -1;
  g.fillStyle = "rgba(255,155,65,.14)"; g.fillRect(x + (side > 0 ? w / 2 - 2.2 * U : -w / 2), topY, 2.2 * U, botY - topY);
  // Carved chevron bands & stylized tiki mask notches
  g.strokeStyle = "rgba(220,145,75,.22)"; g.lineWidth = 1.2;
  for (let y = topY + 10 * U; y < botY - 8 * U; y += 16 * U) {
    g.beginPath(); g.moveTo(x - w * 0.35, y); g.lineTo(x, y + 4 * U); g.lineTo(x + w * 0.35, y); g.stroke();
  }
}
function tribalBg() {
  if (bg) return bg;
  const d = devicePixelRatio || 1, c = document.createElement("canvas"); c.width = W * d; c.height = H * d;
  const g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0);
  // Deep Fijian night sky with smoky warm Tribal glow rising from the arena
  const sky = g.createLinearGradient(0, 0, 0, L.horizon);
  sky.addColorStop(0, "#070b14"); sky.addColorStop(0.5, "#121726"); sky.addColorStop(0.82, "#241914"); sky.addColorStop(1, "#352116");
  g.fillStyle = sky; g.fillRect(0, 0, W, L.horizon + 4);
  // Stars peeking above the jungle canopy
  let seed = 17;
  g.fillStyle = "rgba(255,248,225,.48)";
  for (let i = 0; i < 32; i++) {
    seed = (seed * 16807) % 2147483647; const sx = (seed / 2147483647) * W;
    seed = (seed * 16807) % 2147483647; const sy = (seed / 2147483647) * L.horizon * 0.45;
    g.fillRect(sx, sy, i % 4 ? 1.2 : 1.8, i % 4 ? 1.2 : 1.8);
  }
  // Dense tropical jungle canopy & palm silhouettes enclosing the Tribal Council set
  g.fillStyle = "#0a1112";
  g.beginPath(); g.moveTo(0, L.horizon);
  for (let x = 0; x <= W + 16; x += 16) {
    const edge = Math.abs(x / W - 0.5) * 2;
    g.lineTo(x, L.horizon - (28 + edge * 48 + Math.sin(x * 0.045) * 11 + Math.cos(x * 0.13) * 6) * U);
  }
  g.lineTo(W, L.horizon); g.closePath(); g.fill();
  for (const [px, py, dir] of [[W * 0.02, L.horizon - 92 * U, 1], [W * 0.98, L.horizon - 92 * U, -1], [W * 0.06, L.horizon - 52 * U, 1], [W * 0.94, L.horizon - 52 * U, -1]]) {
    g.strokeStyle = "#091011"; g.lineWidth = 4.5 * U; g.lineCap = "round";
    for (const [a, len] of [[-0.55, 68], [-0.2, 82], [0.16, 74], [0.5, 56]]) {
      g.beginPath(); g.moveTo(px, py);
      g.quadraticCurveTo(px + dir * len * 0.52 * U, py + Math.sin(a) * len * 0.35 * U - 16 * U, px + dir * len * U, py + Math.sin(a) * len * U + 12 * U);
      g.stroke();
    }
  }
  // Grand Tribal Council Tiki Pavilion (layered thatched roof, carved wooden totem columns, curved castaway benches)
  const cx = W * 0.5, roofY = L.horizon - 116 * U, eaveY = L.horizon - 58 * U, rw = W * 0.45;
  // Back wall / shadowed sanctuary under the pavilion
  g.fillStyle = "#140d09"; g.fillRect(cx - rw * 0.84, eaveY, rw * 1.68, L.horizon - eaveY + 3 * U);
  // Warm interior glow under the thatched eaves from Tribal Council firelight
  const ig = g.createRadialGradient(cx, L.horizon - 8 * U, 0, cx, L.horizon - 8 * U, rw * 0.88);
  ig.addColorStop(0, "rgba(255,140,42,.26)"); ig.addColorStop(1, "rgba(255,140,42,0)");
  g.fillStyle = ig; g.fillRect(cx - rw * 0.84, eaveY, rw * 1.68, L.horizon - eaveY);
  // Carved timber pillars & curved Tribal Council seating benches
  for (const dx of [-rw * 0.78, -rw * 0.42, rw * 0.42, rw * 0.78]) drawTotemPillar(g, cx + dx, eaveY, L.horizon + 4 * U, 11 * U);
  // Curved tribal benches on left & right wings
  g.fillStyle = "#2d1e13"; g.strokeStyle = "#0e0906"; g.lineWidth = 1.4;
  for (const side of [-1, 1]) {
    g.beginPath(); g.roundRect(cx + (side < 0 ? -rw * 0.82 : rw * 0.24), L.horizon - 18 * U, rw * 0.58, 7 * U, 2 * U); g.fill(); g.stroke();
    g.fillStyle = "#22160e"; g.fillRect(cx + (side < 0 ? -rw * 0.76 : rw * 0.30), L.horizon - 11 * U, 6 * U, 12 * U);
    g.fillRect(cx + (side < 0 ? -rw * 0.34 : rw * 0.72), L.horizon - 11 * U, 6 * U, 12 * U);
    g.fillStyle = "#2d1e13";
  }
  // Steep tiered Fijian thatched tiki roof
  g.fillStyle = "#332215"; g.strokeStyle = "#0e0906"; g.lineWidth = 1.8;
  g.beginPath();
  g.moveTo(cx, roofY); g.quadraticCurveTo(cx + rw * 0.45, roofY + 34 * U, cx + rw, eaveY);
  g.lineTo(cx + rw * 0.9, eaveY + 10 * U); g.lineTo(cx - rw * 0.9, eaveY + 10 * U); g.lineTo(cx - rw, eaveY);
  g.quadraticCurveTo(cx - rw * 0.45, roofY + 34 * U, cx, roofY); g.closePath(); g.fill(); g.stroke();
  // Thatch texture ribs, eave trim beam, and crossed bamboo ridge poles
  g.strokeStyle = "rgba(210,142,74,.24)"; g.lineWidth = 1.2;
  for (let i = -8; i <= 8; i++) { g.beginPath(); g.moveTo(cx + i * 2.4 * U, roofY + 9 * U); g.lineTo(cx + i * (rw / 8.5), eaveY + 7 * U); g.stroke(); }
  g.fillStyle = "#462e1c"; g.fillRect(cx - rw * 0.86, eaveY + 4 * U, rw * 1.72, 5 * U); g.strokeStyle = "#0e0906"; g.strokeRect(cx - rw * 0.86, eaveY + 4 * U, rw * 1.72, 5 * U);
  g.strokeStyle = "#1a1009"; g.lineWidth = 3.5 * U;
  g.beginPath(); g.moveTo(cx - 14 * U, roofY + 12 * U); g.lineTo(cx + 10 * U, roofY - 10 * U); g.moveTo(cx + 14 * U, roofY + 12 * U); g.lineTo(cx - 10 * U, roofY - 10 * U); g.stroke();
  // Tribal Council arena floor (dark stone & packed timber deck with subtle perspective joints)
  const ground = g.createLinearGradient(0, L.horizon, 0, H);
  ground.addColorStop(0, "#241912"); ground.addColorStop(0.35, "#2c2017"); ground.addColorStop(0.75, "#201711"); ground.addColorStop(1, "#140e0a");
  g.fillStyle = ground; g.fillRect(0, L.horizon, W, H - L.horizon);
  g.strokeStyle = "rgba(0,0,0,.22)"; g.lineWidth = 1.2;
  for (let i = 1; i <= 6; i++) { const y = L.horizon + (H - L.horizon) * (i / 6) ** 1.3; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  g.fillStyle = "rgba(215,165,110,.055)";
  for (let i = 0; i < 550; i++) {
    seed = (seed * 16807) % 2147483647; const gx = (seed / 2147483647) * W;
    seed = (seed * 16807) % 2147483647; g.fillRect(gx, L.horizon + (seed / 2147483647) * (H - L.horizon), 2, 1.5);
  }
  // Background Tribal Council central fire pit right in front of the pavilion
  const cf = L.councilFire;
  g.fillStyle = "#120c08"; g.beginPath(); g.ellipse(cf.x, cf.y + 4 * U, 28 * U, 7 * U, 0, 0, 7); g.fill();
  g.fillStyle = "#544a42"; g.strokeStyle = INK; g.lineWidth = 1;
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; g.beginPath(); g.ellipse(cf.x + Math.cos(a) * 23 * U, cf.y + 4 * U + Math.sin(a) * 5.2 * U, 4.2 * U, 2.5 * U, 0, 0, 7); g.fill(); g.stroke(); }
  // Standing Tribal torches flanking the arena and behind the benches
  for (const tc of L.torches) {
    const h = tc.baseY - tc.y, pw = 5.2 * U * tc.sc;
    g.fillStyle = "#412a18"; g.strokeStyle = INK; g.lineWidth = 1.2;
    g.fillRect(tc.x - pw / 2, tc.y, pw, h); g.strokeRect(tc.x - pw / 2, tc.y, pw, h);
    g.fillStyle = "#2b1b10"; g.beginPath(); g.roundRect(tc.x - pw * 1.2, tc.y - 6 * U * tc.sc, pw * 2.4, 13 * U * tc.sc, 2 * U); g.fill(); g.stroke();
  }
  // Your Survivor Fire-Making Station: rustic lashed wooden stand + weathered cast-iron fire bowl / wok
  const b = L.bowl;
  // Ground shadow beneath the raised station
  g.fillStyle = "rgba(0,0,0,.52)"; g.beginPath(); g.ellipse(b.x, b.y + b.ry + 36 * U, b.rx * 1.12, 20 * U, 0, 0, 7); g.fill();
  // Rustic timber stand legs & cross-beam supporting the cast-iron fire bowl
  g.fillStyle = "#4d321c"; g.strokeStyle = INK; g.lineWidth = 2;
  for (const dx of [-b.rx * 0.68, b.rx * 0.68]) {
    g.beginPath(); g.roundRect(b.x + dx - 8 * U, b.y + 12 * U, 16 * U, 46 * U, 3 * U); g.fill(); g.stroke();
  }
  g.fillStyle = "#5c3d22"; g.beginPath(); g.roundRect(b.x - b.rx * 0.8, b.y + 34 * U, b.rx * 1.6, 11 * U, 3 * U); g.fill(); g.stroke();
  // Cast-iron wok / metal fire basin outer bowl silhouette
  const metal = g.createLinearGradient(b.x - b.rx, b.y, b.x + b.rx, b.y + b.depth);
  metal.addColorStop(0, "#3a3634"); metal.addColorStop(0.5, "#262321"); metal.addColorStop(1, "#171413");
  g.fillStyle = metal; g.strokeStyle = INK; g.lineWidth = 2.2;
  g.beginPath();
  g.ellipse(b.x, b.y, b.rx, b.ry, 0, Math.PI, Math.PI * 2); // back rim
  g.lineTo(b.x + b.rx, b.y + 4 * U);
  g.quadraticCurveTo(b.x + b.rx * 0.72, b.y + b.ry + b.depth, b.x, b.y + b.ry + b.depth * 0.78);
  g.quadraticCurveTo(b.x - b.rx * 0.72, b.y + b.ry + b.depth, b.x - b.rx, b.y + 4 * U);
  g.closePath(); g.fill(); g.stroke();
  // Inside concave basin & dark ash bed
  const inside = g.createRadialGradient(b.x, b.y + 2 * U, 6 * U, b.x, b.y, b.rx);
  inside.addColorStop(0, "#1c1816"); inside.addColorStop(0.72, "#2c2826"); inside.addColorStop(1, "#45403d");
  g.fillStyle = inside; g.beginPath(); g.ellipse(b.x, b.y, b.rx - 5 * U, b.ry - 3 * U, 0, 0, Math.PI * 2); g.fill();
  // Back rim metallic sheen & iron side handles
  g.strokeStyle = "rgba(255,215,165,.22)"; g.lineWidth = 2;
  g.beginPath(); g.ellipse(b.x, b.y, b.rx - 2 * U, b.ry - 1.5 * U, 0, Math.PI * 1.08, Math.PI * 1.92); g.stroke();
  g.strokeStyle = "#4b4541"; g.lineWidth = 4 * U;
  for (const s of [-1, 1]) { g.beginPath(); g.arc(b.x + s * (b.rx + 4 * U), b.y + 6 * U, 9 * U, s > 0 ? -1.1 : 2.0, s > 0 ? 1.1 : 4.2); g.stroke(); }
  bg = c; return bg;
}
function drawTribalLights(t) {
  // Background Tribal Council fire + warm bounce on the tiki house
  const cf = L.councilFire, flk = 0.88 + 0.12 * Math.sin(t * 9.3) + 0.06 * Math.sin(t * 17.1);
  const cg = ctx.createRadialGradient(cf.x, cf.y - 6 * U, 0, cf.x, cf.y - 6 * U, 125 * U * flk);
  cg.addColorStop(0, "rgba(255,148,45,.42)"); cg.addColorStop(0.45, "rgba(235,95,25,.16)"); cg.addColorStop(1, "rgba(235,95,25,0)");
  ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(cf.x, cf.y - 6 * U, 125 * U * flk, 0, 7); ctx.fill();
  flame(cf.x, cf.y + 3 * U, 26 * U * flk, 24 * U, t * 1.15);
  // Flickering Tribal torches
  for (let i = 0; i < L.torches.length; i++) {
    const tc = L.torches[i], f1 = 0.86 + 0.14 * Math.sin(t * 10 + i * 2.1);
    const tg = ctx.createRadialGradient(tc.x, tc.y - 10 * U * tc.sc, 0, tc.x, tc.y - 10 * U * tc.sc, 48 * U * tc.sc * f1);
    tg.addColorStop(0, "rgba(255,155,50,.46)"); tg.addColorStop(1, "rgba(255,120,30,0)");
    ctx.fillStyle = tg; ctx.beginPath(); ctx.arc(tc.x, tc.y - 10 * U * tc.sc, 48 * U * tc.sc * f1, 0, 7); ctx.fill();
    flame(tc.x, tc.y - 5 * U * tc.sc, 21 * U * tc.sc * f1, 12.5 * U * tc.sc, t + i * 1.7);
  }
}
function drawBowlFront() { // front lip of the cast-iron wok drawn over the nest/teepee base for true depth
  const b = L.bowl;
  const glow = f.phase === "build" || f.phase === "won" ? Math.min(1, f.heat / ROPE_H) : f.phase === "blow" ? f.glow * 0.5 : 0;
  ctx.strokeStyle = INK; ctx.lineWidth = 6 * U;
  ctx.beginPath(); ctx.ellipse(b.x, b.y, b.rx - 1 * U, b.ry - 1 * U, 0, 0.08, Math.PI - 0.08); ctx.stroke();
  ctx.strokeStyle = glow > 0.1 ? `rgb(${75 + Math.round(95 * glow)},${64 + Math.round(45 * glow)},${58})` : "#4c4642";
  ctx.lineWidth = 3.2 * U;
  ctx.beginPath(); ctx.ellipse(b.x, b.y, b.rx - 1 * U, b.ry - 1 * U, 0, 0.1, Math.PI - 0.1); ctx.stroke();
}
function drawPostsAndRope(t) { // lashed Survivor bamboo/timber uprights, taut rope, and spring-up tribe flag!
  const y = L.ropeY, [a, b] = L.posts, base = L.bowl.y + L.bowl.ry + 32 * U, w = 14 * U;
  for (const x of [a, b]) {
    ctx.fillStyle = "#6c4b2b"; ctx.strokeStyle = INK; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(x - w / 2, y - 28 * U, w, base - y + 28 * U, 3 * U); ctx.fill(); ctx.stroke();
    // Bamboo node rings & warm firelight highlight
    ctx.strokeStyle = "rgba(25,15,8,.55)"; ctx.lineWidth = 1.6;
    for (let ny = y + 22 * U; ny < base - 10 * U; ny += 38 * U) { ctx.beginPath(); ctx.moveTo(x - w / 2, ny); ctx.lineTo(x + w / 2, ny); ctx.stroke(); }
    ctx.fillStyle = "rgba(255,185,105,.18)"; ctx.fillRect(x + (x < W / 2 ? 2 * U : -w / 2 + 2 * U), y - 24 * U, 2.5 * U, base - y + 20 * U);
    // Hemp rope lashing at rope height
    ctx.fillStyle = ROPE; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(x - w / 2 - 2 * U, y - 6 * U, w + 4 * U, 10 * U, 2 * U); ctx.fill(); ctx.stroke();
  }
  // Tribe flag on the right post: held down under tension until the rope burns through, then springs UP and waves!
  const cut = f.phase === "won", popU = cut ? clamp((performance.now() / 1000 - burst) / 0.55, 0, 1) : 0;
  const flagAng = cut ? -Math.PI * 0.48 + (1 - ease(popU)) * 2.15 : 1.18; // cocked downward → springs upright
  const poleLen = 58 * U, px = b, py = y - 16 * U;
  const tx = px + Math.cos(flagAng) * poleLen, ty = py + Math.sin(flagAng) * poleLen;
  ctx.strokeStyle = "#3a2514"; ctx.lineWidth = 4 * U; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(tx, ty); ctx.stroke();
  // Pennant cloth
  const wave = cut ? Math.sin(t * 9) * 4 * U : 0;
  const fdx = -Math.sin(flagAng), fdy = Math.cos(flagAng);
  const bx = px + Math.cos(flagAng) * (poleLen * 0.42), by = py + Math.sin(flagAng) * (poleLen * 0.42);
  ctx.fillStyle = "#c83828"; ctx.strokeStyle = INK; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(bx, by);
  ctx.lineTo((tx + bx) / 2 - fdx * 34 * U, (ty + by) / 2 - fdy * 34 * U + wave); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#f2c14e"; ctx.beginPath(); ctx.arc((tx + bx) / 2 - fdx * 11 * U, (ty + by) / 2 - fdy * 11 * U + wave * 0.3, 4 * U, 0, 7); ctx.fill();
  // Taut horizontal rope across the fire
  const sag = 6 * U, mid = (a + b) / 2, char = clamp(f.rope, 0, 1);
  if (!cut) {
    ctx.strokeStyle = INK; ctx.lineWidth = 6 * U; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(a, y); ctx.quadraticCurveTo(mid, y + 2 * sag, b, y); ctx.stroke();
    ctx.strokeStyle = ROPE; ctx.lineWidth = 4 * U; ctx.stroke();
    if (char > 0) {
      const g = ctx.createRadialGradient(mid, y + sag, 0, mid, y + sag, 12 * U + 42 * U * char);
      g.addColorStop(0, `rgba(22,12,5,${0.55 + 0.45 * char})`); g.addColorStop(1, "rgba(22,12,5,0)");
      ctx.strokeStyle = g; ctx.lineWidth = 5 * U; ctx.stroke();
    }
  } else {
    const u = clamp((performance.now() / 1000 - burst) / 1.2, 0, 1), len = (b - a) / 2;
    for (const [x, s] of [[a, 1], [b, -1]]) {
      const ang = ease(u) * 1.35 + Math.sin(u * 9) * 0.12 * (1 - u), ex = x + s * Math.cos(ang) * len, ey = y + Math.sin(ang) * len;
      ctx.strokeStyle = INK; ctx.lineWidth = 6 * U; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.strokeStyle = ROPE; ctx.lineWidth = 4 * U; ctx.stroke();
      ctx.fillStyle = "#ff9a3a"; ctx.beginPath(); ctx.arc(ex, ey, 3.2 * U * (1 - u * 0.7), 0, 7); ctx.fill();
    }
  }
}
function drawNest() {
  const n = L.nest, extra = f.hessian || 0;
  const rx = n.rx * (1 + extra * 0.06), ry = n.ry * (1 + extra * 0.08);
  ctx.fillStyle = "#6d4b28"; ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(n.x, n.y, rx, ry, 0, 0, 7); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = "rgba(195,148,88,.72)"; ctx.lineWidth = 1.2;
  for (let i = 0; i < 26 + extra * 10; i++) { const a = i * 2.4, r = (0.3 + ((i * 37) % 10) / 14) * rx; ctx.beginPath(); ctx.moveTo(n.x + Math.cos(a) * r * 0.4, n.y + Math.sin(a) * r * 0.25); ctx.quadraticCurveTo(n.x + Math.cos(a + 0.6) * r, n.y + Math.sin(a + 0.6) * r * 0.3 - (4 + extra * 2) * U, n.x + Math.cos(a + 1) * r, n.y + Math.sin(a + 1) * r * 0.28); ctx.stroke(); }
  ctx.fillStyle = "#3c2612"; ctx.beginPath(); ctx.ellipse(n.x, n.y - 1 * U, n.rx * 0.45, n.ry * 0.45, 0, 0, 7); ctx.fill();
  const k = Math.round(f.shavings * 90);
  for (let i = 0; i < k; i++) {
    const a = i * 2.39996, r = Math.sqrt((i + 0.5) / 90) * n.rx * 0.75;
    ctx.fillStyle = i % 3 ? "#f0eee6" : "#c6c3b9"; ctx.fillRect(n.x + Math.cos(a) * r - 1.5 * U, n.y + Math.sin(a) * r * 0.32 - 1 * U - (1 - r / n.rx) * 3 * U * f.shavings, 3 * U, 1.6 * U);
  }
}
function drawStick(st, x, y, ang, sc, lit) {
  const l = st.l * 116 * U * sc, th = THICK[st.d] * U * sc, burnt = st.life ? 1 - st.fuel / st.life : 0, warm = st.warm ?? 0;
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.fillRect(-l / 2, th / 2, l, 3 * U);
  const base = lit ? `rgb(${70 - 45 * burnt},${42 - 28 * burnt},${25 - 18 * burnt})` : warm > 0.1 ? "#6a4426" : ["", "#b28858", "#9d7446", "#866038", "#704d2c"][st.d];
  ctx.fillStyle = base; ctx.strokeStyle = INK; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.roundRect(-l / 2, -th / 2, l, th, th / 2); ctx.fill(); ctx.stroke();
  if (!lit) { ctx.strokeStyle = "rgba(30,18,8,.35)"; ctx.lineWidth = 1; for (let i = 1; i < 5; i++) { const xx = -l / 2 + (l * i) / 5 + ((st.d * i * 7) % 5); ctx.beginPath(); ctx.moveTo(xx, -th / 2 + 1); ctx.lineTo(xx + 5 * U, th / 2 - 1); ctx.stroke(); } }
  ctx.fillStyle = lit ? "#ff8a2a" : "#dfbf90"; ctx.beginPath(); ctx.ellipse(l / 2, 0, Math.max(1.5, th * 0.25), th / 2, 0, 0, 7); ctx.fill(); ctx.stroke();
  if (lit) { ctx.strokeStyle = `rgba(255,145,45,${0.55 + 0.3 * Math.sin(performance.now() / 120 + st.l * 9)})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(-l / 2, -th / 2, l, th, th / 2); ctx.stroke(); }
  ctx.restore();
}
function flame(cx, y0, h, w, t) { // three layered tongues, flickering
  if (h < 2) return;
  for (const [col, k, ph] of [["rgba(215,62,28,.9)", 1, 0], ["rgba(248,145,35,.94)", 0.74, 1.7], ["rgba(255,232,125,.97)", 0.45, 3.1]]) {
    const hh = h * k * (1 + 0.08 * Math.sin(t * 11 + ph)), ww = w * k, N = 12;
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(cx - ww / 2, y0);
    for (let i = 1; i <= N; i++) { const u = i / N, half = (ww / 2) * (1 - u) ** 0.7 * (1 + 0.18 * Math.sin(t * 13 + u * 9 + ph)); ctx.lineTo(cx - half + Math.sin(t * 6 + u * 5 + ph) * ww * 0.12 * u, y0 - hh * u); }
    for (let i = N - 1; i >= 0; i--) { const u = i / N, half = (ww / 2) * (1 - u) ** 0.7 * (1 + 0.18 * Math.sin(t * 12 + u * 8 + ph + 2)); ctx.lineTo(cx + half + Math.sin(t * 6 + u * 5 + ph) * ww * 0.12 * u, y0 - hh * u); }
    ctx.closePath(); ctx.fill();
  }
}
function drawFire(t) {
  const n = L.nest, reach = n.y - L.ropeY;
  const glowR = f.phase === "build" || f.phase === "won" ? 55 * U + 150 * U * Math.min(1, f.heat / ROPE_H) : f.phase === "blow" ? 26 * U + 45 * U * f.glow : 0;
  if (glowR) { // rich firelight wash on the dark tribal ground and stones
    const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, glowR * 1.7);
    g.addColorStop(0, `rgba(255,148,48,${f.phase === "blow" ? 0.3 + 0.35 * f.glow : 0.52})`); g.addColorStop(0.55, "rgba(235,95,25,.18)"); g.addColorStop(1, "rgba(235,95,25,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(n.x, n.y, glowR * 1.7, glowR * 0.78, 0, 0, 7); ctx.fill();
  }
  const active = items.filter((it) => it.onFire && it.gone == null).sort((a, b) => a.onFire.tier - b.onFire.tier);
  for (const it of active) if (it.onFire.back) drawStick(it.st, n.x + it.onFire.dx, n.y + it.onFire.dy, it.onFire.ang, 0.95, it.st.lit);
  if (f.phase === "blow") {
    const r = (5 + 15 * f.glow) * U, pulse = 0.75 + 0.25 * Math.sin(t * 7) + 0.4 * air01(airNow);
    const g = ctx.createRadialGradient(n.x, n.y - 2 * U, 0, n.x, n.y - 2 * U, r * 2.2);
    g.addColorStop(0, `rgba(255,235,150,${Math.min(1, 0.78 * pulse)})`); g.addColorStop(0.4, "rgba(255,120,30,.75)"); g.addColorStop(1, "rgba(200,50,20,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(n.x, n.y - 2 * U, r * 2.2, r * 1.1, 0, 0, 7); ctx.fill();
    if (f.glow > 0.6) flame(n.x, n.y - 2 * U, (f.glow - 0.6) * 65 * U, 20 * U, t);
    if (Math.random() < 0.16) particles.push({ k: "smoke", x: n.x + (Math.random() - 0.5) * 18 * U, y: n.y - 6 * U, vx: (Math.random() - 0.5) * 8, vy: -25 - 15 * Math.random(), t: 0 });
  }
  if (f.phase === "build" || f.phase === "won") {
    const stackLift = Math.min(28 * U, active.length * 4 * U);
    const h = Math.min(1.25, f.heat / ROPE_H) * reach + (f.phase === "won" ? 30 * U * Math.max(0, 1 - (t - burst) / 1.5) : 0);
    const fanTilt = f.overFan ? Math.sin(t * 48) * 10 * U : 0;
    flame(n.x + fanTilt, n.y - 2 * U - stackLift * 0.25, h, (36 + 72 * Math.min(1, f.heat / 12)) * U, t);
    const fanEmber = smallness(f.heat) * air01(airNow) * 0.28;
    if (Math.random() < Math.min(0.7, f.heat / 22 + fanEmber)) particles.push({ k: "ember", x: n.x + (Math.random() - 0.5) * 30 * U, y: n.y - h * 0.55, vx: (Math.random() - 0.5) * (f.overFan ? 90 : 32), vy: -62 - 62 * Math.random(), t: 0 });
    if (f.smother && Math.random() < 0.48) particles.push({ k: "smoke", x: n.x + (Math.random() - 0.5) * 30 * U, y: n.y - 12 * U - stackLift * 0.4, vx: (Math.random() - 0.5) * 12, vy: -30 - 20 * Math.random(), t: 0, thick: true });
  }
  // Front teepee sticks frame the base of the flame
  for (const it of active) if (!it.onFire.back) drawStick(it.st, n.x + it.onFire.dx, n.y + it.onFire.dy, it.onFire.ang, 0.95, it.st.lit);
}
function drawParticles(dt) {
  const n = L.nest, keep = [];
  for (const p of particles) {
    p.t += dt;
    if (p.k === "spark") {
      p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.t >= p.T) { if (p.land && f.phase === "spark" && phase === "play" && spark(f, p.q, Math.random())) enter("blow"); continue; }
      ctx.strokeStyle = p.land ? "#fff8c8" : "#ffcf6a"; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.022, p.y - p.vy * 0.022); ctx.stroke();
    } else if (p.k === "flake") {
      p.vy += 300 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.y > n.y - 2 * U) continue;
      ctx.fillStyle = "#f0eee6"; ctx.fillRect(p.x, p.y, 2.5 * U, 1.5 * U);
    } else {
      p.x += p.vx * dt; p.y += p.vy * dt;
      const life = p.k === "ember" ? 1.2 : 2.2;
      if (p.t > life) continue;
      const a = 1 - p.t / life;
      if (p.k === "ember") { ctx.fillStyle = `rgba(255,175,65,${a})`; ctx.fillRect(p.x, p.y, 2.5 * U, 2.5 * U); }
      else { ctx.fillStyle = `rgba(${p.thick ? "110,104,98" : "215,210,202"},${0.32 * a})`; ctx.beginPath(); ctx.arc(p.x, p.y, (4 + 14 * p.t) * U, 0, 7); ctx.fill(); }
    }
    keep.push(p);
  }
  particles = keep.length > 600 ? keep.slice(-600) : keep;
}
function drawTable() { // compact perspective wooden table directly in front of you — no TOOLS/WOOD divider
  const t = L.tray, ins = 14 * U, lip = 10 * U;
  ctx.fillStyle = "rgba(0,0,0,.5)";
  ctx.beginPath(); ctx.moveTo(ins + 2, t.top + 4); ctx.lineTo(W - ins - 2, t.top + 4); ctx.lineTo(W - 4, t.bot + 4); ctx.lineTo(4, t.bot + 4); ctx.closePath(); ctx.fill();
  // Table top surface (warm weathered tribal wood planks)
  const g = ctx.createLinearGradient(0, t.top, 0, t.bot);
  g.addColorStop(0, "#7c5636"); g.addColorStop(0.55, "#67462b"); g.addColorStop(1, "#533720");
  ctx.fillStyle = g; ctx.strokeStyle = INK; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(ins, t.top); ctx.lineTo(W - ins, t.top); ctx.lineTo(W - 6 * U, t.bot - lip); ctx.lineTo(6 * U, t.bot - lip); ctx.closePath(); ctx.fill(); ctx.stroke();
  // Plank seams & subtle firelight sheen along the far edge
  ctx.save(); ctx.clip();
  ctx.strokeStyle = "rgba(20,12,6,.38)"; ctx.lineWidth = 1.4;
  for (let i = 1; i < 4; i++) { const y = t.top + ((t.h - lip) * i) / 4; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  const sheen = f.phase === "build" ? 0.14 + 0.18 * Math.min(1, f.heat / ROPE_H) : f.phase === "blow" ? 0.12 : 0.08;
  const fg = ctx.createLinearGradient(0, t.top, 0, t.top + 28 * U);
  fg.addColorStop(0, `rgba(255,155,60,${sheen})`); fg.addColorStop(1, "rgba(255,155,60,0)");
  ctx.fillStyle = fg; ctx.fillRect(0, t.top, W, 28 * U);
  ctx.restore();
  // Front wooden edge/lip
  ctx.fillStyle = "#3f2816"; ctx.strokeStyle = INK; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(6 * U, t.bot - lip, W - 12 * U, lip, [0, 0, 6 * U, 6 * U]); ctx.fill(); ctx.stroke();
  if (f.phase === "blow" && motionSeen) drawFanIcon(W * 0.32, t.top + (t.h - lip) * 0.5, performance.now() / 1000);
}
function drawFanIcon(x, y, t) { // compact rocking phone cue on the small table during Blow
  const a = Math.sin(t * 6) * 0.35, k = air01(airNow);
  ctx.save(); ctx.translate(x - 36 * U, y);
  ctx.strokeStyle = "#fff3d1"; ctx.lineWidth = 1.8;
  for (let i = 0; i < 3; i++) { ctx.globalAlpha = 0.28 + 0.7 * k; ctx.beginPath(); ctx.arc(0, -24 * U, (9 + i * 6) * U, -2.2, -0.9); ctx.stroke(); }
  ctx.globalAlpha = 1; ctx.scale(1, Math.cos(a));
  ctx.fillStyle = "#ece6d6"; ctx.strokeStyle = INK; ctx.beginPath(); ctx.roundRect(-13 * U, -20 * U, 26 * U, 40 * U, 5 * U); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#2f6b3a"; ctx.fillRect(-9 * U, -15 * U, 18 * U, 30 * U);
  ctx.restore();
  ctx.font = `700 ${12 * U}px Futura, sans-serif`; ctx.fillStyle = "#fffbe6"; ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.strokeText("FAN GENTLY", x - 12 * U, y); ctx.fillText("FAN GENTLY", x - 12 * U, y);
}
function drawItem(it, now) {
  const age = now - it.born, out = it.gone != null ? 1 - clamp((now - it.gone) / 0.25, 0, 1) : 1, sc = ease(age / 0.32) * out;
  if (age < 0 || sc <= 0.01 || it.onFire) return;
  ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(it.ang); ctx.scale(sc, sc);
  if (it.held) { ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = 10; ctx.shadowOffsetY = 7; }
  const [w, h] = size(it); ctx.strokeStyle = INK; ctx.lineWidth = 1.6;
  if (it.kind === "block") { // Survivor magnesium block with embedded dark flint spine along its top edge
    if (it.placed) { // grounded contact shadow directly onto the husk/log rim
      ctx.fillStyle = "rgba(0,0,0,.42)"; ctx.beginPath(); ctx.ellipse(0, h * 0.56, w * 0.54, 6 * U, 0, 0, 7); ctx.fill();
    }
    const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2); g.addColorStop(0, "#e2e4e6"); g.addColorStop(1, "#9ea3a8");
    ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, 4 * U); ctx.fill(); ctx.stroke(); ctx.shadowColor = "transparent";
    // Dark flint strip inset along top edge
    ctx.fillStyle = "#2d3035"; ctx.beginPath(); ctx.roundRect(-w / 2 + 2, -h / 2 + 1, w - 4, 5.5 * U, 2 * U); ctx.fill();
    ctx.fillStyle = "#5c6268"; ctx.font = `700 ${11 * U}px Futura, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("Mg", 0, 3 * U);
  } else if (it.kind === "flint") { // same magnesium block flipped to its dark flint spine, angled into the husk
    ctx.fillStyle = "#b8bec4"; ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, 4 * U); ctx.fill(); ctx.stroke(); ctx.shadowColor = "transparent";
    // Prominent dark flint strike spine facing upward (−y)
    ctx.fillStyle = "#26292e"; ctx.beginPath(); ctx.roundRect(-w / 2 + 2, -h / 2, w - 4, h * 0.44, 3 * U); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,.32)"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(-w / 2 + 6, -h / 2 + 3); ctx.lineTo(w / 2 - 6, -h / 2 + 3); ctx.stroke();
    // Leather lanyard loop at top grip end (−x)
    ctx.strokeStyle = "#8a5a32"; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(-w / 2 - 4 * U, 0, 6 * U, 1.1, 5.2); ctx.stroke();
  } else if (it.kind === "machete") { // Survivor machete: wrapped grip left, broad curved steel blade right
    ctx.fillStyle = "#5c3b20"; ctx.beginPath(); ctx.roundRect(-w / 2, -h * 0.4, w * 0.34, h * 0.8, 5 * U); ctx.fill(); ctx.stroke(); ctx.shadowColor = "transparent";
    ctx.strokeStyle = "rgba(20,12,6,.45)"; ctx.lineWidth = 1.2;
    for (let i = 1; i <= 3; i++) { const rx = -w / 2 + (w * 0.34 * i) / 4; ctx.beginPath(); ctx.moveTo(rx, -h * 0.36); ctx.lineTo(rx, h * 0.36); ctx.stroke(); }
    const bg2 = ctx.createLinearGradient(0, -h / 2, 0, h / 2); bg2.addColorStop(0, "#dde2e7"); bg2.addColorStop(1, "#9aa2ab");
    ctx.fillStyle = bg2; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-w / 2 + w * 0.34, -h * 0.32);
    ctx.lineTo(w / 2 - 12 * U, -h * 0.46);
    ctx.quadraticCurveTo(w / 2 + 2 * U, -h * 0.25, w / 2, h * 0.22);
    ctx.lineTo(w / 2 - 16 * U, h * 0.44);
    ctx.lineTo(-w / 2 + w * 0.34, h * 0.36);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(-w / 2 + w * 0.38, -h * 0.22); ctx.lineTo(w / 2 - 14 * U, -h * 0.32); ctx.stroke();
  } else if (it.kind === "hessian") { // frayed golden-tan hessian / burlap tinder tuft
    ctx.fillStyle = "rgba(0,0,0,.32)"; ctx.beginPath(); ctx.ellipse(0, h * 0.42, w * 0.46, 5 * U, 0, 0, 7); ctx.fill();
    ctx.shadowColor = "transparent";
    // Loose frayed golden-straw fibers radiating out
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2, rx = w * (0.44 + (i % 3) * 0.06), ry = h * (0.42 + ((i + 1) % 3) * 0.08);
      ctx.strokeStyle = i % 2 ? "#d6b070" : "#b38748"; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * w * 0.14, Math.sin(a) * h * 0.14); ctx.lineTo(Math.cos(a) * rx, Math.sin(a) * ry); ctx.stroke();
    }
    // Woven hessian core tuft
    ctx.fillStyle = "#c49a5c"; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.ellipse(0, 0, w * 0.34, h * 0.36, -0.08, 0, 7); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = "rgba(75,48,20,.45)"; ctx.lineWidth = 1;
    for (let dx = -16; dx <= 16; dx += 6) { ctx.beginPath(); ctx.moveTo(dx * U, -h * 0.26); ctx.lineTo(dx * U, h * 0.26); ctx.stroke(); }
    for (let dy = -8; dy <= 8; dy += 5) { ctx.beginPath(); ctx.moveTo(-w * 0.26, dy * U); ctx.lineTo(w * 0.26, dy * U); ctx.stroke(); }
    ctx.font = `700 ${9 * U}px Futura, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = "#fffbe6"; ctx.strokeStyle = INK; ctx.lineWidth = 2.6;
    ctx.strokeText("HESSIAN", 0, h * 0.62); ctx.fillText("HESSIAN", 0, h * 0.62);
  } else drawStick(it.st, 0, 0, 0, 1, false);
  ctx.restore();
}
function nextTool() { // pulse the item to grab right now
  const k = f.phase === "shave" ? (items.some((o) => o.kind === "block" && o.placed && o.gone == null) ? "machete" : "block")
    : f.phase === "spark" ? "machete" : null;
  return items.find((o) => o.kind === k && o.gone == null && !o.held);
}
function drawTarget() { // dashed placement outline while dragging the magnesium block to the nest
  const it = held?.it;
  if (!it || it.kind !== "block") return;
  ctx.save(); ctx.translate(L.block.x, L.block.y); ctx.rotate(L.block.ang);
  ctx.setLineDash([6, 5]); ctx.strokeStyle = "rgba(255,245,210,.9)"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(-L.block.w / 2, -L.block.h / 2, L.block.w, L.block.h, 4 * U); ctx.stroke();
  ctx.restore();
}
function drawMeter() { // one bar between your fire station and the small table
  const y = L.meterY, x = W * 0.29, w = W * 0.63, h = 12 * U;
  let label = "", fill = 0, mark = null;
  if (f.phase === "shave") { label = "SHAVINGS"; fill = f.shavings; mark = SHAVE_MIN; }
  else if (f.phase === "blow") { label = "EMBER"; fill = f.glow; }
  else if (f.phase === "build" || f.phase === "won") { label = "FIRE"; fill = Math.min(1, f.heat / ROPE_H); }
  ctx.font = `700 ${11.5 * U}px Futura, sans-serif`; ctx.textAlign = "right"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  const text = f.phase === "spark" ? "SPEED" : label;
  ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeText(text, x - 8 * U, y); ctx.fillStyle = "#fffbe6"; ctx.fillText(text, x - 8 * U, y);
  ctx.fillStyle = "rgba(18,13,9,.72)"; ctx.strokeStyle = "#5c4a38"; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.roundRect(x, y - h / 2, w, h, h / 2); ctx.fill(); ctx.stroke();
  if (f.phase === "spark") {
    const pos = (v) => clamp(Math.log(v / 1) / Math.log(15), 0, 1) * w;
    const pSlow = pos(V_SLOW), pFast = pos(V_FAST), pMid = (pSlow + pFast) / 2;
    ctx.fillStyle = "#7a7268"; ctx.fillRect(x + 2, y - h / 2 + 2, pSlow - 2, h - 4);
    ctx.fillStyle = "#488c43"; ctx.fillRect(x + pSlow, y - h / 2 + 2, pFast - pSlow, h - 4);
    ctx.fillStyle = "#6ec85e"; ctx.fillRect(x + pMid - (pFast - pSlow) * 0.22, y - h / 2 + 2, (pFast - pSlow) * 0.44, h - 4);
    ctx.fillStyle = "#c8372d"; ctx.fillRect(x + pFast, y - h / 2 + 2, w - pFast - 2, h - 4);
    ctx.fillStyle = "rgba(255,251,230,.9)"; ctx.fillRect(x + pMid - 1, y - h / 2 - 2, 2, 4); ctx.fillRect(x + pMid - 1, y + h / 2 - 2, 2, 4);
    ctx.font = `600 ${9 * U}px Futura, sans-serif`; ctx.textAlign = "center"; ctx.fillStyle = "#fffbe6";
    ctx.fillText("SLOW", x + pSlow / 2, y + 1); ctx.fillText("GOOD", x + pMid, y + 1); ctx.fillText("FAST", x + (pFast + w) / 2, y + 1);
    const v = stroke ? held.v : lastSpeed;
    if (v != null) { const px = x + pos(Math.max(1, v)); ctx.fillStyle = "#fffbe6"; ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(px, y - h / 2 - 1); ctx.lineTo(px - 6 * U, y - h / 2 - 9 * U); ctx.lineTo(px + 6 * U, y - h / 2 - 9 * U); ctx.closePath(); ctx.fill(); ctx.stroke(); }
    return;
  }
  const col = f.phase === "shave" ? "#e8e6df" : f.phase === "blow" ? "#ff9a3a" : f.overFan ? "#e04832" : f.smother ? "#8a8278" : "#f4a43a";
  if (fill > 0.01) { ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(x + 2, y - h / 2 + 2, Math.max(h - 4, (w - 4) * fill), h - 4, (h - 4) / 2); ctx.fill(); }
  if (mark != null) { ctx.fillStyle = "#fffbe6"; ctx.fillRect(x + w * mark - 1, y - h / 2 - 3, 2, h + 6); }
  if (f.phase === "build" || f.phase === "won") { ctx.font = `600 ${10 * U}px Futura, sans-serif`; ctx.textAlign = "right"; ctx.fillStyle = "#fffbe6"; ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeText("ROPE", x + w - 4 * U, y - h - 2 * U); ctx.fillText("ROPE", x + w - 4 * U, y - h - 2 * U); }
}
function drawMsg(now) {
  if (!msg) return;
  const u = now - msg.at, a = clamp(Math.min(u / 0.1, (1.3 - u) / 0.3), 0, 1);
  if (a <= 0) return;
  ctx.globalAlpha = a; ctx.font = `700 ${21 * U * (0.8 + 0.2 * Math.min(1, u / 0.1))}px Futura, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.strokeText(msg.text, msg.x, msg.y - u * 12); ctx.fillStyle = msg.color; ctx.fillText(msg.text, msg.x, msg.y - u * 12);
  ctx.globalAlpha = 1;
}
let frameDt = 0;
function draw() {
  const now = performance.now() / 1000;
  ctx.drawImage(tribalBg(), 0, 0, W, H);
  drawTribalLights(now);
  drawNest(); drawFire(now); drawBowlFront(); drawPostsAndRope(now);
  for (const it of items) if (it.placed && !it.held) drawItem(it, now);
  drawParticles(frameDt);
  drawTable(); drawMeter();
  const nt = phase === "play" && !held && nextTool();
  if (nt && now > nt.born + 0.35) { const p = 0.5 + 0.5 * Math.sin(now * 5), [w, h] = size(nt); ctx.save(); ctx.translate(nt.x, nt.y); ctx.rotate(nt.ang); ctx.strokeStyle = `rgba(255,205,75,${0.55 + 0.45 * p})`; ctx.lineWidth = 2.8; ctx.beginPath(); ctx.roundRect(-w / 2 - 7 - 3 * p, -h / 2 - 7 - 3 * p, w + 14 + 6 * p, h + 14 + 6 * p, 8); ctx.stroke(); ctx.restore(); }
  drawTarget();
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
    const showBlow = DEBUG && !motionSeen && (f.phase === "blow" || (f.phase === "build" && smallness(f.heat) > 0.12));
    show("blow", showBlow);
    $("blow").classList.toggle("corner", f.phase === "build");
    const tSec = performance.now() / 1000;
    const fanScale = f.phase === "blow" ? 1 : f.phase === "build" ? smallness(f.heat) * 0.85 : 0;
    const fanSpd = fakeAir != null ? fakeAir : keyBlow ? AIR_KEY * Math.pow(Math.abs(Math.sin(tSec * Math.PI * 1.45)), 1.35) : fan.inst(tSec);
    sfx.fan(fanSpd, fanScale);
  } else if (phase === "intro") {
    sfx.fan(0, 0);
  }
  draw();
  requestAnimationFrame(frame);
}

// ---- start: phones only. iOS asks for motion access on a tap; no motion events at all means no sensor. ----
const phone = matchMedia("(pointer: coarse)").matches && "DeviceMotionEvent" in window;
function noGo(text) { $("how").textContent = text; document.querySelector(".flat").style.display = "none"; $("hint").textContent = ""; $("go").classList.add("hidden"); }
async function wake() { try { await navigator.wakeLock?.request("screen"); } catch {} }
document.addEventListener("visibilitychange", () => {
  const now = performance.now();
  if (document.visibilityState === "hidden") {
    if (phase === "play" && !hiddenAt) { if (ACTION) report(); hiddenAt = now; }
    return;
  }
  if (hiddenAt) { runStart += now - hiddenAt; hiddenAt = 0; }
  if (phase !== "intro") { wake(); sfx.unlock(); }
});
addEventListener("touchend", () => sfx.unlock(), { passive: true });
if (!phone && !DEBUG) noGo("Fire Making needs a phone: you fan your phone to blow the ember into a flame. Open this page on your phone to play.");
$("go").onclick = async () => {
  sfx.unlock();
  if (!DEBUG) {
    let answer = "";
    try { answer = await window.DeviceMotionEvent?.requestPermission?.(); } catch { answer = "denied"; }
    sfx.unlock(); // iOS permission modal can interrupt AudioContext; resume once dismissed
    if (answer === "denied") return noGo("Fire Making needs motion access. On iPhone: Settings → Apps → Safari → Advanced → Website Data, delete this site, then reopen the game and tap Allow.");
    const t = performance.now();
    while (!motionSeen && performance.now() - t < 1500) await new Promise((r) => setTimeout(r, 50));
    if (!motionSeen) return noGo("No motion readings. Fire Making needs a phone with motion access allowed.");
  }
  screen.orientation?.lock?.("portrait").catch(() => {});
  wake(); show("intro", false); show("tip", true);
  ACTION ? startScored() : restart();
};
for (const id of ["again", "restart"]) $(id).onclick = () => { sfx.unlock(); restart(); };
if (ACTION) {
  show("restart", false);
  const ep = DATA.episode ? `Episode ${DATA.episode} · ` : "";
  $("eyebrow").textContent = `${ep}Season challenge · Scored`;
  if ($("modePill")) $("modePill").textContent = "Season · Scored";
  if ($("leaveLink")) $("leaveLink").href = ACTION;
  $("again").textContent = "See results";
  $("again").onclick = () => location.reload();
  if (!phone && !DEBUG) { /* noGo already replaced the intro card */ }
  else $("hint").textContent = RESUME
    ? `Your run is saved: you'll pick up at the start of ${NAMES[["shave", "shave", "spark", "blow", "build"][Math.min(4, Math.max(1, +DATA.stage || 1))]]} with your fire-outs, and the clock only counts time you're playing.`
    : "Scored, one run, no practice: the clock runs while you play, from Let's go until the rope burns through. If you leave, you'll pick up where you left off.";
} else {
  $("eyebrow").textContent = "Free play · For fun";
  if ($("modePill")) $("modePill").textContent = "Free play · For fun";
  if (phone || DEBUG) $("hint").textContent = "Free play (not scored): random stick mix every run. Your personal best is saved separately from season scores.";
}
$("next").onclick = () => { sfx.unlock(); toSpark(); };
$("sound").onclick = () => {
  sfx.unlock();
  const m = sfx.toggle();
  $("sound").textContent = m ? "Muted" : "SFX";
  $("sound").classList.toggle("muted", m);
  $("sound").setAttribute("aria-pressed", String(!m));
};
if (DEBUG) window.__fm = { // tests and screenshots: the state, and shortcuts into any step
  state: () => ({ phase, fire: f.phase, t: f.t, shavings: f.shavings, glow: f.glow, hessian: f.hessian, heat: f.heat, rope: f.rope, outs: f.outs, sticks: f.sticks.length, tray: f.tray.length, smother: f.smother, overFan: f.overFan, tip, held: !!held, items: items.filter((it) => it.gone == null).map((it) => ({ kind: it.kind, x: it.x, y: it.y, placed: it.placed, onFire: !!it.onFire })) }),
  layout: () => L, air: (v) => { fakeAir = v; }, set: (o) => Object.assign(f, o), enter: (p) => { f.phase = p; if (p === "blow" && !f.glow) f.glow = EMBER0; if (p === "build" && !f.heat) f.heat = HEAT0; enter(p); },
  feed: (d) => { const st = f.tray.find((s) => s.d === d) ?? f.tray[0]; const it = items.find((o) => o.st === st); if (!st || !it) return false; addStick(f, st); it.onFire = placeOnTeepee(st); return true; },
};
resize(); hud(); requestAnimationFrame(frame);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
}
