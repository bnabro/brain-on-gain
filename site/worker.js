/* Renders one version of the pedal at a time, off the main thread. */
importScripts("solver.js");
const S = self.Solver, dry = {}, TARGET = -21.5, REAL = -17.5; // REAL: fixed gain in dB that keeps true volume differences
onmessage = ({ data: m }) => {
  if (m.dry) { dry[m.riff] = m.dry; return; }
  const src = dry[m.riff], scaled = src.map((v) => v * m.p.input);
  const r = S.solve(scaled, m.p), x = S.speaker(r.out), level = S.loudness(x);
  let g = Math.pow(10, (TARGET - level) / 20), top = 0;
  for (const v of x) top = Math.max(top, Math.abs(v));
  g = Math.min(g, 0.97 / top);
  const audio = Float32Array.from(x, (v) => v * g), [a, b] = m.window;
  const view = r.out.slice(a, b), stage = r.stage.slice(a, b);
  let peak = 0;
  for (const v of stage) peak = Math.max(peak, Math.abs(v));
  postMessage({ key: m.key, seq: m.seq, audio, view, peak, level, real: Math.min(1, Math.pow(10, REAL / 20) / g) }, [audio.buffer]);
};
