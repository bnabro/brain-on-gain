/* What the visitor has done, kept in this browser only. Accounts will replace this later.
   { depth: "player" | "engineer", lessons: { id: { player: true, engineer: true, answered: { stepId: true } } } } */
(function (root) {
  const KEY = "brainongain.progress";
  function read() {
    try { return { depth: "player", lessons: {}, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; }
    catch { return { depth: "player", lessons: {} }; }
  }
  function write(p) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private browsing: just don't remember */ } }
  function update(change) { const p = read(); change(p); write(p); return p; }
  const lesson = (p, id) => (p.lessons[id] ??= { answered: {} });
  root.Progress = {
    read,
    depth: () => read().depth,
    setDepth: (d) => update((p) => { p.depth = d; }),
    finished: (id, depth) => update((p) => { lesson(p, id)[depth] = true; }),
    answered: (id, step) => update((p) => { lesson(p, id).answered[step] = true; }),
  };
})(typeof self !== "undefined" ? self : this);
