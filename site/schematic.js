/* What a drawing connects. The drawing is the circuit: wires, pins, net labels and ground
   symbols decide which pins share a point, the way they do on a printed schematic.

   The rules:
   - A wire joins its own corners and ends.
   - A wire end, corner, pin, label or ground that lands anywhere on a wire joins it (a T).
   - Wires that only cross don't connect.
   - Net labels with the same text are one net. Every ground symbol is the net "gnd".
   - An op amp's power pin isn't drawn: it joins the net labelled by its drawing's `power`
     (default "+9 V"), as on most pedal schematics.

   Also reports what a careful drafter would fix: wires ending in mid air, pins left
   unconnected, junctions without a dot, and dots where nothing joins.

   Runs on the page and in Node, for the tests. */
(function (root) {
  const key = ([x, y]) => `${Math.round(x)},${Math.round(y)}`;

  // Where each of a part's pins is in the drawing, in the circuit's pin order (named for
  // op amps, transistors and tubes). Matches draw.js.
  function pinPoints(part, g) {
    if (part.kind === "transistor") {
      const [x, y] = g.at;
      return { collector: [x + 20, y - 50], base: [x - 30, y], emitter: [x + 20, y + 50] };
    }
    if (part.kind === "opamp") {
      const [x, y] = g.at, top = [x - 50, y - 20], bottom = [x - 50, y + 20];
      return { minus: g.flip ? bottom : top, plus: g.flip ? top : bottom, out: [x + 55, y] };
    }
    if (part.kind === "transformer") return windings(part, g).flatMap((w) => [[w.x, w.top], [w.x, w.bottom]]); // each winding's start, then end
    if (part.kind === "triode") { // plate up, grid left, cathode down. Matches draw.js.
      const [x, y] = g.at;
      return { plate: [x, y - 50], grid: [g.flip ? x + 50 : x - 50, y], cathode: [x, y + 50] }; // flip: grid on the right
    }
    if (part.kind === "rectifier") { // two plates, left and right; cathode down. Matches draw.js.
      const [x, y] = g.at;
      return { plate1: [x - 50, y], plate2: [x + 50, y], cathode: [x, y + 50] };
    }
    if (part.kind === "pentode") { // the same, bigger, with the screen grid to the right
      const [x, y] = g.at;
      return { plate: [x, y - 60], screen: [x + 60, y - 10], grid: [x - 60, y + 10], cathode: [x, y + 60] };
    }
    if (part.kind === "pot") {
      const w = g.wiper ? (g.wiper.then?.length ? g.wiper.then.at(-1) : null) : null;
      return [g.from, w, g.to];
    }
    return [g.from, g.to];
  }

  // Where each winding of a transformer sits, drawn at g.at: the first g.left windings (1 unless it says)
  // on the left of the core, the rest on the right, each a coil 60 tall. Windings that meet (one's end is
  // the next one's start, a centre tap) stack end to end; others leave a gap. Same in draw.js and schematic.js.
  function windings(part, g) {
    const n = part.pins.length / 2, left = g.left ?? 1, out = [];
    for (const side of [0, 1]) {
      const ids = [...Array(n).keys()].filter((w) => (w < left) === !side), meets = (i) => i && part.pins[2 * ids[i - 1] + 1] === part.pins[2 * ids[i]];
      let total = 0;
      ids.forEach((w, i) => { total += (i && !meets(i) ? 20 : 0) + 60; });
      let y = g.at[1] - total / 2;
      ids.forEach((w, i) => { if (i && !meets(i)) y += 20; out[w] = { side, x: g.at[0] + (side ? 40 : -40), top: y, bottom: y + 60 }; y += 60; });
    }
    return out;
  }

  function onSegment(p, a, b) {
    const [x, y] = p, [x1, y1] = a, [x2, y2] = b;
    if ((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1) !== 0) return false;
    return Math.min(x1, x2) <= x && x <= Math.max(x1, x2) && Math.min(y1, y2) <= y && y <= Math.max(y1, y2);
  }

  // drawing: a lesson's `drawing:`; parts: the circuit's parts (kind, pins).
  // Returns { net: { "R1.0" | "U1.out": netName }, problems: [string], junctions: [[x, y]], netAt(point) }.
  function connect(drawing, parts) {
    const parent = new Map(), find = (k) => { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); } return k; };
    const add = (k) => { if (!parent.has(k)) parent.set(k, k); return k; };
    const join = (a, b) => { const ra = find(add(a)), rb = find(add(b)); if (ra !== rb) parent.set(ra, rb); };
    const problems = [], degree = new Map(), bump = (k, n = 1) => degree.set(k, (degree.get(k) || 0) + n);

    const segments = [];
    for (const w of drawing.wires || []) {
      const pts = [];
      for (let i = 0; i < w.length; i += 2) pts.push([w[i], w[i + 1]]);
      for (let i = 0; i + 1 < pts.length; i++) {
        segments.push([pts[i], pts[i + 1]]);
        join(key(pts[i]), key(pts[i + 1]));
      }
      bump(key(pts[0])); bump(key(pts.at(-1)));
      for (const p of pts.slice(1, -1)) bump(key(p), 2); // a corner: two wire ends meeting
    }

    // Anything that lands on a wire joins it. A wire end or pin landing partway along a wire makes a T;
    // a label or ground symbol there doesn't (`tee` false).
    const touch = (p, tee = true) => {
      const k = add(key(p));
      for (const [a, b] of segments) {
        if (onSegment(p, a, b)) {
          join(k, key(a));
          if (tee && key(a) !== k && key(b) !== k) bump(k, 2);
        }
      }
      return k;
    };
    for (const k of [...parent.keys()]) touch(k.split(",").map(Number));

    // Pins.
    const pinAt = {};
    for (const [pid, g] of Object.entries(drawing.parts || {})) {
      const part = parts[pid];
      if (!part) { problems.push(`the drawing has ${pid}, which isn't in the circuit`); continue; }
      const pts = pinPoints(part, g);
      for (const [pin, p] of Object.entries(pts)) {
        const ref = `${pid}.${pin}`;
        if (!p) { problems.push(`${ref}: the drawing doesn't show where this pin connects`); continue; }
        pinAt[ref] = touch(p);
        bump(key(p));
      }
      if (part.kind === "opamp") pinAt[`${pid}.power`] = add(`label:${g.power || "+9 V"}`);
    }
    for (const pid of Object.keys(parts)) if (!drawing.parts?.[pid]) problems.push(`${pid} is in the circuit but not in the drawing`);

    // Labels and grounds.
    const attached = new Set(); // points that end at a label or ground: not left in mid air
    for (const [x, y, text] of drawing.labels || []) { join(touch([x, y], false), `label:${text}`); attached.add(key([x, y])); }
    for (const [x, y] of drawing.grounds || []) { join(touch([x, y], false), "label:gnd"); attached.add(key([x, y])); }

    // Drafting checks.
    const dots = new Set((drawing.dots || []).map(key));
    for (const [k, n] of degree) {
      if (n === 1 && !attached.has(k)) problems.push(`at ${k}: something ends here with nothing to connect to`);
      if (n >= 3 && !dots.has(k)) problems.push(`at ${k}: ${n} things join here, so it needs a dot`);
    }
    for (const k of dots) if ((degree.get(k) || 0) < 3) problems.push(`at ${k}: a dot, but fewer than three things join there`);
    const junctions = [...degree].filter(([, n]) => n >= 3).map(([k]) => k.split(",").map(Number)); // where the dots belong

    // Name each net after its label if it has one, else after a point on it.
    const names = new Map();
    for (const k of parent.keys()) if (k.startsWith("label:")) names.set(find(k), k.slice(6));
    const net = {}, nameOf = (k) => names.get(find(k)) || `net@${find(k)}`;
    for (const [ref, k] of Object.entries(pinAt)) net[ref] = nameOf(k);
    // Which net a point on the drawing belongs to (a pin, a wire's end, corner or anywhere along it,
    // a label or a ground), or null if nothing is drawn there. What a probe touching it would reach.
    const netAt = (p) => {
      const k = key(p);
      if (parent.has(k)) return nameOf(k);
      const s = segments.find(([a, b]) => onSegment(p, a, b));
      return s ? nameOf(key(s[0])) : null;
    };
    return { net, problems, junctions, netAt };
  }

  // A circuit made from the drawing alone: each part keeps its kind, value and model, and its pins
  // take whatever the drawing connects them to. This is how the editor turns a drawing into
  // something the solver can run. Net names become the circuit's point names.
  function circuitFrom(drawing, parts, output = "Out") {
    const { net, problems, junctions, netAt } = connect(drawing, parts), names = new Map();
    const point = (n) => {
      if (n === "gnd") return "gnd";
      if (!names.has(n)) {
        const base = n.startsWith("net@") ? "p" : "n_" + n.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
        let name = base === "p" ? `p${names.size + 1}` : base;
        while ([...names.values()].includes(name)) name += "_";
        names.set(n, name);
      }
      return names.get(n);
    };
    const out = {};
    for (const [pid, p] of Object.entries(parts)) {
      const pins = Array.isArray(p.pins) ? p.pins.map((_, i) => point(net[`${pid}.${i}`])) : Object.fromEntries(Object.keys(p.pins).map((k) => [k, point(net[`${pid}.${k}`])]));
      out[pid] = { ...p, pins };
    }
    const found = Object.keys(net).find((ref) => net[ref] === output);
    // The circuit's point at a spot on the drawing, or null: nothing there, or a net no part connects to.
    const nodeAt = (p) => { const n = netAt(p); return n === "gnd" ? "gnd" : n === null ? null : names.get(n) ?? null; };
    return { parts: out, output: found ? point(output) : null, problems, junctions, net, netAt, nodeAt };
  }

  const api = { connect, circuitFrom, pinPoints, key };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Schematic = api;
})(typeof self !== "undefined" ? self : this);
