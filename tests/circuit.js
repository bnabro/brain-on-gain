// Runs site/circuit.js from the tests: reads a job as JSON on stdin, prints the result.
// job.oversample false steps once per sample instead of four times.
const Circuit = require("../site/circuit.js"), Sound = require("../site/sound.js");
let text = "";
process.stdin.on("data", (d) => (text += d)).on("end", () => {
  const job = JSON.parse(text), result = {};
  if (job.freqs) result.gain = Circuit.response(job.doc, job.settings, job.freqs);
  if (job.input) {
    const fine = job.oversample !== false;
    const r = Circuit.run(job.doc, job.settings, Float64Array.from(job.input), Sound.RATE, fine ? Sound.OVER : 1, fine ? Sound : null);
    result.out = Array.from(r.out); result.withinRails = r.withinRails;
  }
  process.stdout.write(JSON.stringify(result));
});
