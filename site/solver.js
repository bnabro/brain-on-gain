/* Solves the clipping stage and tone control, sample by sample, for any part values.
   Runs in a web worker on the site and in Node for the tests.
   The tests compare it with ngspice, so change it with care. */
(function (root) {
  const RATE = 48000, OVER = 4, VT = 0.02585;
  const RAIL = 3.17; // volts the op amp can swing either way on a 9 V battery

  // Same numbers as circuits/parts.lib. "series" is how many diodes sit in a row in that direction.
  const DIODES = {
    none: null,
    si: { is: 2.52e-9, n: 1.752, cj: 8e-12, up: 1, down: 1 },
    ge: { is: 2e-7, n: 1.3, cj: 2e-12, up: 1, down: 1 },
    led: { is: 1e-18, n: 1.9, cj: 50e-12, up: 1, down: 1 },
    uneven: { is: 2.52e-9, n: 1.752, cj: 6e-12, up: 2, down: 1 },
  };

  const STOCK = { input: 0.3, amp: true, rf: 301e3, rg: 4700, cg: 47e-9, cf: 51e-12, diodes: "si", tone: 0.5 };

  // 4x upsampling and downsampling with one windowed-sinc filter.
  const TAPS = 32 * OVER + 1, FIR = new Float64Array(TAPS);
  for (let i = 0, sum = 0; i < TAPS; i++) {
    const x = i - (TAPS - 1) / 2, fc = 0.46 / OVER;
    const sinc = x ? Math.sin(2 * Math.PI * fc * x) / (Math.PI * x) : 2 * fc;
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (TAPS - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (TAPS - 1));
    sum += FIR[i] = sinc * w;
    if (i === TAPS - 1) for (let k = 0; k < TAPS; k++) FIR[k] /= sum;
  }
  const HALF = (TAPS - 1) / 2;
  function up(x) {
    const y = new Float64Array(x.length * OVER);
    for (let n = 0; n < y.length; n++) {
      let s = 0;
      for (let m = Math.ceil((n - HALF) / OVER), end = Math.floor((n + HALF) / OVER); m <= end; m++)
        if (m >= 0 && m < x.length) s += x[m] * FIR[n - m * OVER + HALF];
      y[n] = s * OVER;
    }
    return y;
  }
  function down(y) {
    const x = new Float32Array(Math.floor(y.length / OVER));
    for (let n = 0; n < x.length; n++) {
      let s = 0;
      const c = n * OVER, a = Math.max(0, c - HALF), b = Math.min(y.length - 1, c + HALF);
      for (let m = a; m <= b; m++) s += y[m] * FIR[c - m + HALF];
      x[n] = s;
    }
    return x;
  }

  /* p.amp false: a plain wire. p.cg null: that capacitor replaced by a wire.
     p.cf null: not fitted. p.tone null: no tone stage, else 0 dark to 1 bright. */
  function solve(dry, p) {
    const vin = up(dry), N = vin.length, h = 1 / (RATE * OVER);
    if (!p.amp) return { stage: Float32Array.from(dry), out: Float32Array.from(dry) };
    const stage = new Float64Array(N), out = new Float64Array(N);
    const d = DIODES[p.diodes];
    const cf = (p.cf || 1e-12) + (d ? d.cj : 0), gc = cf / h, gf = 1 / p.rf;
    const rin = p.rg + (p.cg ? h / p.cg : 0), kg = p.cg ? h / p.cg : 0;
    const au = d ? 1 / (d.up * d.n * VT) : 0, ad = d ? 1 / (d.down * d.n * VT) : 0, is = d ? d.is : 0;
    const hp = Math.exp(-h / (1e-6 * 1e4)); // input coupling: 1 uF into 10k
    const K = h * 2 * Math.PI * 3e6; // the op amp is fast, not instant: 3 MHz gain-bandwidth
    const block = Math.exp(-h / (1e-6 * 1e5)); // output coupling: 1 uF into 100k
    let hx = 0, hy = 0, vo = 0, vc = 0, vd = 0, p2 = 0, c6 = 0, ox = 0, oy = 0;

    const toned = p.tone != null, turn = toned ? 1 - p.tone : 0;
    const g1 = 1 / (20e3 * (1 - turn) + 1), g2 = 1 / (20e3 * turn + 1), g9 = 1 / 220, gw = g1 + g2 + g9;

    // Feedback current for a voltage across the loop: Newton's method, with limited steps.
    const loop = (v0, target, extra) => {
      let v = v0;
      for (let k = 0; k < 60; k++) {
        const eu = d ? Math.exp(Math.min(v * au, 80)) : 0, ed = d ? Math.exp(Math.min(-v * ad, 80)) : 0;
        const f = gc * (v - v0) + v * gf + is * (eu - ed) + extra * v - target;
        const s = gc + gf + extra + is * (eu * au + ed * ad);
        let dv = f / s;
        if (d) dv = Math.max(-0.1, Math.min(0.1, dv));
        v -= dv;
        if (Math.abs(dv) < 1e-7) break;
      }
      return v;
    };

    for (let i = 0; i < N; i++) {
      hy = hp * (hy + vin[i] - hx); hx = vin[i];
      const a = (vo + K * hy) / (1 + K), extra = 1 / (rin * (1 + K));
      let v = loop(vd, (a - vc) / rin, extra), o = a + (K / (1 + K)) * v;
      if (o > RAIL || o < -RAIL) { // out of battery: the op amp can't hold its inputs equal any more
        o = o > 0 ? RAIL : -RAIL;
        v = loop(vd, (o - vc) / rin, 1 / rin);
      }
      const ig = (o - v - vc) / rin;
      vo = o; vd = v; vc += kg * ig; stage[i] = o;
      if (toned) {
        // implicit step of the fixed low-pass (1k, 0.22 uF) and the tone control
        const kc = h / 220e-9, a9 = kc * g9;
        const wp = (g1 + g2) / (gw - g9 * a9 / (1 + a9)), wc = g9 / (1 + a9) / (gw - g9 * a9 / (1 + a9));
        const w0 = wc * c6;
        p2 = (p2 + kc * (o / 1000 + g1 * w0)) / (1 + kc * (1 / 1000 + 1 / 10000 + g1 * (1 - wp)));
        const w = wp * p2 + w0;
        c6 = (c6 + a9 * w) / (1 + a9);
        o = p2 + 1000 * g2 * (p2 - w);
      }
      oy = block * (oy + o - ox); ox = o; out[i] = oy;
    }
    return { stage: down(stage), out: down(out) };
  }

  // How much the circuit boosts a quiet note of frequency f (no clipping).
  function gain(p, f) {
    if (!p.amp) return 1;
    const w = 2 * Math.PI * f, d = DIODES[p.diodes];
    const gd = 1 / p.rf + (d ? d.is * (1 / (d.up * d.n * VT) + 1 / (d.down * d.n * VT)) : 0);
    const b = w * ((p.cf || 1e-12) + (d ? d.cj : 0)), m = gd * gd + b * b;
    const fr = gd / m, fi = -b / m, zr = p.rg, zi = p.cg ? -1 / (w * p.cg) : 0, q = zr * zr + zi * zi;
    return Math.hypot(1 + (fr * zr + fi * zi) / q, (fi * zr - fr * zi) / q);
  }

  // ---- listening chain: simple speaker-style EQ, then loudness matching ----
  function biquad(x, b0, b1, b2, a1, a2) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = x[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y;
    }
  }
  function rbj(x, type, f, q, db) {
    const w = (2 * Math.PI * f) / RATE, c = Math.cos(w), al = Math.sin(w) / 2 / q, A = Math.pow(10, (db || 0) / 40);
    let b, a;
    if (type === "lp") { b = [(1 - c) / 2, 1 - c, (1 - c) / 2]; a = [1 + al, -2 * c, 1 - al]; }
    else if (type === "hp") { b = [(1 + c) / 2, -1 - c, (1 + c) / 2]; a = [1 + al, -2 * c, 1 - al]; }
    else { b = [1 + al * A, -2 * c, 1 - al * A]; a = [1 + al / A, -2 * c, 1 - al / A]; }
    biquad(x, b[0] / a[0], b[1] / a[0], b[2] / a[0], a[1] / a[0], a[2] / a[0]);
  }
  function speaker(volts) {
    const x = Float64Array.from(volts);
    rbj(x, "hp", 80, 0.7071); rbj(x, "bell", 110, 1, 3); rbj(x, "bell", 450, 0.8, -3); rbj(x, "bell", 2600, 1, 5);
    rbj(x, "lp", 4800, 0.5412); rbj(x, "lp", 4800, 1.3066);
    const fade = 480, tail = 4800, n = x.length;
    for (let i = 0; i < fade; i++) x[i] *= i / fade;
    for (let i = 0; i < tail; i++) x[n - 1 - i] *= i / tail;
    return x;
  }
  function loudness(x) { // LUFS (ITU-R BS.1770), 48 kHz mono
    const y = Float64Array.from(x), n = 0.4 * RATE, p = [];
    biquad(y, 1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585);
    biquad(y, 1, -2, 1, -1.99004745483398, 0.99007225036621);
    for (let i = 0; i + n < y.length; i += n / 4) {
      let s = 0;
      for (let k = i; k < i + n; k++) s += y[k] * y[k];
      p.push(s / n + 1e-12);
    }
    const db = (v) => -0.691 + 10 * Math.log10(v), mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    const loud = p.filter((v) => db(v) > -70);
    if (!loud.length) return -70;
    const gate = db(mean(loud)) - 10;
    return db(mean(loud.filter((v) => db(v) > gate)));
  }

  const api = { RATE, OVER, RAIL, DIODES, STOCK, solve, gain, speaker, loudness, up, down };
  if (typeof module !== "undefined") module.exports = api; else root.Solver = api;
})(typeof self !== "undefined" ? self : this);
