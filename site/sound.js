/* Sound handling shared by every page: 4x resampling for the circuit solver, a simple
   speaker-style filter, and loudness measurement. Runs on the page, in workers, and in Node. */
(function (root) {
  const RATE = 48000, OVER = 4;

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

  const api = { RATE, OVER, speaker, loudness, up, down };
  if (typeof module !== "undefined") module.exports = api; else root.Sound = api;
})(typeof self !== "undefined" ? self : this);
