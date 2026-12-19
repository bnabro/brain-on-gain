/* Plays a riff through a lesson's circuit, off the main thread. */
importScripts("sound.js", "circuit.js");
const S = self.Sound, C = self.Circuit, riffs = {}, TARGET = -21.5; // same level as worker.js
let doc;
const cache = new Map(); // each block's recent results, for a circuit that's split into blocks (see play in circuit.js)
onmessage = ({ data: m }) => {
  if (m.doc) { doc = m.doc; cache.clear(); return; }
  if (m.riff && m.samples) { riffs[m.riff] = m.samples; return; }
  const src = riffs[m.riff];
  const r = m.bypass ? { out: src, withinRails: true } : C.play(doc, m.settings, src, S.RATE, S.OVER, S, cache, m.riff);
  const x = S.speaker(r.out), level = S.loudness(x);
  let g = Math.pow(10, (TARGET - level) / 20), top = 0;
  for (const v of x) top = Math.max(top, Math.abs(v));
  g = Math.min(g, 0.97 / top);
  const audio = Float32Array.from(x, (v) => v * g);
  postMessage({ key: m.key, audio, withinRails: r.withinRails, level }, [audio.buffer]); // level: how loud it really is, in LUFS
};
