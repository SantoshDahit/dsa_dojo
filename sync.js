/* Optional Google sign-in: saves DSA Dojo progress, review history, notes and your code to Firestore (dsa/{uid})
   and merges it between devices. Same design as the KIIP study page.
   The config only names the Firebase project. Access is limited by the rules in firestore.rules. */
const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
const CONFIG = {
  apiKey: 'AIzaSyAeLcsO-PwW8q6pKH1stBpLSnXcjOBPlqk',
  authDomain: 'kiip-study-a1fdc.firebaseapp.com',
  projectId: 'kiip-study-a1fdc',
  appId: '1:182216271827:web:6443e6c87b69afacb8b126'
};
const COL = 'dsa';                 // Firestore collection: dsa/{uid}
const LS = localStorage, P = 'academy:';
/* stays on the device: language choice and the visualizer scratch code */
const SKIP = new Set([P + 'lang', P + 'vizcode', P + 'vizex']);
const mine = k => k.startsWith(P) && !SKIP.has(k);
const isCode = k => k.startsWith(P + 'code:');
const LIMIT = 900000;              // a Firestore document holds at most 1 MiB

/* ---------- merge ---------- */
const isO = v => v && typeof v === 'object' && !Array.isArray(v);
const canon = v => JSON.stringify(v, (_, x) => isO(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
const eq = (a, b) => canon(a) === canon(b);
/* b = last synced copy on this device, l = this device now, r = online copy */
function merge(b, l, r, path = []) {
  if (eq(l, r) || eq(r, b)) return l;
  if (eq(l, b)) return r;
  if (l === undefined) return r;
  if (r === undefined) return l;
  const top = path[0] || '', sub = path[1] || '';
  // notes: keep the one written last
  if (top === P + 'notes' && path.length === 2 && isO(l) && isO(r)) return String(l.updatedAt || '') >= String(r.updatedAt || '') ? l : r;
  // a problem in review: keep the one further along, then the later due date
  if (top === P + 'progress' && sub === 'review' && path.length === 3 && isO(l) && isO(r))
    return (l.stage || 0) !== (r.stage || 0) ? ((l.stage || 0) > (r.stage || 0) ? l : r) : (String(l.due) >= String(r.due) ? l : r);
  // quiz result: keep the better score
  if (top === P + 'progress' && sub === 'quiz' && path.length === 3 && isO(l) && isO(r)) return (l.pct ?? 0) >= (r.pct ?? 0) ? l : r;
  if (Array.isArray(l) && Array.isArray(r)) {
    const gone = new Set((Array.isArray(b) ? b : []).filter(x => !l.includes(x) || !r.includes(x)));
    return [...new Set([...r, ...l])].filter(x => !gone.has(x)).sort();
  }
  if (isO(l) && isO(r)) {
    const o = {};
    for (const k of new Set([...Object.keys(r), ...Object.keys(l)])) {
      const v = merge(isO(b) ? b[k] : undefined, l[k], r[k], [...path, k]);
      if (v !== undefined) o[k] = v;
    }
    return o;
  }
  if (typeof l === 'number' && typeof r === 'number') return Math.max(l, r);
  if (typeof l === 'boolean' && typeof r === 'boolean') return l || r;
  return b === undefined ? r : l;
}

/* ---------- this browser ---------- */
const parse = (t, d) => { try { return JSON.parse(t); } catch (e) { return d; } };
let codeLeftOut = false;
function snap() {
  const o = {};
  for (let i = 0; i < LS.length; i++) { const k = LS.key(i); if (mine(k)) { const v = parse(LS.getItem(k)); if (v !== undefined) o[k] = v; } }
  // too big for one document: keep progress and notes, leave saved code on this device
  codeLeftOut = JSON.stringify(o).length > LIMIT;
  if (codeLeftOut) Object.keys(o).forEach(k => { if (isCode(k)) delete o[k]; });
  return o;
}
const rawSet = Storage.prototype.setItem;
const getBase = () => parse(LS.getItem('dsync_base'), {}) || {};
const setBase = o => rawSet.call(LS, 'dsync_base', JSON.stringify(o));
let quiet = false;
Storage.prototype.setItem = function (k, v) { rawSet.call(this, k, v); if (this === LS && user && !quiet && mine(String(k))) later(); };

/* The app keeps progress in memory, so online changes are written only together with a reload. */
function apply(next, seen) {
  if (!eq(snap(), seen)) { later(); return; }
  quiet = true;
  try {
    Object.keys(seen).forEach(k => { if (!(k in next)) LS.removeItem(k); });
    Object.entries(next).forEach(([k, v]) => { if (!eq(v, seen[k])) rawSet.call(LS, k, JSON.stringify(v)); });
    setBase(next);
  } catch (e) { quiet = false; show('error', 'This browser has no space left to store the progress.'); return; }
  sessionStorage.setItem('dsync_at', Date.now());
  location.reload();
}
/* never reload while you are coding, in a quiz, or stepping through the visualizer */
const busy = () => /^#(p-|visualizer)/.test(location.hash) || !!document.querySelector('#quiz fieldset');
let touched = false;
['pointerdown', 'keydown'].forEach(t => addEventListener(t, () => { touched = true; }, { capture: true, passive: true }));

/* ---------- online ---------- */
let fb = null, user = null, timer = 0, running = false, again = false, waiting = null, state = 'out', note = '';
let loading = null;
const load = () => loading || (loading = (async () => {
  const [a, au, fs] = await Promise.all(['app', 'auth', 'firestore-lite'].map(n => import(SDK + 'firebase-' + n + '.js')));
  const app = a.initializeApp(CONFIG), auth = au.getAuth(app);
  fb = { au, fs, auth, db: fs.getFirestore(app) };
  au.onAuthStateChanged(auth, onUser);
})().catch(e => { loading = null; throw e; }));

const later = (ms = 3000) => { clearTimeout(timer); timer = setTimeout(() => sync(), ms); };
async function sync(force) {
  if (!user || !fb) return;
  if (running) { again = true; return; }
  running = true; clearTimeout(timer); show('saving');
  const me = user.uid;
  try {
    let L, M;
    await fb.fs.runTransaction(fb.db, async tx => {
      const ref = fb.fs.doc(fb.db, COL, me), s = await tx.get(ref);
      L = snap();
      const R = s.exists() ? parse(s.data().d, {}) : {};
      M = merge(s.exists() ? getBase() : {}, L, R) || {};
      if (JSON.stringify(M).length > LIMIT) Object.keys(M).forEach(k => { if (isCode(k)) delete M[k]; });
      if (!s.exists() || !eq(M, R)) tx.set(ref, { v: 1, d: JSON.stringify(M), at: fb.fs.serverTimestamp() });
    });
    if (!user || user.uid !== me) return;
    setBase(L); rawSet.call(LS, 'dsync_uid', me);
    const same = eq(Object.fromEntries(Object.entries(M).filter(([k]) => !(codeLeftOut && isCode(k)))), L);
    if (same) { waiting = null; show('saved'); }
    else {
      waiting = [M, L];
      const justDid = Date.now() - (+sessionStorage.getItem('dsync_at') || 0) < 15000;
      if (force || (!touched && !busy() && !justDid)) apply(M, L); else show('waiting');
    }
  } catch (e) {
    const c = String(e && e.code || '');
    show('error', /permission-denied/.test(c) ? 'The online storage refused access. Your progress is still safe in this browser.'
      : !navigator.onLine || /unavailable|network/.test(c) ? 'You are offline. Your progress will be saved when you are back online.'
      : 'Could not save online right now. Your progress is still safe in this browser.');
  } finally { running = false; if (again) { again = false; later(); } }
}

let clicked = false;
async function onUser(u) {
  user = u;
  if (!u) { LS.removeItem('dsync_on'); show('out'); return; }
  rawSet.call(LS, 'dsync_on', '1');
  const owner = LS.getItem('dsync_uid');
  if (owner && owner !== u.uid) {
    if (!confirm('The progress in this browser belongs to another Google account. Continue and replace it with the progress of ' + (u.email || 'this account') + '?')) { await fb.au.signOut(fb.auth); return; }
    quiet = true; Object.keys(snap()).forEach(k => LS.removeItem(k)); for (let i = LS.length - 1; i >= 0; i--) { const k = LS.key(i); if (k && isCode(k)) LS.removeItem(k); } quiet = false;
    LS.removeItem('dsync_base'); LS.removeItem('dsync_uid');
    await sync(true); if (!waiting) location.reload(); return;
  }
  const f = clicked; clicked = false; await sync(f);
}
async function signIn(btn) {
  btn.disabled = true;
  try { await load(); clicked = true; await fb.au.signInWithPopup(fb.auth, new fb.au.GoogleAuthProvider()); }
  catch (e) {
    clicked = false; const c = String(e && e.code || '');
    if (!/popup-closed|cancelled-popup/.test(c)) show('out', /popup-blocked/.test(c) ? 'Your browser blocked the sign-in window. Press the button once more, or allow pop-ups for this site.'
      : /unauthorized-domain/.test(c) ? 'This web address is not allowed to sign in yet. Add it under Authentication → Settings → Authorized domains in Firebase.'
      : 'Sign-in did not work. Check your internet. If you opened this page inside another app (such as KakaoTalk), open it in Chrome or Safari.');
  }
  btn.disabled = false;
}

/* ---------- the card (Today and Progress pages render <section data-sync-card>) ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function show(st, msg) { state = st; note = msg || ''; document.querySelectorAll('[data-sync-card]').forEach(paint); }
function paint(el) {
  if (state === 'out') {
    el.innerHTML = `<h3>Save your progress online</h3>
      <p class="muted" style="margin:6px 0 10px">Sign in with Google to keep your solved problems, review history, notes and code, and to continue on your phone or another computer. Without signing in, everything stays in this browser only.</p>
      ${note ? `<p class="sync-err">${esc(note)}</p>` : ''}
      <div class="btns"><button type="button" class="btn red" data-sy="in">Sign in with Google</button></div>`;
    return;
  }
  const head = { saving: 'Saving…', saved: 'Progress saved ✓', waiting: 'New progress from your other device', error: 'Not saved online yet' }[state];
  const body = state === 'error' ? note : state === 'waiting' ? 'Load it when you are ready. The page will reload.'
    : 'It saves by itself. Sign in with the same account on your other devices to continue there.' + (codeLeftOut ? ' Your saved code is too large to upload, so code stays in this browser; progress and notes are saved.' : '');
  el.innerHTML = `<h3>${esc(head)}</h3>
    <p class="muted" style="margin:6px 0 4px">Signed in as <b>${esc(user && user.email || 'your Google account')}</b></p>
    <p class="${state === 'error' ? 'sync-err' : 'muted'}" style="margin:0 0 10px">${esc(body)}</p>
    <div class="btns">${state === 'waiting' ? '<button type="button" class="btn red" data-sy="load">Load it now</button>' : ''}${state === 'error' ? '<button type="button" class="btn" data-sy="retry">Try again</button>' : ''}<button type="button" class="btn ghost" data-sy="off">Sign out</button></div>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-sy]'); if (!b) return;
  const a = b.dataset.sy;
  if (a === 'in') signIn(b);
  else if (a === 'load') sync(true);
  else if (a === 'retry') sync();
  else if (a === 'off') (async () => { await sync(); await fb.au.signOut(fb.auth); })();
});
/* paint each new card the app renders; load Firebase as soon as a card appears, so the sign-in window opens without delay */
new MutationObserver(() => {
  const cards = document.querySelectorAll('[data-sync-card]:not([data-painted])');
  cards.forEach(c => { c.setAttribute('data-painted', ''); paint(c); });
  if (cards.length) load().catch(() => {});
}).observe(document.getElementById('main'), { childList: true, subtree: true });
document.addEventListener('visibilitychange', () => { if (!user) return; if (document.hidden) { if (!eq(snap(), getBase())) sync(); } else { touched = false; sync(); } });
addEventListener('online', () => sync());
addEventListener('hashchange', () => { if (waiting && !busy() && !touched) sync(); });
if (LS.getItem('dsync_on')) { state = 'saving'; load().catch(() => show('out')); }
