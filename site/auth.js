/* Signing in, and talking to the API as the person who signed in.

   Sign-in happens on Cognito's own pages, using the authorization code flow with PKCE: this
   page never sees a password, and needs no secret of its own. Tokens are kept in this
   browser's storage. The access token lasts an hour and is renewed with the refresh token,
   which lasts 30 days and is revoked when you sign out.

   config.json (written by the pipeline when it deploys) says where Cognito is. Without it,
   as when you run the site on your own machine, accounts just don't appear. */
(function (root) {
  const KEY = "brainongain.session", FLOW = "brainongain.signin";
  let config, refreshing = null;

  class SignedOut extends Error {}

  async function settings() {
    if (config !== undefined) return config;
    try {
      const r = await fetch("config.json", { cache: "no-store" });
      const c = r.ok ? await r.json() : {};
      config = c.cognitoDomain && c.clientId ? c : null;
    } catch { config = null; }
    return config;
  }

  const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const random = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
  const claims = (jwt) => { try { return JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); } catch { return {}; } };
  const callback = () => location.origin + "/signed-in.html";

  function session() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
  function keep(tokens, old = {}) {
    const s = { access: tokens.access_token, id: tokens.id_token || old.id, refresh: tokens.refresh_token || old.refresh, expires: Date.now() + tokens.expires_in * 1000 };
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage blocked: signed in for this page only */ }
    return s;
  }
  function forget() { try { localStorage.removeItem(KEY); } catch {} }

  async function tokenRequest(c, fields) {
    const r = await fetch(`https://${c.cognitoDomain}/oauth2/token`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: c.clientId, ...fields }),
    });
    if (!r.ok) throw new SignedOut("Cognito didn't accept that. Please sign in again.");
    return r.json();
  }

  async function signIn() {
    const c = await settings();
    if (!c) return;
    const verifier = random(48), state = random(16);
    const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    sessionStorage.setItem(FLOW, JSON.stringify({ verifier, state, back: location.pathname + location.search }));
    location.assign(`https://${c.cognitoDomain}/oauth2/authorize?` + new URLSearchParams({
      response_type: "code", client_id: c.clientId, redirect_uri: callback(), scope: "openid email",
      state, code_challenge: challenge, code_challenge_method: "S256",
    }));
  }

  // On signed-in.html: swap the one-time code for tokens, then say where to go back to.
  async function finish() {
    const q = new URLSearchParams(location.search), c = await settings();
    let flow = null;
    try { flow = JSON.parse(sessionStorage.getItem(FLOW)); } catch {}
    sessionStorage.removeItem(FLOW);
    if (!c) throw new Error("Accounts aren't set up on this copy of the site.");
    if (q.get("error")) throw new Error(q.get("error_description") || "Sign-in was cancelled.");
    if (!flow || !q.get("code") || q.get("state") !== flow.state) throw new Error("That sign-in link has expired. Please sign in again.");
    keep(await tokenRequest(c, { grant_type: "authorization_code", code: q.get("code"), redirect_uri: callback(), code_verifier: flow.verifier }));
    return flow.back && flow.back.startsWith("/") && !flow.back.startsWith("//") ? flow.back : "/course.html";
  }

  // A current access token, renewing it if it's about to run out. Null when signed out.
  async function token() {
    const s = session();
    if (!s) return null;
    if (s.expires - 60000 > Date.now()) return s.access;
    if (!s.refresh) { forget(); return null; }
    refreshing ??= (async () => {
      try { return keep(await tokenRequest(await settings(), { grant_type: "refresh_token", refresh_token: s.refresh }), s).access; }
      catch { forget(); return null; }
      finally { refreshing = null; }
    })();
    return refreshing;
  }

  async function signOut() {
    const c = await settings(), s = session();
    forget();
    if (!c) return location.reload();
    if (s?.refresh) {  // so the refresh token can't be used again, even if it was copied
      fetch(`https://${c.cognitoDomain}/oauth2/revoke`, { method: "POST", keepalive: true, headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: c.clientId, token: s.refresh }) }).catch(() => {});
    }
    location.assign(`https://${c.cognitoDomain}/logout?` + new URLSearchParams({ client_id: c.clientId, logout_uri: location.origin + "/" }));
  }

  // Call the API as the signed-in person. The database pauses when idle: while it wakes,
  // the API answers 503, and this waits and asks again, telling `waiting` so the page can say so.
  async function api(path, { method = "GET", body, waiting } = {}) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const t = await token();
      if (!t) throw new SignedOut("Sign in to do that.");
      const r = await fetch("/api" + path, {
        method, headers: { authorization: "Bearer " + t, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (r.status === 503) { waiting?.(); await new Promise((ok) => setTimeout(ok, 4000)); continue; }
      if (r.status === 401) { forget(); throw new SignedOut("Your sign-in has run out. Please sign in again."); }
      const reply = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(reply.error || "Something went wrong. Please try again.");
      return reply;
    }
    throw new Error("The database is taking a long time to wake up. Try again in a minute.");
  }

  const who = () => { const s = session(); return s ? claims(s.id).email || "Signed in" : null; };
  const signedIn = () => !!session();

  // Fill a header slot with "Sign in", or the person's email and "Sign out".
  async function mount(slot) {
    if (!slot || !(await settings())) return;
    const email = who();
    slot.innerHTML = email
      ? `<span class="who"></span> <button type="button" class="link" data-account="out">Sign out</button>`
      : `<button type="button" class="link" data-account="in">Sign in</button>`;
    if (email) slot.querySelector(".who").textContent = email;
    slot.onclick = (e) => { const a = e.target.closest("[data-account]")?.dataset.account; if (a === "in") signIn(); if (a === "out") signOut(); };
  }

  root.Account = { settings, signIn, finish, signOut, token, api, who, signedIn, mount, SignedOut };
})(typeof self !== "undefined" ? self : this);
