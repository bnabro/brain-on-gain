/* The overdrive lesson works in plain settings: "add the bass capacitor", "LEDs", "no tone section".
   This turns those into a version of circuits/tube-screamer/circuit.yaml for circuit.js to solve.
   Runs on the page, in the worker, and in Node for the tests. */
(function (root) {
  const C = root.Circuit || (typeof require !== "undefined" ? require("./circuit.js") : null);

  // What the lesson starts from. rf is the drive resistor in total: the fixed 51k plus the knob.
  const STOCK = { input: 0.3, amp: true, rf: 301e3, rg: 4700, cg: 47e-9, cf: 51e-12, diodes: "si", tone: 0.5 };
  const MODELS = { si: "1N914", ge: "germanium", led: "red-led", uneven: "1N914" };
  const TONE_PARTS = ["R7", "C5", "R8", "TONE", "R9", "C6", "U2", "R11"];

  // p.amp false: a plain wire (returns null). p.cg null: that capacitor replaced by a wire.
  // p.cf null: not fitted. p.tone null: no tone section, else 0 dark to 1 bright.
  function pedal(base, p) {
    if (!p.amp) return null;
    const parts = { ...base.parts }, set = (id, change) => { parts[id] = { ...parts[id], ...change }; };
    const settings = {
      RG: p.rg,
      // the page works in resistance; the knob's position depends on its taper
      DRIVE: C.untaper(base.parts.DRIVE.taper, Math.max(0, Math.min(1, (p.rf - base.parts.RF.value) / base.parts.DRIVE.value))),
    };
    if (p.cg) settings.CG = p.cg;
    else { delete parts.CG; set("RG", { pins: ["n1", "vref"] }); } // the ground resistor goes straight to 4.5 V
    if (p.cf) settings.CF = p.cf; else delete parts.CF;
    if (p.diodes === "none") { delete parts.D1; delete parts.D2; }
    else {
      const model = base.diodes[MODELS[p.diodes]];
      set("D1", { model }); set("D2", { model });
      if (p.diodes === "uneven") { // two in a row one way, one the other
        set("D1", { pins: ["o1", "m"] });
        parts.D1B = { ...parts.D1, pins: ["m", "n1"], name: "Second clipping diode (top of the wave)" };
      }
    }
    if (p.tone == null) { for (const id of TONE_PARTS) delete parts[id]; set("C7", { pins: ["o1", "out"] }); }
    else settings.TONE = p.tone;
    return { doc: { ...base, parts }, settings };
  }

  // How much the clipping stage boosts a quiet note at each frequency. Remembered per setting,
  // since the lesson asks for the same curve many times while drawing.
  const seen = new Map();
  function gains(base, p, freqs) {
    const key = JSON.stringify([p, freqs.length, freqs[0], freqs[freqs.length - 1]]);
    if (!seen.has(key)) {
      if (seen.size > 50) seen.clear();
      const v = pedal(base, p);
      seen.set(key, v ? C.response(v.doc, v.settings, freqs, "o1") : freqs.map(() => 1));
    }
    return seen.get(key);
  }

  const api = { STOCK, pedal, gains };
  if (typeof module !== "undefined") module.exports = api; else root.Pedal = api;
})(typeof self !== "undefined" ? self : this);
