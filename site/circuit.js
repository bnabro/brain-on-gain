/* Solves any circuit described by a circuit.yaml file (sent here as JSON by build.py).
   Settings: a part's id sets its value, or a knob's position from 0 to 1. "<knob>.track" sets a knob's track.
   Works for resistors, capacitors, knobs (pots), batteries, fixed sources, one input and op amps.
   Diodes come next.

   This is nodal analysis, the same method ngspice uses: write one equation per point in the
   circuit saying the currents into it add up to zero, then solve them all together.
   The tests compare the results with ngspice, so change it with care. */
(function (root) {
  const GROUND = "gnd", SMALLEST_OHMS = 1;

  // Turn the parts into the simplest pieces: resistors, capacitors, voltage sources, and
  // "a current that depends on another voltage" (how an op amp is modelled).
  function pieces(doc, settings) {
    const v = (id) => (settings && id in settings ? settings[id] : doc.parts[id].kind === "pot" ? doc.parts[id].position : doc.parts[id].value);
    const R = [], C = [], V = [], G = [];
    let input = null;
    for (const [id, p] of Object.entries(doc.parts)) {
      const [a, b, c] = Array.isArray(p.pins) ? p.pins : [];
      if (p.kind === "resistor") R.push([a, b, v(id), id]);
      else if (p.kind === "capacitor") C.push([a, b, v(id), id]);
      else if (p.kind === "battery" || p.kind === "source") V.push([a, b, v(id), id]);
      else if (p.kind === "input") { input = V.length; V.push([a, b, 0, id]); }
      else if (p.kind === "pot") { // a knob is two resistors that always add up to the track
        const pos = v(id), track = settings && settings[id + ".track"] || p.value;
        R.push([a, b, Math.max(track * pos, SMALLEST_OHMS), id + " (first half)"]);
        R.push([b, c, Math.max(track * (1 - pos), SMALLEST_OHMS), id + " (second half)"]);
      } else if (p.kind === "opamp") { // same model as engine/circuit.py writes for ngspice
        const m = p.model, pin = p.pins, x = id + ".x";
        R.push([pin.plus, pin.minus, m.rin, id + " input"]);
        G.push([GROUND, x, pin.plus, pin.minus, m.gm]);   // current into x, set by the input difference
        R.push([x, GROUND, m.rp, id + " gain"]);
        C.push([x, GROUND, m.cc, id + " speed"]);
        G.push([GROUND, pin.out, x, GROUND, 1 / m.ro]);   // output buffer copies x, through the output resistor
        R.push([pin.out, GROUND, m.ro, id + " output"]);
      } else throw Error(`${id}: the browser can't solve a ${p.kind} yet`);
    }
    const names = [...new Set([...R, ...C, ...V].flatMap((e) => [e[0], e[1]]).concat(G.flatMap((g) => g.slice(0, 4))))].filter((n) => n !== GROUND);
    const at = Object.fromEntries(names.map((n, i) => [n, i]));
    return { R, C, V, G, input, names, at, size: names.length + V.length };
  }

  // Build the equations. `cap(c)` is what a capacitor looks like at this moment (a conductance).
  function matrix(net, cap, complex) {
    const n = net.size, re = new Float64Array(n * n), im = complex ? new Float64Array(n * n) : null;
    const i = (name) => (name === GROUND ? -1 : net.at[name]);
    const add = (r, c, x, y) => { if (r < 0 || c < 0) return; re[r * n + c] += x; if (im && y) im[r * n + c] += y; };
    const two = (a, b, x, y) => { add(a, a, x, y); add(b, b, x, y); add(a, b, -x, -y); add(b, a, -x, -y); };
    for (const [a, b, ohms] of net.R) two(i(a), i(b), 1 / ohms, 0);
    for (const c of net.C) { const [x, y] = cap(c[2]); two(i(c[0]), i(c[1]), x, y); }
    for (const [from, to, p, m, g] of net.G) { // current g*(Vp - Vm) flows out of `from` and into `to`
      add(i(to), i(p), -g); add(i(to), i(m), g); add(i(from), i(p), g); add(i(from), i(m), -g);
    }
    net.V.forEach(([a, b], k) => { const row = net.names.length + k; add(i(a), row, 1); add(row, i(a), 1); add(i(b), row, -1); add(row, i(b), -1); });
    return { n, re, im };
  }

  // Solve once, then reuse the factors for every sample (the circuit doesn't change between them).
  function factor({ n, re }) {
    const a = Float64Array.from(re), perm = new Int32Array(n);
    for (let k = 0; k < n; k++) {
      let p = k;
      for (let r = k + 1; r < n; r++) if (Math.abs(a[r * n + k]) > Math.abs(a[p * n + k])) p = r;
      if (Math.abs(a[p * n + k]) < 1e-300) throw Error("the circuit has a point with no path to ground");
      perm[k] = p;
      if (p !== k) for (let c = 0; c < n; c++) { const t = a[k * n + c]; a[k * n + c] = a[p * n + c]; a[p * n + c] = t; }
      for (let r = k + 1; r < n; r++) {
        const f = (a[r * n + k] /= a[k * n + k]);
        if (f) for (let c = k + 1; c < n; c++) a[r * n + c] -= f * a[k * n + c];
      }
    }
    return (b) => {
      for (let k = 0; k < n; k++) { const p = perm[k]; if (p !== k) { const t = b[k]; b[k] = b[p]; b[p] = t; } }
      for (let r = 1; r < n; r++) { let s = b[r]; for (let c = 0; c < r; c++) s -= a[r * n + c] * b[c]; b[r] = s; }
      for (let r = n - 1; r >= 0; r--) { let s = b[r]; for (let c = r + 1; c < n; c++) s -= a[r * n + c] * b[c]; b[r] = s / a[r * n + r]; }
      return b;
    };
  }

  function sources(net, b, inputVolts) {
    net.V.forEach(([, , volts], k) => { b[net.names.length + k] = k === net.input ? inputVolts : volts; });
  }

  // How much the circuit lets through at each frequency, for a small signal at the input.
  function response(doc, settings, freqs) {
    const net = pieces(doc, settings), out = net.at[doc.output];
    return freqs.map((f) => {
      const w = 2 * Math.PI * f, { n, re, im } = matrix(net, (c) => [0, w * c], true);
      // complex elimination with partial pivoting
      const br = new Float64Array(n), bi = new Float64Array(n);
      br[net.names.length + net.input] = 1;
      for (let k = 0; k < n; k++) {
        let p = k, best = 0;
        for (let r = k; r < n; r++) { const m = Math.hypot(re[r * n + k], im[r * n + k]); if (m > best) { best = m; p = r; } }
        if (p !== k) {
          for (let c = 0; c < n; c++) { let t = re[k * n + c]; re[k * n + c] = re[p * n + c]; re[p * n + c] = t; t = im[k * n + c]; im[k * n + c] = im[p * n + c]; im[p * n + c] = t; }
          let t = br[k]; br[k] = br[p]; br[p] = t; t = bi[k]; bi[k] = bi[p]; bi[p] = t;
        }
        const dr = re[k * n + k], di = im[k * n + k], dd = dr * dr + di * di;
        for (let r = k + 1; r < n; r++) {
          const xr = re[r * n + k], xi = im[r * n + k];
          if (!xr && !xi) continue;
          const fr = (xr * dr + xi * di) / dd, fi = (xi * dr - xr * di) / dd;
          for (let c = k; c < n; c++) {
            const yr = re[k * n + c], yi = im[k * n + c];
            re[r * n + c] -= fr * yr - fi * yi; im[r * n + c] -= fr * yi + fi * yr;
          }
          br[r] -= fr * br[k] - fi * bi[k]; bi[r] -= fr * bi[k] + fi * br[k];
        }
      }
      for (let r = n - 1; r >= 0; r--) {
        let sr = br[r], si = bi[r];
        for (let c = r + 1; c < n; c++) { sr -= re[r * n + c] * br[c] - im[r * n + c] * bi[c]; si -= re[r * n + c] * bi[c] + im[r * n + c] * br[c]; }
        const dr = re[r * n + r], di = im[r * n + r], dd = dr * dr + di * di;
        br[r] = (sr * dr + si * di) / dd; bi[r] = (si * dr - sr * di) / dd;
      }
      return Math.hypot(br[out], bi[out]);
    });
  }

  /* Play a signal through the circuit. `input` is in volts at `rate`, added on top of whatever the
     input pins sit at. Steps `over` times per sample, using the second-order backward difference
     (gear) method that ngspice uses here: accurate at audio frequencies and never rings.
     Returns the output in volts, and how close any op amp came to its supply rails. */
  function run(doc, settings, input, rate, over, resample) {
    const net = pieces(doc, settings), h = 1 / (rate * over), n = net.size;
    const idx = (name) => (name === GROUND ? -1 : net.at[name]), volts = (x, name) => (name === GROUND ? 0 : x[net.at[name]]);

    // Start from the settled state with no signal, so there's no thump at the beginning.
    const settled = factor(matrix(net, () => [1e-12, 0]));
    let x = new Float64Array(n);
    sources(net, x, 0);
    x = settled(x);

    // A capacitor's current depends on how its voltage is changing, estimated from the last two steps.
    const step = factor(matrix(net, (c) => [1.5 * c / h, 0]));
    const caps = net.C.map(([a, b, c]) => [idx(a), idx(b), c / h]);
    const across = (a, b) => (a < 0 ? 0 : x[a]) - (b < 0 ? 0 : x[b]);
    const last = caps.map(([a, b]) => across(a, b)), before = last.slice();
    x = Float64Array.from(x);
    const vin = resample ? resample.up(input) : input, N = vin.length;
    const out = new Float64Array(N), at = net.at[doc.output];
    const amps = Object.values(doc.parts).filter((p) => p.kind === "opamp").map((p) => [net.at[p.pins.out], net.at[p.pins.power], p.model.headroom]);
    let worst = Infinity;
    // The hot loop: plain arrays and no allocation, since it runs about 200,000 times a second of sound.
    const fixed = new Float64Array(n);
    sources(net, fixed, 0);
    const inRow = net.names.length + net.input, K = caps.length;
    const ca = Int32Array.from(caps, (c) => c[0]), cb = Int32Array.from(caps, (c) => c[1]), cg = Float64Array.from(caps, (c) => c[2]);
    const L = Float64Array.from(last), B = Float64Array.from(before);
    for (let t = 0; t < N; t++) {
      x.set(fixed);
      x[inRow] = vin[t];
      for (let k = 0; k < K; k++) {
        const q = cg[k] * (2 * L[k] - 0.5 * B[k]);
        if (ca[k] >= 0) x[ca[k]] += q;
        if (cb[k] >= 0) x[cb[k]] -= q;
      }
      step(x);
      for (let k = 0; k < K; k++) { B[k] = L[k]; L[k] = (ca[k] < 0 ? 0 : x[ca[k]]) - (cb[k] < 0 ? 0 : x[cb[k]]); }
      out[t] = x[at];
      for (const [o, pw, room] of amps) { const s = Math.min(x[o] - room, x[pw] - room - x[o]); if (s < worst) worst = s; }
    }
    return { out: resample ? resample.down(out) : Float32Array.from(out), withinRails: worst >= 0, spareVolts: worst };
  }

  const api = { pieces, response, run, GROUND };
  if (typeof module !== "undefined") module.exports = api; else root.Circuit = api;
})(typeof self !== "undefined" ? self : this);
