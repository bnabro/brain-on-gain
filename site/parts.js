/* The parts catalog on the page: which values and part numbers the editor offers, how values are
   printed, and the parts list (bill of materials). The same rules as engine/catalog.py, which
   tests/test_editor.py checks this against for every lesson. `cat` is dist/catalog.json. */
(function (root) {
  // Parts bought by part number, each tied to a simulation model: semiconductors and tubes.
  const SEMICONDUCTORS = ["diode", "transistor", "opamp", "triode", "pentode", "rectifier", "transformer"], LIMIT = 1e-6; // (and other parts bought by part number)
  const ORDER = ["resistor", "capacitor", "pot", "diode", "transistor", "opamp", "triode", "pentode", "rectifier", "transformer", "battery"];
  const same = (a, b) => Math.abs(a - b) <= LIMIT * Math.max(Math.abs(a), Math.abs(b));
  const g4 = (x) => String(Number(x.toPrecision(4))); // Python's "{:.4g}" for the numbers we print

  function show(kind, v) { // 4.7kΩ, 22nF, A100k, 9 V
    const scaled = (units) => {
      for (const [scale, mark] of units) if (v >= scale * (1 - LIMIT)) return g4(v / scale) + mark;
      const [scale, mark] = units.at(-1);
      return g4(v / scale) + mark;
    };
    if (kind === "resistor") return scaled([[1e6, "M"], [1e3, "k"], [1, ""]]) + "Ω";
    if (kind === "pot") return scaled([[1e6, "M"], [1e3, "k"], [1, ""]]);
    if (kind === "capacitor") return scaled([[1e-6, "µ"], [1e-9, "n"], [1e-12, "p"]]) + "F";
    if (kind === "battery") return `${Number(v.toPrecision(3))} V`;
    return String(Number(v.toPrecision(3)));
  }

  // Ceramic below 1 nF, film from 1 nF to 1 µF, electrolytic above, unless the part says otherwise.
  function capacitorType(part) {
    if (part.type) return part.type;
    const v = part.value;
    return v < 1e-9 * (1 - LIMIT) ? "ceramic" : v <= 1e-6 * (1 + LIMIT) ? "film" : "electrolytic";
  }
  function values(cat, kind, type) {
    if (kind === "capacitor") return type ? cat.capacitor[type].values : [...new Set(Object.values(cat.capacitor).flatMap((t) => t.values))].sort((a, b) => a - b);
    return cat[kind].values;
  }
  function nearest(list, v) { return list.reduce((best, o) => (Math.abs(Math.log(o / v)) < Math.abs(Math.log(best / v)) ? o : best), list[0]); }

  // The catalog part a diode, transistor or op amp stands for: its own `part`, or the first one using its model.
  function partNumber(cat, part) {
    if (part.part) return cat[part.kind][part.part] ? part.part : null;
    const model = part.model?.name ?? part.model;
    return Object.keys(cat[part.kind]).find((n) => cat[part.kind][n].model === String(model)) ?? null;
  }
  // Not on the parts list: the guitar, the ideal 4.5 V reference, and stand-ins for things outside the pedal.
  const isPart = (part) => !["input", "source", "mains"].includes(part.kind) && !part.stand_in;

  // Why a part isn't something you can buy, or null.
  function problem(cat, pid, part) {
    if (!isPart(part)) return null;
    const k = part.kind;
    if (SEMICONDUCTORS.includes(k)) return partNumber(cat, part) ? null : `${pid} isn't a part in the catalog`;
    if (k === "inductor") return `${pid}: the catalog has no inductors yet`;
    const list = k === "capacitor" ? cat.capacitor[capacitorType(part)]?.values : k === "resistor" && part.type ? cat.resistor.types?.[part.type]?.values : cat[k]?.values;
    if (!list) return `${pid}: there's no ${k} like that in the catalog`;
    if (!list.some((o) => same(o, part.value))) return `${pid}: ${show(k, part.value)} isn't a value you can buy`;
    if (k === "pot" && !((part.taper || "linear") in cat.pot.tapers)) return `${pid}: pots come with tapers ${Object.keys(cat.pot.tapers).join(", ")}`;
    return null;
  }

  // One row per distinct part: how many to buy, and which parts in the drawing they are.
  function bom(cat, parts) {
    const rows = new Map();
    for (const [pid, part] of Object.entries(parts)) {
      if (!isPart(part)) continue;
      const kind = part.kind;
      let key, row;
      if (SEMICONDUCTORS.includes(kind)) {
        const name = partNumber(cat, part), e = cat[kind][name];
        key = `${kind}|${name}`; row = { part: name, description: e.description, note: e.note || "", per: e.channels || 1 };
      } else if (kind === "capacitor") {
        const t = capacitorType(part), e = cat.capacitor[t];
        key = `${kind}|${t}|${part.value.toPrecision(12)}`; row = { part: show(kind, part.value), description: e.description, note: e.note || "" };
      } else if (kind === "resistor" && part.type) { // a bigger resistor, like 2 W
        const e = cat.resistor.types[part.type];
        key = `${kind}|${part.type}|${part.value.toPrecision(12)}`; row = { part: show(kind, part.value), description: e.description, note: e.note || "" };
      } else if (kind === "pot") {
        const taper = part.taper || "linear", letter = cat.pot.tapers[taper];
        key = `${kind}|${Math.round(part.value)}|${taper}`; row = { part: letter + show(kind, part.value), description: `${cat.pot.description}, ${taper} taper`, note: "" };
      } else {
        key = `${kind}|${part.value.toPrecision(12)}`; row = { part: show(kind, part.value), description: cat[kind]?.description ?? kind, note: "" };
      }
      if (!rows.has(key)) rows.set(key, { kind, ...row, refs: [] });
      rows.get(key).refs.push(pid);
    }
    const out = [];
    for (const r of rows.values()) {
      const per = r.per || 1;
      delete r.per;
      r.quantity = Math.ceil(r.refs.length / per);
      if (per > 1 && r.refs.length > 1) {
        const shared = r.refs.length === 2 ? "One chip holds both " + r.refs.join(" and ") : `Each chip holds ${per} of these`;
        r.note = (r.note ? r.note + " " : "") + shared + ".";
      }
      out.push(r);
    }
    return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.refs[0] < b.refs[0] ? -1 : a.refs[0] > b.refs[0] ? 1 : 0));
  }

  // The parts list as a spreadsheet. Quoted throughout; a leading = + - @ is defused so a
  // spreadsheet never runs a cell as a formula.
  function csv(rows) {
    const cell = (v) => { let s = String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const lines = [["Quantity", "Part", "Description", "Where it goes", "Note"], ...rows.map((r) => [r.quantity, r.part, r.description, r.refs.join(" "), r.note])];
    return lines.map((l) => l.map(cell).join(",")).join("\r\n") + "\r\n";
  }

  const api = { show, capacitorType, values, nearest, partNumber, isPart, problem, bom, csv, same, SEMICONDUCTORS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Parts = api;
})(typeof self !== "undefined" ? self : this);
