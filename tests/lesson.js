// Fills in every formula in a lesson, the way the page does, and works out each question's
// textbook answer and the simulator's answer. Reads the lesson's JSON on stdin.
const K = require("../site/lessonkit.js");
let text = "";
process.stdin.on("data", (d) => (text += d)).on("end", () => {
  const lesson = JSON.parse(text), doc = lesson.circuit, report = [];
  let settings = {};
  for (const step of lesson.steps) {
    settings = { ...settings, ...(step.set || {}) };
    const c = step.compare || {};
    const compare = c.stock ? {} : c.settings ? { ...settings, ...c.settings } : null;
    const extra = { input_volts: lesson.input_volts, tone: step.tone ?? lesson.tone, scope: step.scope ?? lesson.scope };
    const e = K.env(doc, settings, compare, extra), r = { id: step.id, text: {} };
    try {
      for (const key of ["lead", "now", "try"]) if (step[key]) r.text[key] = K.fill(step[key], e);
      for (const part of [...(step.after || []), ...(step.engineer || [])]) r.text[part.title] = K.fill(part.text, e);
      if (step.predict) {
        const q = step.predict, qe = K.env(doc, { ...settings, ...(q.set || {}) }, null, extra);
        const answer = K.calc(q.answer, qe), check = K.calc(q.check, qe);
        qe.vars.answer = answer; qe.vars.check = check;
        r.question = { ask: K.fill(q.ask, qe), answer, check, agree: q.agree ?? 0.15, explain: K.fill(q.explain, qe) };
      }
    } catch (err) { r.error = String(err.message || err); }
    report.push(r);
  }
  process.stdout.write(JSON.stringify(report));
});
