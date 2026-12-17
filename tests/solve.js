// Plays a riff through the overdrive lesson's circuit, the way the site does, for the tests.
// Reads {doc, params, dry, freqs} as JSON on stdin, writes {stage, out, gain}.
const Sound = require("../site/sound.js"), Circuit = require("../site/circuit.js"), Pedal = require("../site/pedal.js");
const { doc, params, dry, freqs } = JSON.parse(require("fs").readFileSync(0, "utf8"));
const p = { ...Pedal.STOCK, ...params }, v = Pedal.pedal(doc, p), x = Float64Array.from(dry);
const r = Circuit.run(v.doc, v.settings, x, Sound.RATE, Sound.OVER, Sound, ["o1"]);
const bias = doc.parts.BIAS.value;
process.stdout.write(JSON.stringify({
  stage: Array.from(r.watched.o1, (o) => o - bias), out: Array.from(r.out),
  gain: freqs && freqs.length ? Pedal.gains(doc, p, freqs) : [],
}));
