/* Runs any lesson: lessons/<id>.json, built from circuits/<id>/lesson.yaml and circuit.yaml.
   Player depth shows plain-words steps. Engineer depth adds the maths, extra steps, and questions
   the simulator checks. */
{
const $ = (id) => document.getElementById(id), S = self.Sound, C = self.Circuit, K = self.LessonKit, P = self.Progress;
const Y = "#ffe14d", L = "#fff", OLD = "#ff9d94", SOFT = "#ffd9d6";
const RIFFS = { lead: "Lead riff", chords: "Chords" };
const FREQS = Array.from({ length: 120 }, (_, i) => 30 * Math.pow(16000 / 30, i / 119));
const id = new URLSearchParams(location.search).get("lesson") || "guitar-knobs";

let lesson, doc, stock, values, steps = [], step = 0, depth = P.depth();
let riff = "lead", side = "with", real = false;
const answers = {}; // step id -> what happened with its question on this visit

// ---------- the circuit's settings ----------
function stockSettings() {
  const s = {};
  for (const [pid, p] of Object.entries(doc.parts)) {
    if (p.kind === "pot") { s[pid] = p.position; s[pid + ".track"] = p.value; }
    else if (p.kind === "input") s[pid] = 1;
    else if ("value" in p && p.kind !== "opamp" && p.kind !== "diode") s[pid] = p.value;
    if (p.kind === "transistor" || p.kind === "diode") s[pid + ".model"] = p.model.name;
  }
  return s;
}
const current = () => steps[step];
function compareSettings() {
  const c = current().compare;
  if (!c || c.bypass) return null;
  return c.stock ? { ...stock } : { ...values, ...c.settings };
}
const hasOther = () => !!current().compare;
const tones = () => { const t = current()?.tone ?? lesson.tone; return t == null ? null : [].concat(t); }; // a steady tone in, in Hz
const toneRiff = () => (tones() ? "tone:" + tones().join(",") : null);
const riffs = () => (tones() ? { [toneRiff()]: tones().length > 1 ? "The two notes" : "Pure tone", ...RIFFS } : RIFFS);
const extra = () => ({ input_volts: lesson.input_volts, tone: tones() });
const env = () => K.env(doc, values, compareSettings(), extra());

// ---------- sound ----------
let ctx, on = false, startAt = 0, live = {}, busy = false;
const loads = {}, result = {}, waiting = {};
const worker = new Worker("learn-worker.js");
worker.onerror = () => say("The sound engine couldn't start. Reload the page to try again.");
function say(t) { $("msg").textContent = t; }
async function loadRiff(r) {
  if (r.startsWith("tone:")) { // a steady tone, two seconds of it, a whole number of cycles so it loops cleanly
    const f = r.slice(5).split(",").map(Number), x = new Float32Array(2 * S.RATE);
    for (let i = 0; i < x.length; i++) x[i] = lesson.input_volts * f.reduce((s, h) => s + Math.sin((2 * Math.PI * h * i) / S.RATE), 0);
    const fade = S.RATE / 100; // ease in, so the first play doesn't click
    for (let i = 0; i < fade; i++) x[i] *= i / fade;
    return worker.postMessage({ riff: r, samples: x });
  }
  const file = lesson.listen === "distorted" ? `audio/${r}_clip.wav` : `audio/${r}.wav`;
  const f = await fetch(file);
  if (!f.ok) throw Error(f.status);
  const d = new DataView(await f.arrayBuffer()), x = new Float32Array((d.byteLength - 44) / 2);
  let top = 0;
  for (let i = 0; i < x.length; i++) top = Math.max(top, Math.abs(x[i] = d.getInt16(44 + i * 2, true) / 32768));
  if (lesson.listen === "distorted") for (let i = 0; i < x.length; i++) x[i] *= 2; // stored at 16384 per volt
  else for (let i = 0; i < x.length; i++) x[i] *= lesson.input_volts / top;
  worker.postMessage({ riff: r, samples: x });
}
function ask(which) {
  const by = which === "without" && current().compare?.bypass;
  const p = which === "with" ? { ...values } : compareSettings();
  if (!p && !by) { delete result[which]; delete waiting[which]; return; }
  const key = riff + (by ? "bypass" : JSON.stringify(p));
  if (result[which]?.key === key) { delete waiting[which]; return; }
  waiting[which] = { key, p, by };
  pump();
}
async function pump() {
  if (busy) return;
  const which = waiting.with ? "with" : waiting.without ? "without" : null;
  if (!which) return;
  busy = true;
  const want = riff;
  try { await (loads[want] ??= loadRiff(want)); } catch {
    busy = false; delete loads[want];
    if (on) { stop(); drawPlayer(); }
    return say("The riff couldn't load. Check your connection, then press Play to try again.");
  }
  const job = waiting[which];
  if (!job || riff !== want) { busy = false; return pump(); }
  delete waiting[which];
  const slow = setTimeout(() => say("Updating the sound…"), 400); // the old version keeps playing meanwhile
  worker.onmessage = ({ data }) => {
    clearTimeout(slow);
    busy = false;
    result[which] = data;
    if (on) { swap(which); mix(); }
    say("");
    pump();
  };
  worker.postMessage({ key: job.key, settings: job.p, bypass: job.by, riff });
}
// Both versions are matched in loudness. With Real volume on, the louder one plays as usual and the
// other plays at its true difference from it.
function level(which) {
  if (!(which === side || (!result.without && which === "with"))) return 0;
  if (!real || !hasOther() || !result.with || !result.without) return 1;
  return Math.pow(10, (result[which].level - Math.max(result.with.level, result.without.level)) / 20);
}
function swap(which) { // crossfade to a new render without losing our place in the riff
  const r = result[which], t = ctx.currentTime + 0.02, old = live[which];
  const buf = ctx.createBuffer(1, r.audio.length, S.RATE), src = ctx.createBufferSource();
  const env = ctx.createGain(), g = ctx.createGain();
  buf.copyToChannel(r.audio, 0);
  src.buffer = buf; src.loop = true; src.connect(env).connect(g).connect(ctx.destination);
  env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(1, t + 0.03);
  g.gain.value = level(which);
  src.start(t, (((t - startAt) % buf.duration) + buf.duration) % buf.duration);
  live[which] = { src, env, g };
  if (old) fade(old, t);
}
function fade(v, t) { v.env.gain.cancelScheduledValues(t); v.env.gain.setTargetAtTime(0, t, 0.01); v.src.stop(t + 0.08); }
function mix() { if (on) for (const k in live) live[k].g.gain.setTargetAtTime(level(k), ctx.currentTime, 0.008); }
function stop() { on = false; say(""); for (const k in live) fade(live[k], ctx.currentTime); live = {}; }
function play() {
  if (on) { stop(); return drawPlayer(); }
  on = true; drawPlayer();
  if (!result.with?.key.startsWith(riff)) say("Loading the riff…");
  pump();
  if (navigator.audioSession) navigator.audioSession.type = "playback"; // keep sound on when an iPhone is on silent
  if (ctx && ctx.state !== "running" && ctx.state !== "suspended") { ctx.close().catch(() => {}); ctx = null; }
  ctx ??= new (window.AudioContext || window.webkitAudioContext)();
  const mine = ctx;
  ctx.resume().catch(() => {});
  startAt = ctx.currentTime + 0.02;
  for (const k in result) if (result[k].key.startsWith(riff)) swap(k);
  setTimeout(() => {
    if (!on || ctx !== mine || (ctx.state === "running" && ctx.currentTime > 0)) return;
    stop(); ctx.close().catch(() => {}); ctx = null; drawPlayer();
    say("Your browser is holding the sound back. Check that this tab isn't muted, then press Play again.");
  }, 1500);
}
function update() { // after any change to the circuit or the step
  ask("with"); ask("without");
  if (!hasOther()) { side = "with"; if (live.without) { fade(live.without, ctx.currentTime); delete live.without; } delete result.without; }
  mix(); drawCircuit(); drawCurve(); readout(); drawPlayer();
}

// ---------- drawing the circuit from the lesson's layout ----------
const ln = (d, c = L, w = 2.5, x = "") => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round" ${x}/>`;
const tx = (x, y, s, c = L, a = "middle", z = 14) => `<text x="${x}" y="${y}" fill="${c}" text-anchor="${a}" font-size="${z}">${s}</text>`;
const F = K.FORMAT;
function symbol(kind, a, b, c) { // a part drawn between points a and b
  const [x1, y1] = a, [x2, y2] = b, len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len, nx = -uy, ny = ux;
  const pt = (t, s = 0) => `${(x1 + ux * t + nx * s).toFixed(1)} ${(y1 + uy * t + ny * s).toFixed(1)}`;
  const mid = len / 2;
  if (kind === "resistor" || kind === "pot") {
    const body = kind === "pot" ? len : Math.min(60, len * 0.8), s0 = mid - body / 2, seg = body / 6;
    let d = `M${pt(0)}L${pt(s0)}L${pt(s0 + seg / 2, -10)}`;
    for (let i = 1; i < 6; i++) d += `L${pt(s0 + seg / 2 + seg * i, i % 2 ? 10 : -10)}`;
    return ln(d + `L${pt(s0 + body)}L${pt(len)}`, c);
  }
  if (kind === "capacitor") return ln(`M${pt(0)}L${pt(mid - 5)}M${pt(len)}L${pt(mid + 5)}`, c) + ln(`M${pt(mid - 5, -16)}L${pt(mid - 5, 16)}M${pt(mid + 5, -16)}L${pt(mid + 5, 16)}`, c, 3);
  if (kind === "inductor") {
    const body = Math.min(64, len * 0.85), s0 = mid - body / 2, r = body / 8;
    let d = `M${pt(0)}L${pt(s0)}`;
    for (let i = 0; i < 4; i++) d += `A${r} ${r} 0 0 ${ux + uy > 0 ? 1 : 0} ${pt(s0 + 2 * r * (i + 1))}`;
    return ln(d + `L${pt(len)}`, c);
  }
  if (kind === "input" || kind === "source" || kind === "battery") {
    const r = 20;
    return ln(`M${pt(0)}L${pt(mid - r)}M${pt(mid + r)}L${pt(len)}`, c) + `<circle cx="${pt(mid).split(" ")[0]}" cy="${pt(mid).split(" ")[1]}" r="${r}" fill="none" stroke="${c}" stroke-width="2.5"/>` +
      (kind === "input" ? ln(`M${pt(mid, -11)}C${pt(mid - 12, -5)} ${pt(mid - 12, 5)} ${pt(mid, 0)}S${pt(mid + 12, 5)} ${pt(mid, 11)}`, c, 2) : tx(+pt(mid).split(" ")[0], +pt(mid).split(" ")[1] + 5, "+", c));
  }
  if (kind === "diode") return ln(`M${pt(0)}L${pt(len)}`, c) + `<path d="M${pt(mid - 9, -11)}L${pt(mid - 9, 11)}L${pt(mid + 9)}Z" fill="${c}"/>` + ln(`M${pt(mid + 9, -12)}L${pt(mid + 9, 12)}`, c, 3);
  return ln(`M${pt(0)}L${pt(len)}`, c);
}
function valueText(pid) {
  const p = doc.parts[pid], v = values[pid];
  if (p.kind === "pot") return `${F.ohms(values[pid + ".track"])}, on ${F.knob(v)}`;
  if (p.kind === "resistor") return F.ohms(v);
  if (p.kind === "capacitor") return F.farads(v);
  if (p.kind === "inductor") return F.henries(v);
  if (p.kind === "transistor") { const m = doc.transistors?.[values[pid + ".model"]] || p.model; return m.short || m.type?.toUpperCase() || ""; }
  return "";
}
function drawCircuit() {
  const d = lesson.drawing, hot = new Set(current().parts || []), col = (pid) => (hot.has(pid) ? Y : L);
  const [W, H] = d.size;
  $("circuit").setAttribute("viewBox", `0 0 ${W} ${H}`);
  let s = "";
  for (const [x1, y1, x2, y2, label] of d.boxes || []) s += `<rect x="${x1}" y="${y1}" width="${x2 - x1}" height="${y2 - y1}" rx="10" fill="none" stroke="#ffffff33" stroke-dasharray="5 5"/>` + tx(x1 + 8, y1 - 6, label, SOFT, "start", 12);
  for (const w of d.wires || []) { let p = `M${w[0]} ${w[1]}`; for (let i = 2; i < w.length; i += 2) p += `L${w[i]} ${w[i + 1]}`; s += ln(p); }
  for (const [x, y] of d.dots || []) s += `<circle cx="${x}" cy="${y}" r="4" fill="${L}"/>`;
  for (const [x, y] of d.grounds || []) s += ln(`M${x} ${y}v6M${x - 14} ${y + 6}h28M${x - 9} ${y + 12}h18M${x - 4} ${y + 18}h8`);
  for (const [x, y, t, a] of d.text || []) s += tx(x, y, t, SOFT, a || "start", 13);
  // Net labels: text that connects. Every label with the same text is the same point in the circuit.
  for (const [x, y, t, a = "start"] of d.labels || []) {
    const [lx, ly, anchor] = { start: [x + 7, y + 5, "start"], end: [x - 7, y + 5, "end"], above: [x, y - 9, "middle"], below: [x, y + 19, "middle"] }[a];
    s += `<circle cx="${x}" cy="${y}" r="2.5" fill="${SOFT}"/>` + tx(lx, ly, t, SOFT, anchor, 13);
  }
  for (const [pid, g] of Object.entries(d.parts)) {
    const p = doc.parts[pid], c = col(pid);
    if (p.kind === "transistor") { // centre at g.at: base to the left, collector up, emitter down
      const [x, y] = g.at, pnp = p.model.type === "pnp", arrow = pnp ? `M${x + 2} ${y + 13}l3 -12l7 9z` : `M${x + 20} ${y + 50}l-10 -3l5 -8z`;
      let body = `<circle cx="${x + 4}" cy="${y}" r="27" fill="none" stroke="${c}" stroke-width="2"/>` +
        ln(`M${x - 30} ${y}H${x - 8}M${x - 8} ${y - 16}V${y + 16}`, c, 3) +
        ln(`M${x - 8} ${y - 8}L${x + 20} ${y - 30}V${y - 50}M${x - 8} ${y + 8}L${x + 20} ${y + 30}V${y + 50}`, c) + `<path d="${arrow}" fill="${c}"/>`;
      const [dx, dy, anchor] = g.label || [38, 0, "start"];
      body += tx(x + dx, y + dy - 4, g.short ?? "", c, anchor, 14) + tx(x + dx, y + dy + 13, valueText(pid), c, anchor, 13);
      s += `<g class="part" data-id="${pid}" tabindex="0" role="button" aria-label="${p.name}">${body}</g>`;
      continue;
    }
    if (p.kind === "opamp") { // centre at g.at: minus input upper left, plus lower left, output right (flip: true swaps the inputs)
      const [x, y] = g.at, up = g.flip ? "+" : "−", down = g.flip ? "−" : "+";
      let body = `<path d="M${x - 35} ${y - 40}V${y + 40}L${x + 40} ${y}Z" fill="none" stroke="${c}" stroke-width="2.5" stroke-linejoin="round"/>` +
        ln(`M${x - 50} ${y - 20}H${x - 35}M${x - 50} ${y + 20}H${x - 35}M${x + 40} ${y}H${x + 55}`, c) +
        tx(x - 25, y - 14, up, c, "middle", 18) + tx(x - 25, y + 27, down, c, "middle", 18);
      const [dx, dy, anchor] = g.label || [0, -52, "middle"];
      body += tx(x + dx, y + dy, g.short ?? "", c, anchor, 14);
      s += `<g class="part" data-id="${pid}" tabindex="0" role="button" aria-label="${p.name}">${body}</g>`;
      continue;
    }
    const [a, b] = [g.from, g.to];
    let body = symbol(p.kind, a, b, c);
    if (p.kind === "pot" && g.wiper) { // the wiper sits where the knob has put it along the track
      const share = C.taper(p.taper, values[pid]), wx = a[0] + (b[0] - a[0]) * share, wy = a[1] + (b[1] - a[1]) * share;
      const vertical = a[0] === b[0], sgn = g.wiper.side === "right" || g.wiper.side === "down" ? 1 : -1;
      const tail = vertical ? [wx + 26 * sgn, wy] : [wx, wy + 26 * sgn], tip = vertical ? [wx + 7 * sgn, wy] : [wx, wy + 7 * sgn];
      const out = vertical ? [g.wiper.reach, wy] : [wx, g.wiper.reach];
      let path = `M${tail[0]} ${tail[1]}L${out[0]} ${out[1]}`;
      for (const [x, y] of g.wiper.then || []) path += `L${x} ${y}`;
      const head = vertical ? `M${tip[0]} ${tip[1]}l${8 * sgn} -6v12z` : `M${tip[0]} ${tip[1]}l-6 ${8 * sgn}h12z`;
      body += ln(`M${tail[0]} ${tail[1]}L${tip[0]} ${tip[1]}`, c, 3) + `<path d="${head}" fill="${c}"/>` + ln(path);
    }
    const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, vertical = a[0] === b[0];
    const [dx, dy, anchor] = g.label || (vertical ? [20, 0, "start"] : [0, -30, "middle"]);
    const name = g.short ?? "", val = valueText(pid);
    body += tx(cx + dx, cy + dy - (name && val ? 4 : -5), name, c, anchor, 14) + (val ? tx(cx + dx, cy + dy + (name ? 13 : 5), val, c, anchor, 13) : "");
    s += `<g class="part" data-id="${pid}" tabindex="0" role="button" aria-label="${p.name}">${body}</g>`;
  }
  $("circuit").innerHTML = s;
}
function drawSpectrum() { // the wave a steady tone comes out as, and its harmonics
  const vol = lesson.input_volts ?? 1, t = tones(), mine = K.spectrum(doc, values, t, vol), other = compareSettings();
  const theirs = other ? K.spectrum(doc, other, t, vol) : null;
  let s = "";
  // the wave: two cycles of the lowest pitch present
  const wx0 = 10, wx1 = 210, wy0 = 18, wy1 = 194, mid = (wy0 + wy1) / 2;
  const big = Math.max(...[mine, theirs].filter(Boolean).flatMap((r) => r.wave.map((v) => Math.abs(v - r.mean)))) || 1;
  const wave = (r) => "M" + r.wave.map((v, i) => `${(wx0 + ((wx1 - wx0) * i) / (r.wave.length - 1)).toFixed(1)} ${(mid - ((v - r.mean) / big) * (mid - wy0)).toFixed(1)}`).join("L");
  s += ln(`M${wx0} ${mid}H${wx1}`, "#ffffff22", 1) + tx((wx0 + wx1) / 2, 222, "The wave, 2 cycles", SOFT, "middle", 12);
  s += tx(wx0, wy0 - 4, `±${F.volts(big)}`, SOFT, "start", 11);
  if (theirs) s += ln(wave(theirs), OLD, 2);
  s += ln(wave(mine), Y, 3);
  // the spectrum: every multiple of the base pitch, in dB below the loudest
  const x0 = 270, x1 = 592, y0 = 12, y1 = 194, lo = -60;
  const n = Math.min(16, Math.round((10 * Math.max(...t)) / mine.base)), w = (x1 - x0) / n;
  const top = Math.max(...mine.amps.slice(1, n + 1)), Yd = (a, t = top) => y0 + ((y1 - y0) * Math.min(-lo, Math.max(0, -20 * Math.log10(a / t)))) / -lo;
  const theirTop = theirs ? Math.max(...theirs.amps.slice(1, n + 1)) : 1; // each setting against its own loudest, so their shapes compare
  const notes = t.map((f) => f / mine.base), labelled = (k) => notes.includes(k) || n <= 10 || (k % 4 === 0 && notes.every((m) => Math.abs(m - k) > 1));
  for (let d = 0; d >= lo; d -= 20) s += ln(`M${x0} ${Yd(top * Math.pow(10, d / 20))}H${x1}`, "#ffffff22", 1) + tx(x0 - 6, Yd(top * Math.pow(10, d / 20)) + 4, d ? d : "0 dB", SOFT, "end", 12);
  for (let k = 1; k <= n; k++) {
    const cx = x0 + w * (k - 0.5), f = k * mine.base;
    if (theirs) { const a = theirs.amps[k]; if (a > theirTop * 1e-3) s += `<rect x="${(cx + w * 0.1).toFixed(1)}" y="${Yd(a, theirTop).toFixed(1)}" width="${(w * 0.3).toFixed(1)}" height="${(y1 - Yd(a, theirTop)).toFixed(1)}" fill="${OLD}"/>`; }
    const a = mine.amps[k];
    if (a > top * 1e-3) s += `<rect x="${(cx - w * 0.3).toFixed(1)}" y="${Yd(a).toFixed(1)}" width="${(w * 0.4).toFixed(1)}" height="${(y1 - Yd(a)).toFixed(1)}" fill="${Y}"/>`;
    const low = k > 1 && labelled(k - 1) && n > 10 && notes.includes(k); // drop a label below its neighbour's when they'd touch
    if (labelled(k)) s += tx(cx, y1 + (low ? 28 : 17), f >= 1000 ? +(f / 1000).toFixed(1) + "k" : f, t.includes(f) ? L : SOFT, "middle", 11);
    if (t.includes(f)) s += `<circle cx="${cx.toFixed(1)}" cy="${y1 + 5}" r="2.5" fill="${L}"/>`;
  }
  s += tx((x0 + x1) / 2, 222, "Harmonics, Hz", SOFT, "middle", 12);
  $("curve").innerHTML = s;
  const [a, b] = current().compare?.labels || ["This setting", ""];
  $("curvecap").innerHTML = `A steady ${t.map((f) => f + " Hz").join(" and ")} going in. Left, the wave that comes out; right, how strong each pitch in it is, in dB below its own loudest. White labels and dots mark the notes going in. <span style="color:${Y}">■</span> ${a}` + (theirs ? ` &nbsp;<span style="color:${OLD}">■</span> ${b}` : "");
}
function drawCurve() {
  if (tones()) return drawSpectrum();
  const W = 600, H = 230, x0 = 44, x1 = W - 10, y0 = 12, y1 = H - 30, range = current().curve ?? lesson.curve, lo = range?.min ?? -30, hi = range?.max ?? 10;
  const X = (f) => x0 + (x1 - x0) * Math.log(f / FREQS[0]) / Math.log(FREQS[FREQS.length - 1] / FREQS[0]);
  const Yv = (d) => y0 + (y1 - y0) * (hi - Math.max(lo, Math.min(hi, d))) / (hi - lo);
  const path = (g) => "M" + FREQS.map((f, i) => `${X(f).toFixed(1)} ${Yv(20 * Math.log10(g[i])).toFixed(1)}`).join("L");
  let s = "";
  for (let d = Math.ceil(hi / 10) * 10; d >= lo; d -= 10) s += ln(`M${x0} ${Yv(d)}H${x1}`, "#ffffff22", 1) + tx(x0 - 6, Yv(d) + 5, d ? d : "0 dB", SOFT, "end", 12);
  for (const f of [100, 1000, 10000]) s += ln(`M${X(f)} ${y0}V${y1}`, "#ffffff22", 1) + tx(X(f), y1 + 18, f >= 1000 ? f / 1000 + " kHz" : f + " Hz", SOFT, "middle", 12);
  const other = compareSettings();
  if (current().compare?.bypass) s += ln(`M${x0} ${Yv(0)}H${x1}`, OLD, 2.5);
  else if (other) s += ln(path(C.response(doc, other, FREQS)), OLD, 2.5);
  s += ln(path(C.response(doc, values, FREQS)), Y, 3.5);
  $("curve").innerHTML = s;
  const [a, b] = current().compare?.labels || ["This setting", ""];
  $("curvecap").innerHTML = `How loud each pitch comes out, low notes on the left, high on the right. <span style="color:${Y}">■</span> ${a}` + (hasOther() ? ` &nbsp;<span style="color:${OLD}">■</span> ${b}` : "");
}

// ---------- the panel ----------
function choice(pid) { // buttons that each set several things at once
  const c = lesson.controls[pid], on = (set) => Object.entries(set).every(([k, v]) => values[k] === v);
  return `<div class="ctl"><p class="top"><span>${c.label}</span></p><span class="group" role="group" aria-label="${c.label}">` +
    c.choices.map(([label, set], i) => `<button data-choice="${pid}" data-index="${i}" aria-pressed="${on(set)}">${label}</button>`).join("") + `</span></div>`;
}
function control(pid) {
  if (lesson.controls[pid].choices) return choice(pid);
  const c = lesson.controls[pid], v = values[pid], name = c.label || (doc.parts[pid]?.knob?.label ?? doc.parts[pid]?.name ?? pid), show = (x) => (F[c.show] || F.n)(x * (c.scale ?? 1));
  const pos = c.log ? Math.log(v / c.min) / Math.log(c.max / c.min) : (v - c.min) / (c.max - c.min), dom = pid.replace(".", "-");
  return `<div class="ctl"><label class="top" for="c-${dom}"><span>${name}</span><output id="o-${dom}">${show(v)}</output></label>
    <input type="range" id="c-${dom}" data-id="${pid}" min="0" max="1000" value="${Math.round(pos * 1000)}" aria-valuetext="${show(v)}">
    <div class="ends"><span>${c.low ?? ""}</span><span>${c.high ?? ""}</span></div></div>`;
}
function fill(text) { try { return K.fill(text, env()); } catch (e) { return text; } }
function readout() { const el = $("now"), n = current().now; if (el && n) el.innerHTML = fill(n); }
function question(s) {
  const q = s.predict, e = K.env(doc, { ...values, ...(q.set || {}) }, null, extra()), a = answers[s.id];
  let h = `<div class="box predict"><p class="tag">Work it out</p><p>${K.fill(q.ask, e)}</p>`;
  if (a?.right || a?.shown) {
    e.vars.answer = K.calc(q.answer, e); e.vars.check = K.calc(q.check, e);
    h += `<p class="reply">${a.right ? "<b>Right.</b> " : ""}${K.fill(q.explain, e)}</p>`;
  } else {
    h += `<form id="answer" class="answer"><label for="guess" class="visually-hidden">Your answer</label>
      <input id="guess" inputmode="decimal" autocomplete="off" placeholder="${{ hz: "e.g. 1200 Hz", pct: "e.g. 25%", ohms: "e.g. 47k", farads: "e.g. 22n", db: "e.g. -6", n: "a number" }[q.unit]}">
      <button class="go">Check</button></form>`;
    if (a?.tries) h += `<p class="reply">${a.text} <button id="reveal">Show me the answer</button></p>`;
  }
  return h + "</div>";
}
function drawPanel() {
  const s = current(), eng = depth === "engineer";
  let h = `<h1>${s.title}</h1><p class="lead">${fill(s.lead)}</p>`;
  const ctl = (s.controls || []).map(control).join("");
  h += `<div class="box${s.free ? " free" : ""}">${ctl}<p class="${ctl ? "now" : ""}" id="now"></p></div>`;
  if (s.try) h += `<p><span class="tag">Try this:</span> ${fill(s.try)}</p>`;
  for (const part of s.after || []) h += `<h2>${part.title}</h2><p>${fill(part.text)}</p>`;
  if (eng) for (const part of s.engineer || []) h += `<div class="box engineer"><p class="tag">Engineer</p><h2>${part.title}</h2><p>${fill(part.text)}</p></div>`;
  if (eng && s.predict) h += question(s);
  if (!eng && (s.predict || s.engineer)) h += `<div class="box hook"><p>Want to see where these numbers come from, and work one out yourself? <button id="go-engineer">Switch to Engineer</button></p></div>`;
  if (s.free) h += `<p><button id="reset">Back to stock</button></p>`;
  const last = step === steps.length - 1;
  h += `<div class="next">` + (step ? `<button id="back">Back</button>` : "") +
       (last ? `<a class="go button" href="course.html">Back to the course</a>` : `<button id="next" class="go">Next: ${steps[step + 1].nav}</button>`) + `</div>`;
  $("panel").innerHTML = h;
  readout();
  if (last) P.finished(lesson.id, depth);
}
function drawSteps() {
  $("steps").innerHTML = steps.map((s, i) => `<button id="s-${s.id}" data-step="${i}"${i === step ? ' aria-current="step"' : ""}>${i + 1}. ${s.nav}</button>`).join("");
  for (const d of ["player", "engineer"]) $("depth-" + d)?.setAttribute("aria-pressed", depth === d);
}
function drawPlayer() {
  $("play").textContent = on ? "Stop" : "Play";
  $("riffs").innerHTML = Object.entries(riffs()).map(([k, n]) => `<button id="riff-${k}" data-riff="${k}" aria-pressed="${k === riff}">${n}</button>`).join("");
  const labels = current().compare?.labels;
  $("ab").hidden = $("realwrap").hidden = !hasOther();
  if (labels) $("ab").innerHTML = ["with", "without"].map((k, i) => `<button id="ab-${k}" data-side="${k}" aria-pressed="${side === k}">${labels[i]}</button>`).join("");
  $("real").checked = real;
}
function setRiff(r) { // a different recording (or tone): drop what's playing and render the new one
  if (r === riff) return;
  riff = r;
  if (ctx) for (const k in live) fade(live[k], ctx.currentTime);
  live = {}; delete result.with; delete result.without;
  if (on) say("Loading the riff…");
}
function about(pid) { const p = doc.parts[pid]; $("tip").innerHTML = `<b>${p.name}.</b> ${p.why}`; }
function go(i) {
  step = Math.max(0, Math.min(steps.length - 1, i));
  const s = current();
  Object.assign(values, s.set || {});
  if (depth === "engineer" && s.predict?.set) Object.assign(values, s.predict.set); // show the circuit the question is about
  real = !!s.real;
  if (!hasOther()) side = "with";
  if (riff.startsWith("tone:") && riff !== toneRiff()) setRiff(toneRiff() || "lead"); // this step's tone, or back to the riffs
  drawSteps(); drawPanel(); update();
  $("tip").textContent = "Every part here is real. Tap one to read what it does.";
}
function setDepth(d) {
  const at = current()?.id;
  depth = lesson.engineer_only ? "engineer" : d;
  if (!lesson.engineer_only) P.setDepth(d);
  steps = lesson.steps.filter((s) => (s.depth || "both") === "both" || s.depth === d);
  const i = steps.findIndex((s) => s.id === at);
  go(i >= 0 ? i : 0);
}

// ---------- events ----------
document.addEventListener("click", (e) => {
  const t = e.target.closest("button,.part");
  if (!t) return;
  if (t.id === "play") play();
  else if (t.dataset.step) go(+t.dataset.step);
  else if (t.dataset.depth) setDepth(t.dataset.depth);
  else if (t.dataset.choice) { Object.assign(values, lesson.controls[t.dataset.choice].choices[+t.dataset.index][1]); drawPanel(); update(); }
  else if (t.id === "go-engineer") { setDepth("engineer"); $("panel").scrollIntoView({ behavior: "smooth" }); }
  else if (t.dataset.riff) { setRiff(t.dataset.riff); update(); }
  else if (t.dataset.side) { side = t.dataset.side; mix(); drawPlayer(); }
  else if (t.id === "next") { go(step + 1); scrollTo({ top: 0, behavior: "smooth" }); }
  else if (t.id === "back") go(step - 1);
  else if (t.id === "reset") { Object.assign(values, stock); drawPanel(); update(); }
  else if (t.id === "reveal") { answers[current().id].shown = true; drawPanel(); }
  else if (t.classList.contains("part")) about(t.dataset.id);
});
document.addEventListener("submit", (e) => {
  if (e.target.id !== "answer") return;
  e.preventDefault();
  const s = current(), q = s.predict, ev = K.env(doc, { ...values, ...(q.set || {}) }, null, extra()), want = K.calc(q.answer, ev);
  const got = K.readAnswer($("guess").value, q.unit), a = (answers[s.id] ??= { tries: 0 });
  if (got == null) { a.tries = Math.max(a.tries, 1); a.text = "That doesn't look like a number. Try something like the example."; return drawPanel(); }
  a.tries++;
  const off = (got - want) / want;
  if (Math.abs(off) <= (q.within ?? 0.05)) { a.right = true; P.answered(lesson.id, s.id); }
  else if (Math.abs(got * 1000 - want) / want < 0.05 || Math.abs(got / 1000 - want) / want < 0.05) a.text = "Close, but out by a factor of 1,000. Check your units: k means thousand, n means billionth.";
  else a.text = off > 0 ? "Too high. Check each value in the formula." : "Too low. Check each value in the formula.";
  drawPanel();
  $(a.right ? "panel" : "guess")?.focus?.();
});
document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.classList?.contains("part")) { e.preventDefault(); about(e.target.dataset.id); } });
document.addEventListener("input", (e) => {
  if (e.target.id === "real") { real = e.target.checked; return mix(); }
  const pid = e.target.dataset.id;
  if (!pid || e.target.type !== "range") return;
  const c = lesson.controls[pid], u = e.target.value / 1000, show = (x) => (F[c.show] || F.n)(x * (c.scale ?? 1)), dom = pid.replace(".", "-");
  values[pid] = c.log ? c.min * Math.pow(c.max / c.min, u) : c.min + (c.max - c.min) * u;
  $(`o-${dom}`).textContent = show(values[pid]);
  e.target.setAttribute("aria-valuetext", show(values[pid]));
  update();
});
document.addEventListener("visibilitychange", () => { if (on && ctx && !document.hidden && ctx.state !== "running") ctx.resume().catch(() => {}); });

// ---------- start ----------
fetch(`lessons/${encodeURIComponent(id)}.json`).then((r) => { if (!r.ok) throw Error(r.status); return r.json(); }).then((data) => {
  lesson = data; doc = data.circuit;
  stock = stockSettings(); values = { ...stock };
  if (lesson.engineer_only) { // an analysis lesson: the maths is the point, so there's no Player version
    depth = "engineer";
    document.querySelector(".lessonbar .depth").outerHTML = `<span class="tag">An Engineer lesson</span>`;
  }
  document.title = `${lesson.title} · Your Brain on Gain`;
  $("lessontitle").innerHTML = `Lesson ${lesson.number}: <b>${lesson.title}</b> · <a href="course.html">Course map</a>`;
  worker.postMessage({ doc });
  if (lesson.tone != null) riff = "tone:" + [].concat(lesson.tone).join(","); // tone lessons start on the tone
  setDepth(depth);
}).catch(() => { $("lessontitle").textContent = "That lesson couldn't load."; say("Check the link, or go back to the course map."); });
}
