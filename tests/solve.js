// Reads {params, dry} as JSON on stdin, writes {stage, out, gain} for the tests.
const S = require("../site/solver.js");
const { params, dry, freqs } = JSON.parse(require("fs").readFileSync(0, "utf8"));
const p = { ...S.STOCK, ...params }, r = S.solve(Float32Array.from(dry), p);
process.stdout.write(JSON.stringify({ stage: [...r.stage], out: [...r.out], gain: (freqs || []).map((f) => S.gain(p, f)) }));
