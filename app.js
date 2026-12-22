{
"use strict";
// =====================================================================================
// Code Dojo Academy — lessons, quick checks, drills, judge, dry-run visualizer, review,
// notes and progress. Course content: data.json + quiz.json. State: db (with a local fallback).
// =====================================================================================
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = u => (typeof u === "string" && u.startsWith("https://")) ? u : null;
const norm = s => String(s ?? "").replace(/\r/g, "").split("\n").map(l => l.replace(/\s+$/, "")).join("\n").replace(/^\n+|\n+$/g, "").trim();
const pad = n => String(n).padStart(2, "0");
const dstr = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const today = () => dstr(new Date());
const addDays = (n, from) => { const d = from ? new Date(from + "T12:00:00") : new Date(); d.setDate(d.getDate() + n); return dstr(d); };
const LEVEL = { 1: "easy", 2: "medium", 3: "hard" };
const LEVEL_XP = { 1: 20, 2: 30, 3: 50 };
const GAPS = [1, 3, 7, 21];
const HAS_AI = !!(window.claude && window.claude.use);
// Optional local Java judge (java_judge.py on your own computer). Change the port here and in java_judge.py together.
const JAVA_JUDGE = "http://127.0.0.1:7777";
function withTimeout(p, ms) { return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]); }
const LS = {
  get(k, d) { try { const v = localStorage.getItem("academy:" + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("academy:" + k, JSON.stringify(v)); } catch (e) {} }
};

let COURSE = null, QUIZ = {};
const MOD = {}, PROB = {};
let ORDER = [];
let GENERATED = [];
let lang = LS.get("lang", "py");
const STARTER = {
  py: "import sys\n\ndef main():\n    data = sys.stdin.read().split()\n    # your code here\n\nmain()\n",
  java: "import java.util.*;\nimport java.io.*;\n\npublic class Main {\n    public static void main(String[] args) throws IOException {\n        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));\n        // your code here\n    }\n}\n"
};

// =====================================================================================
// Store
// =====================================================================================
const EMPTY = () => ({ solved: {}, attempts: {}, help: {}, quiz: {}, lessons: {}, days: [], activity: {}, solvedOn: {},
  review: {}, reviewsDone: 0, unlocked: {}, flags: {}, settings: { unlockAll: true, goal: 3 } });
const S = {
  db: null, uid: "me", p: EMPTY(), notes: {}, chain: Promise.resolve(), timer: null,
  safeId(s) { return String(s).replace(/[^A-Za-z0-9_\-]/g, "_").slice(0, 140) || "me"; },
  async init() {
    this.p = merge(EMPTY(), LS.get("progress", {}));
    this.notes = LS.get("notes", {});
    try {
      const use = window.claude && window.claude.use;
      if (!use) return;
      const [db, user] = await Promise.all([use("db"), use("user")]);
      if (!db) return;
      const id = user ? await user.id() : null;
      this.uid = this.safeId(id || "me");
      this.db = db;
      const snap = await withTimeout(db.doc("progress/" + this.uid).get(), 10000);
      if (snap && snap.exists) this.p = merge(this.p, JSON.parse(JSON.stringify(snap.data())));
      try {
        const qs = await withTimeout(db.collection("notes").where("uid", "==", this.uid).get(), 10000);
        qs.docs.forEach(d => { const n = d.data(); if (n && n.key) this.notes[n.key] = { text: String(n.text || ""), title: String(n.title || ""), updatedAt: String(n.updatedAt || "") }; });
      } catch (e) { console.warn("notes", e); }
      try {
        const qs = await withTimeout(db.collection("generated").orderBy("createdAt", "desc").limit(200).get(), 10000);
        GENERATED = qs.docs.map(d => Object.assign({ id: d.id }, d.data()));
        GENERATED.forEach(g => { PROB["g-" + g.id] = genToProblem(g); });
      } catch (e) { console.warn("generated", e); }
    } catch (e) { console.warn("db unavailable", e); }
  },
  save() {
    LS.set("progress", this.p);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.db) return;
      const body = JSON.parse(JSON.stringify(this.p)); body.updatedAt = new Date().toISOString();
      this.chain = this.chain.then(() => this.db.doc("progress/" + this.uid).set(body)).catch(e => console.warn("save", e));
    }, 500);
  },
  act(n = 1) {
    const d = today();
    if (!this.p.days.includes(d)) { this.p.days.push(d); this.p.days = this.p.days.slice(-800); }
    this.p.activity[d] = (this.p.activity[d] || 0) + n;
  },
  saveNote(key, title, text) {
    const n = { text, title, updatedAt: new Date().toISOString() };
    this.notes[key] = n; LS.set("notes", this.notes);
    if (!this.db) return Promise.resolve();
    const id = this.safeId(this.uid + "__" + key);
    this.chain = this.chain.then(() => this.db.collection("notes").doc(id).set(Object.assign({ uid: this.uid, key }, n))).catch(e => console.warn("note", e));
    return this.chain;
  }
};
function merge(a, b) {
  const out = Object.assign({}, a);
  for (const [k, v] of Object.entries(b || {})) {
    if (Array.isArray(v)) out[k] = [...new Set([...(a[k] || []), ...v])].sort();
    else if (v && typeof v === "object") out[k] = Object.assign({}, a[k] || {}, v);
    else if (typeof v === "number" && typeof a[k] === "number") out[k] = Math.max(a[k], v);
    else out[k] = v;
  }
  return out;
}

// ---------- derived progress
const solved = pid => !!S.p.solved[pid];
const solvedHow = pid => { const s = S.p.solved[pid]; return !s ? null : s.py ? "py" : "java"; };
const need = mid => Math.max(1, Math.min(10, Math.ceil(MOD[mid].problems.length / 2)));   // big topics: 10 solved is enough to finish
const doneCount = mid => MOD[mid].problems.filter(solved).length;
// Quick check: best score in percent (-1 = never taken). Old saves stored "x of 3".
const quizBest = mid => { const q = S.p.quiz[mid]; if (!q) return -1; return q.pct ?? Math.round(100 * (q.best ?? 0) / 3); };
const QUIZ_N = 10, QUIZ_PASS = 70;
const quizPassed = mid => quizBest(mid) >= QUIZ_PASS;
const lessonRead = mid => !!S.p.lessons[mid];
const isDone = mid => quizPassed(mid) && doneCount(mid) >= need(mid);
const isBank = mid => String(MOD[mid].track).startsWith("Problem bank");
function modState(mid) {
  if (isDone(mid)) return "done";
  if (isBank(mid)) return "open";
  const i = ORDER.indexOf(mid);
  const prev = ORDER[i - 1];
  const open = i === 0 || S.p.settings.unlockAll || S.p.unlocked[mid] || lessonRead(mid) || doneCount(mid) > 0 ||
    (prev && (isDone(prev) || quizBest(prev) === 100));
  if (!open) return "locked";
  return mid === currentMod() ? "now" : "open";
}
function currentMod() { return ORDER.find(m => !isDone(m) && !isBank(m)) || null; }
function streak() {
  const set = new Set(S.p.days); let n = 0; const d = new Date();
  if (!set.has(today())) d.setDate(d.getDate() - 1);
  while (set.has(dstr(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function xp() {
  let x = Object.keys(S.p.lessons).length * 10;
  x += Object.keys(S.p.quiz).filter(m => quizPassed(m)).length * 20;
  for (const pid of Object.keys(S.p.solved)) x += LEVEL_XP[(PROB[pid] || {}).level] || 20;
  x += (S.p.reviewsDone || 0) * 15;
  return x;
}
const levelOf = x => ({ lv: Math.floor(x / 250) + 1, into: x % 250 });
const dueReviews = () => Object.entries(S.p.review).filter(([pid, r]) => PROB[pid] && r.due <= today()).map(([pid]) => pid);
function updateBadge() {
  const n = dueReviews().length, b = $("#due-badge");
  b.hidden = !n; b.textContent = n;
}

// =====================================================================================
// Python in the page (Pyodide, hosted with the site)
// =====================================================================================
const HARNESS = `
import sys, io, time, traceback, json, types
from collections import deque

def __dojo_run(code, inp, tl):
    out = io.StringIO()
    old_in, old_out = sys.stdin, sys.stdout
    sys.stdin = io.TextIOWrapper(io.BytesIO(inp.encode("utf-8")), encoding="utf-8")
    sys.stdout = out
    start = time.time()
    count = [0]
    def tracer(frame, event, arg):
        count[0] += 1
        if (count[0] & 2047) == 0 and time.time() - start > tl:
            raise TimeoutError("time limit")
        return tracer
    status, err = "AC", ""
    try:
        sys.settrace(tracer)
        exec(compile(code, "solution.py", "exec"), {"__name__": "__main__"})
    except SystemExit:
        pass
    except TimeoutError:
        status = "TLE"
    except RecursionError:
        status, err = "RE", "RecursionError: too deep. Use a loop or BFS instead of deep recursion."
    except BaseException:
        status = "RE"
        lines = traceback.format_exc().splitlines()
        err = chr(10).join([l for l in lines if "__dojo" not in l and "<exec>" not in l][-8:])
    finally:
        sys.settrace(None)
        sys.stdin, sys.stdout = old_in, old_out
    return [status, out.getvalue()[:5000000], err, round(time.time() - start, 3)]

def __dojo_rep(v, depth=0):
    if v is None or isinstance(v, (bool, int, float)):
        return {"t": "v", "v": repr(v)}
    if isinstance(v, str):
        return {"t": "v", "v": repr(v if len(v) <= 60 else v[:57] + "...")}
    if depth >= 2:
        return {"t": "v", "v": "..."}
    if isinstance(v, (list, tuple, deque)):
        kind = "list" if isinstance(v, list) else ("tuple" if isinstance(v, tuple) else "deque")
        return {"t": "seq", "k": kind, "v": [__dojo_rep(x, depth + 1) for x in list(v)[:40]], "n": len(v)}
    if isinstance(v, (set, frozenset)):
        try:
            items = sorted(v)
        except Exception:
            items = list(v)
        return {"t": "seq", "k": "set", "v": [__dojo_rep(x, depth + 1) for x in items[:40]], "n": len(v)}
    if isinstance(v, dict):
        return {"t": "dict", "v": [[__dojo_rep(k, depth + 1), __dojo_rep(x, depth + 1)] for k, x in list(v.items())[:40]], "n": len(v)}
    if hasattr(v, "__dict__") and not isinstance(v, (types.ModuleType, type, types.FunctionType)):
        return {"t": "obj", "k": type(v).__name__, "v": [[k, __dojo_rep(x, depth + 1)] for k, x in list(vars(v).items())[:20]]}
    return {"t": "v", "v": repr(v)[:60]}

def __dojo_vars(f):
    res = []
    for k, v in f.f_locals.items():
        if k.startswith("__"):
            continue
        if isinstance(v, (types.ModuleType, types.FunctionType, type, types.BuiltinFunctionType)):
            continue
        res.append([k, __dojo_rep(v)])
    return res

class __DojoStop(Exception):
    pass

def __dojo_trace(code, inp, max_steps):
    steps = []
    out = io.StringIO()
    old_in, old_out = sys.stdin, sys.stdout
    sys.stdin = io.TextIOWrapper(io.BytesIO(inp.encode("utf-8")), encoding="utf-8")
    sys.stdout = out
    def snap(frame, event, arg):
        stack = []
        f = frame
        while f is not None:
            if f.f_code.co_filename == "<viz>":
                name = "main program" if f.f_code.co_name == "<module>" else f.f_code.co_name + "()"
                stack.append({"fn": name, "vars": __dojo_vars(f)})
            f = f.f_back
        stack.reverse()
        st = {"line": frame.f_lineno, "ev": event, "stack": stack, "out": out.getvalue()[-3000:]}
        if event == "return":
            st["ret"] = __dojo_rep(arg)
        steps.append(st)
        if len(steps) >= max_steps:
            raise __DojoStop()
    def tracer(frame, event, arg):
        if frame.f_code.co_filename != "<viz>":
            return None
        if event in ("line", "return"):
            snap(frame, event, arg)
        return tracer
    status, err = "done", ""
    try:
        sys.settrace(tracer)
        exec(compile(code, "<viz>", "exec"), {"__name__": "__main__"})
    except __DojoStop:
        status = "limit"
    except SystemExit:
        pass
    except BaseException as e:
        status = "error"
        err = type(e).__name__ + ": " + str(e)
    finally:
        sys.settrace(None)
        sys.stdin, sys.stdout = old_in, old_out
    return json.dumps({"steps": steps, "status": status, "err": err, "out": out.getvalue()[-5000:]})
`;
function buildZip(entries) {
  const T = buildZip.t || (buildZip.t = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })());
  const crc = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const enc = new TextEncoder(); const parts = [], central = []; let off = 0;
  for (const [path, text] of entries) {
    const name = enc.encode(path), data = text == null ? new Uint8Array(0) : enc.encode(text), c = crc(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint32(14, c, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
    parts.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint32(16, c, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(38, text == null ? 0x10 : 0, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), name);
    off += 30 + name.length + data.length;
  }
  const cd = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, cd, true); end.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0)); let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}
const Py = {
  inst: null, loading: null,
  load(onStatus) {
    if (this.inst) return Promise.resolve(this.inst);
    if (!this.loading) {
      this.loading = (async () => {
        const base = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/";
        onStatus && onStatus("Loading Python (first time takes 10–30 seconds)…");
        await new Promise((res, rej) => {
          if (window.loadPyodide) return res();
          const s = document.createElement("script"); s.src = base + "pyodide.js";
          s.onload = res; s.onerror = () => rej(new Error("Could not download Python. Reload the page and try again."));
          document.head.appendChild(s);
        });
        onStatus && onStatus("Starting Python…");
        const py = await withTimeout(window.loadPyodide({ indexURL: base }), 90000)
          .catch(e => { throw new Error(e && e.message === "timeout" ? "Python took too long to start. Reload the page and try again." : "Python could not start: " + (e && e.message || e)); });
        py.runPython(HARNESS);
        this.inst = py; return py;
      })().catch(e => { this.loading = null; throw e; });
    }
    return this.loading;
  },
  async run(code, input, tl) {
    const py = await this.load();
    const fn = py.globals.get("__dojo_run"); const r = fn(code, input, tl); const a = r.toJs(); r.destroy(); fn.destroy();
    return { status: a[0], out: a[1], err: a[2], time: a[3] };
  },
  async trace(code, input, max) {
    const py = await this.load();
    const fn = py.globals.get("__dojo_trace"); const s = fn(code, input, max || 1500); fn.destroy();
    return JSON.parse(s);
  }
};

// =====================================================================================
// AI instructor (Claude, through the page's "sample" capability)
// =====================================================================================
const AI = {
  fn: undefined,
  async get() { if (this.fn === undefined) { try { this.fn = window.claude && window.claude.use ? await window.claude.use("sample") : null; } catch (e) { this.fn = null; } } return this.fn; },
  persona: "You are Santosh's personal coding instructor inside his learning platform 'DSA Dojo'. Santosh is a Java/Spring Boot backend engineer (about 2.5 years) who wants to pass coding interviews and grow into competitive programming and AI/ML with Python. He goes blank when starting problems, so teach the steps and the plan before code. Use SIMPLE, plain English with short sentences. Be warm and direct. Never condescending.",
  async ask(prompt, el, opts = {}) {
    const fn = await this.get();
    if (!fn) { el.textContent = "The AI instructor isn't available in this view. Open the page on claude.ai to use it."; return null; }
    el.textContent = "Thinking…";
    try {
      const r = await fn([{ role: "user", content: this.persona + "\n\n" + prompt }], {
        onText: ({ text }) => { if (!opts.silent) el.textContent = text; }, cache: false, modelTier: opts.tier || "default"
      });
      if (!opts.silent) el.textContent = r.text;
      return r.text;
    } catch (e) {
      el.textContent = e && e.code === "rate_limited" ? "The instructor is busy. Wait a minute and try again."
        : e && e.code === "not_granted" ? "The AI instructor needs your permission. Allow it when asked, then try again."
        : "Something went wrong asking the instructor: " + (e && e.message ? e.message : e);
      return null;
    }
  },
  json(text) {
    if (!text) return null;
    const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    const raw = m ? m[1] : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
    try { return JSON.parse(raw); } catch (e) { return null; }
  }
};
const langName = () => lang === "py" ? "Python" : "Java";
function brief(p) {
  return `PROBLEM "${p.title}" (${LEVEL[p.level] || "custom"}):\n${p.text}\n\nSAMPLES:\n` +
    (p.samples || []).map((t, i) => `#${i + 1} input:\n${t.in}\nexpected:\n${t.out}`).join("\n\n");
}
function progressSummary() {
  const per = ORDER.map(m => `${MOD[m].title}: ${modState(m)}, quiz ${Math.max(0, quizBest(m))}%, drills ${doneCount(m)}/${MOD[m].problems.length}`).join("; ");
  const weak = Object.entries(S.p.attempts).filter(([pid, n]) => n >= 3 && !solved(pid)).map(([pid]) => (PROB[pid] || {}).title).filter(Boolean);
  return `Solved ${Object.keys(S.p.solved).length} problems. Streak ${streak()} days. Reviews due ${dueReviews().length}. Modules: ${per}. Struggling with: ${weak.join(", ") || "none"}.`;
}

// =====================================================================================
// Shared UI bits
// =====================================================================================
const ytq = q => "https://www.youtube.com/results?search_query=" + encodeURIComponent(q);
function videoHtml(q) {
  return `<div class="links vids"><span class="muted" style="font-size:14px;align-self:center">▶ Watch:</span>` +
    [["YouTube", q + " DSA explained"], ["take U forward", "take U forward " + q], ["NeetCode", "NeetCode " + q]]
      .map(([n, x]) => `<a href="${esc(ytq(x))}" target="_blank" rel="noopener">${esc(n)} ↗</a>`).join("") + `</div>`;
}
function linksHtml(links) {
  const ok = (links || []).filter(l => safeUrl(l.url));
  return ok.length ? `<div class="links">${ok.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.name)} ↗</a>`).join("")}</div>` : "";
}
function dot(pid) {
  const h = solvedHow(pid);
  return !h ? `<span class="dot" aria-label="not solved"></span>` : h === "py" ? `<span class="dot ok" aria-label="solved in Python">✓</span>` : `<span class="dot ai" aria-label="solved in Java">✓</span>`;
}
function probRow(p, extra = "") {
  return `<li><a href="#p-${esc(p.id)}">${dot(p.id)}<span class="t">${esc(p.title)}</span>${extra}<span class="pill l${p.level}">${LEVEL[p.level] || ""}</span></a></li>`;
}
function confirmInline(btn, msg) {
  if (btn.dataset.armed === "1") { btn.dataset.armed = ""; btn.textContent = btn.dataset.label; return true; }
  btn.dataset.label = btn.textContent; btn.dataset.armed = "1"; btn.textContent = msg;
  setTimeout(() => { if (btn.dataset.armed === "1") { btn.dataset.armed = ""; btn.textContent = btn.dataset.label; } }, 4000);
  return false;
}
function askBox(id, placeholder) {
  return `<form class="ask ai-only" id="${id}-f"><label class="sr" for="${id}-q">Question</label><input id="${id}-q" placeholder="${esc(placeholder)}"><button class="btn red">Ask</button></form><div class="ai-out" id="${id}-o" aria-live="polite"></div>`;
}
function bindAsk(id, build) {
  $("#" + id + "-f").addEventListener("submit", e => { e.preventDefault(); const q = $("#" + id + "-q").value.trim(); if (q) AI.ask(build(q), $("#" + id + "-o")); });
}
function nextActionFor(mid) {
  if (!mid) return null;
  const m = MOD[mid];
  if (!lessonRead(mid)) return { label: "Read the lesson", href: "#m-" + mid, tab: "lesson", step: 0 };
  if (!quizPassed(mid)) return { label: "Take the quick check", href: "#m-" + mid, tab: "quiz", step: 1 };
  const pid = m.problems.find(p => !solved(p));
  return { label: "Solve: " + PROB[pid].title, href: "#p-" + pid, step: 2 };
}
function stepsHtml(mid) {
  const st = [lessonRead(mid), quizPassed(mid), doneCount(mid) >= need(mid)];
  const now = st.indexOf(false);
  const labels = ["Read the lesson", `Pass the quick check (best ${Math.max(0, quizBest(mid))}%, need ${QUIZ_PASS}%)`, `Solve drills (${doneCount(mid)}/${need(mid)} needed)`];
  return `<ol class="steps">${labels.map((l, i) => `<li class="${st[i] ? "done" : i === now ? "now" : ""}"><span class="n">${st[i] ? "✓" : i + 1}</span><span>${esc(l)}</span></li>`).join("")}</ol>`;
}

// =====================================================================================
// Views
// =====================================================================================
const V = {};
let pageCleanup = null;

V.today = () => {
  const cm = currentMod(), act = nextActionFor(cm);
  const x = xp(), L = levelOf(x);
  const goal = S.p.settings.goal || 3, doneToday = S.p.solvedOn[today()] || 0;
  const due = dueReviews();
  const weak = Object.entries(S.p.attempts).filter(([pid, n]) => n >= 3 && !solved(pid) && PROB[pid]).map(([pid]) => PROB[pid]).slice(0, 5);
  $("#main").innerHTML = `<div class="view">
    <div><h1>Good to see you, Santosh</h1><p class="lead">One clear next step, then practice. Python is judged right here in the page. Java is judged for real by the small judge on your computer (start <code>java_judge.py</code>).</p></div>
    <section class="hero" aria-label="Next step">
      <div class="go">
        ${cm ? `<span class="kicker"><span class="lamp" aria-hidden="true"></span>Next step · ${esc(MOD[cm].track)}</span>
        <h2>${esc(MOD[cm].title)}</h2>
        ${stepsHtml(cm)}
        <div class="btns"><a class="btn red" href="${act.href}" id="go-next">${esc(act.label)} →</a><a class="btn ghost" href="#course">See the whole path</a></div>`
        : `<h2>You finished the whole path!</h2><p>Keep your skills sharp with reviews.</p><div class="btns"><a class="btn red" href="#review">Go to review</a></div>`}
      </div>
      <div class="gauge">
        <div class="stat"><span>Today's goal</span><b>${doneToday} / ${goal} problems</b><div class="bar"><i style="width:${Math.min(100, 100 * doneToday / goal)}%"></i></div></div>
        <div class="stat"><span>Level ${L.lv} · ${x} XP</span><div class="bar"><i style="width:${100 * L.into / 250}%;background:var(--red)"></i></div></div>
        <div class="stat"><span>Day streak</span><b>${streak()} day${streak() === 1 ? "" : "s"}</b></div>
      </div>
    </section>
    <div class="grid">
      <section class="card"><h3>Review due (${due.length})</h3>
        ${due.length ? `<p class="muted" style="margin:6px 0 10px">Solve these again from memory. This is what makes them stick.</p><ul class="plist">${due.slice(0, 5).map(pid => probRow(PROB[pid])).join("")}</ul><div class="btns" style="margin-top:10px"><a class="btn red" href="#review">Start review</a></div>`
        : `<p class="muted">Nothing due. Problems you struggle with come back here after 1, 3, 7 and 21 days.</p>`}
      </section>
      <section class="card"><h3>Weak spots</h3>
        ${weak.length ? `<ul class="plist" style="margin-top:10px">${weak.map(p => probRow(p)).join("")}</ul>` : `<p class="muted">No problem with 3+ failed tries. Nice.</p>`}
      </section>
    </div>
    <section class="steel ai-only"><h3 style="margin-bottom:10px">Ask your instructor</h3>${askBox("home", "e.g. What should I practise this week? / Explain prefix sums simply")}</section>
    <section class="card"><h3>Practise outside too</h3><p class="muted" style="margin:6px 0 10px">Every lesson links matching problems. Good starting places:</p>
      ${linksHtml([{ name: "CodingBat Java Array-1", url: "https://codingbat.com/java/Array-1" }, { name: "CodingBat Python List-1", url: "https://codingbat.com/python/List-1" }, { name: "NeetCode roadmap", url: "https://neetcode.io/roadmap" }, { name: "AtCoder Beginners Selection", url: "https://atcoder.jp/contests/abs" }, { name: "CSES Problem Set", url: "https://cses.fi/problemset/" }])}</section>
  </div>`;
  const g = $("#go-next"); if (g && act && act.tab) g.addEventListener("click", () => { MODTAB[cm] = act.tab; });
  bindAsk("home", q => `Santosh asks: "${q}"\n\nHis progress: ${progressSummary()}\nAnswer in under 200 words. If you recommend practice, name modules of this course.`);
};

V.course = () => {
  const html = COURSE.tracks.map(t => {
    const mods = ORDER.filter(m => MOD[m].track === t);
    const d = mods.filter(isDone).length;
    return `<section class="track"><h2><span>${esc(t)}</span><span class="pill">${d}/${mods.length} done</span></h2><ul class="mods">` +
      mods.map(mid => {
        const st = modState(mid), m = MOD[mid], idx = mods.indexOf(mid) + 1;
        const icon = st === "done" ? "✓" : st === "locked" ? `<svg width="14" height="14" viewBox="0 0 24 24" aria-label="locked"><path d="M7 10V7a5 5 0 0 1 10 0v3" fill="none" stroke="currentColor" stroke-width="2.5"/><rect x="5" y="10" width="14" height="11" rx="2" fill="currentColor"/></svg>` : idx;
        const pct = 100 * Math.min(doneCount(mid), need(mid)) / need(mid);
        return `<li class="${st === "locked" ? "locked" : ""}"><a href="#m-${mid}"><span class="ico ${st}">${icon}</span>
          <span><span class="t">${esc(m.title)}</span><br><span class="sub">${st === "locked" ? "Locked · finish the step before" : `Lesson ${lessonRead(mid) ? "✓" : "–"} · Quick check ${Math.max(0, quizBest(mid))}% · Drills ${doneCount(mid)}/${m.problems.length}`}</span></span>
          <span class="mini"><span class="bar" style="margin:0"><i style="width:${pct}%"></i></span></span></a></li>`;
      }).join("") + `</ul></section>`;
  }).join("");
  const jump = `<div class="btns" style="margin-top:-6px"><a class="btn ghost" href="#patmap" data-jump="patmap">DSA pattern map</a><a class="btn ghost" href="#clues" data-jump="clues">How to pick a pattern</a></div>`;
  $("#main").innerHTML = `<div class="view"><div><h1>Your course path</h1><p class="lead">Start with the warm-up basics, then the DSA topics in the DSA Yatra order. Each one: read the lesson, pass the quick check (70%), then solve half of its problems (at most 10), easy to hard. Any topic can be opened at any time.</p></div>${jump}${html}${patternMapHtml()}</div>`;
  $$("[data-pm]").forEach(b => b.addEventListener("click", () => openPatSheet(b.dataset.pm, b)));
  $$("[data-jump]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); $("#" + a.dataset.jump).scrollIntoView({ block: "start" }); }));
};

// ---------- DSA pattern map (from the "Python DSA to AI engineer" cheat sheets, split into DSA Yatra topics)
// pats: [name, when to use, try (example problems, separated by "; "), children?]
const PATTERNS = {
  "array": { kind: "ds", pats: [
    ["Traverse + best so far", "One pass, keep max / min / count as you go.", "Second largest distinct; Check if array is sorted and rotated"],
    ["Prefix sum", "Many \"sum of a subarray\" questions.", "Count subarrays with sum K; Product of Array Except Self"],
    ["Kadane's", "Best (max) contiguous subarray.", "Maximum subarray sum (Kadane); Maximum product subarray"],
    ["In-place moves", "Rotate, reverse or shift without extra space.", "Rotate array right by k; Move zeroes to the end"],
    ["Matrix traversal", "2D grid, spiral or rotate.", "Spiral order of a matrix; Rotate Image; Set matrix zeroes"]]},
  "string": { kind: "ds", pats: [
    ["Count characters", "Use Counter or a list of 26 letters.", "Valid Anagram; First unique character"],
    ["Two pointers on a string", "Compare from both ends.", "Valid Palindrome; Reverse words in a sentence"],
    ["Expand around center", "Palindromes inside a string.", "Longest Palindromic Substring; Count palindromic substrings"],
    ["Build with a list, join once", "Strings are immutable: append parts, then \"\".join().", "Compress repeated letters; Longest Common Prefix"],
    ["Pattern matching", "Find a word inside text (KMP / Z for speed).", "Implement strStr(); Repeated String Match"]]},
  "hashmap": { kind: "ds", pats: [
    ["Seen before? (set)", "You need fast \"have I seen this?\".", "Contains Duplicate; Longest Consecutive Sequence"],
    ["Value → index (dict)", "Find a partner for each item.", "Two Sum"],
    ["Count with Counter", "Count letters or numbers in one line.", "Valid Anagram; Top K Frequent Elements; Majority Element"],
    ["Group by a key", "Same sorted word / same signature go together.", "Group Anagrams"],
    ["Prefix sum + hash map", "\"Subarray with sum k\" counts.", "Count subarrays with sum K"]]},
  "math": { kind: "basics", pats: [
    ["Digits", "n % 10 gives the last digit, n // 10 removes it.", "Reverse Integer; Palindrome Number; Add Digits"],
    ["Primes & factors", "Only loop i while i * i <= n. Sieve for many primes.", "Count Primes; Prime factorisation"],
    ["GCD & LCM", "Euclid: gcd(a, b) = gcd(b, a % b). LCM = a * b // gcd.", "GCD and LCM of a list"],
    ["Power, mod, log", "Fast power halves b each step. Answers mod 10**9 + 7.", "Fast power; Integer square root"]]},
  "recursion": { kind: "tq", pats: [
    ["Base case + smaller call", "Every call must move toward the base case.", "Fibonacci with memo; Power of Two"],
    ["Recursion on the answer", "f(n) built from f(n - 1) or f(n / 2).", "Fast power; K-th symbol in the grammar"],
    ["Include or exclude", "Each item: take it or skip it.", "All subsets; Count subsets with sum K"],
    ["Divide and conquer", "Split in halves, solve both, combine.", "Merge sort; All results of adding parentheses"]]},
  "sorting": { kind: "tq", pats: [
    ["Sort first, then scan", "Order makes neighbours meaningful.", "Merge overlapping intervals; Pairs with the minimum difference"],
    ["Custom key / comparator", "Sort by your own rule.", "Largest number from the list; Sort by frequency"],
    ["Counting / bucket sort", "Small value range: count instead of compare.", "Sort 0s, 1s and 2s; Top K Frequent Elements"],
    ["Merge sort ideas", "Count inversions while merging.", "Sort List; Count inversions"]]},
  "binary-search": { kind: "tq", pats: [
    ["On a sorted array", "Find an item or a boundary in O(log n).", "Binary Search; Search Insert Position; First and last position"],
    ["Rotated / peak", "One half is always sorted: decide which.", "Search in a rotated sorted list; Minimum in a rotated sorted list; Find Peak Element"],
    ["On the answer", "\"Minimum speed / capacity so that...\" The answer range is sorted.", "Minimum eating speed; Ship packages within D days; Spread the cows (max of the min distance)"]]},
  "two-pointers": { kind: "tq", pats: [
    ["Opposite ends", "Sorted array, or compare from both sides.", "Pair sum in a sorted list; Container With Most Water; Valid Palindrome"],
    ["Same direction (read / write)", "Remove or move items in place.", "Remove duplicates in place; Move zeroes to the end"],
    ["Fix one + two pointers", "Find triplets or quadruplets.", "Three numbers that sum to zero; 4Sum"],
    ["Merge two sorted lists", "One pointer in each array.", "Merge two sorted lists; Squares of a sorted list"]]},
  "sliding-window": { kind: "tq", pats: [
    ["Fixed size", "Window size k is given.", "Maximum Average Subarray; Hidden anagram in a string"],
    ["Variable size", "Longest or shortest contiguous part that meets a rule.", "Longest substring without repeats; Minimum Window Substring; Longest Repeating Character Replacement"],
    ["Count with at-most trick", "Exactly k = atMost(k) - atMost(k - 1).", "Subarrays with exactly k different numbers; Binary subarrays with a given sum"]]},
  "stack": { kind: "ds", pats: [
    ["Stack matching", "Brackets, undo, nested things.", "Valid brackets; Decode a string"],
    ["Expression evaluation", "Numbers and operators in order.", "Evaluate Reverse Polish Notation; Basic calculator (+, −, brackets)"],
    ["Stack with extra info", "Keep the min (or more) next to each item.", "Min Stack; Asteroid Collision"]]},
  "monotonic-stack": { kind: "tq", pats: [
    ["Next greater / smaller", "Pop while the new item beats the top.", "Next Greater Element; Daily Temperatures; Stock span"],
    ["Area / range by nearest smaller", "Each bar extends to the nearest smaller on both sides.", "Largest rectangle in a histogram; Maximal Rectangle; Trapping Rain Water"],
    ["Remove to make smallest", "Greedy pop while it helps.", "Remove K Digits; Find the Most Competitive Subsequence"]]},
  "queue": { kind: "ds", pats: [
    ["Queue / deque basics", "Process in arrival order.", "Queue using two stacks; Circular queue; Recent calls counter"],
    ["Monotonic deque", "Window max / min in O(n).", "Sliding Window Maximum"],
    ["Simulation in rounds", "Each turn takes from the front, puts at the back.", "Find the Winner of the Circular Game; Task Scheduler"]]},
  "linked-list": { kind: "ds", pats: [
    ["Fast & slow pointers", "Find the middle or a cycle.", "Detect a cycle in a linked list; Middle of a linked list; Linked List Cycle II"],
    ["Reverse in place", "Reverse all or part of a list.", "Reverse a linked list; Reorder a linked list; Reverse nodes in groups of k"],
    ["Dummy node + merge", "Build a new list safely.", "Merge Two Sorted Lists; Add Two Numbers"],
    ["Gap of n nodes", "Move one pointer n steps first.", "Remove the k-th node from the end"]]},
  "heap": { kind: "ds", pats: [
    ["Top K", "K largest, smallest, or most frequent.", "K-th largest; Top K Frequent Elements; K closest points to the origin"],
    ["Two heaps", "Running median.", "Median of a number stream"],
    ["K-way merge", "Merge many sorted lists.", "Merge k Sorted Lists"],
    ["Greedy with a heap", "Always take the best available next.", "Task Scheduler; Last Stone Weight"]]},
  "tree": { kind: "ds", pats: [
    ["DFS (recursion)", "Answer comes from left + right children.", "Maximum depth of a binary tree; Diameter of a binary tree; Invert Binary Tree"],
    ["BFS (level order)", "Level by level, or nearest node.", "Tree level order; Right side view"],
    ["BST property", "Left < node < right. In-order is sorted.", "Validate a binary search tree; K-th smallest in a BST"],
    ["Build / serialize", "Rebuild from traversals, or save as a string.", "Rebuild a tree from preorder and inorder; Serialize and Deserialize Binary Tree"],
    ["Lowest common ancestor", "Where the two paths split.", "Lowest common ancestor"]]},
  "trie": { kind: "ds", pats: [
    ["Prefix tree", "Prefix search on words.", "Implement a trie; Longest common prefix"],
    ["Wildcard search", "DFS through the trie for '.'.", "Word search with wildcard '.'"],
    ["Trie + grid DFS", "Search many words at once.", "Word Search II"],
    ["Bitwise trie", "Max XOR of two numbers.", "Maximum XOR of two numbers"]]},
  "bfs": { kind: "tq", pats: [
    ["Shortest path, no weights", "BFS from the start; first visit = shortest.", "Word Ladder; Shortest path in a maze"],
    ["Multi-source BFS", "Start from many cells at once.", "Rotting oranges (multi-source BFS); Distance to the nearest 0"],
    ["0-1 BFS", "Edges of weight 0 or 1: use a deque.", "Minimum Cost to Make at Least One Valid Path"]]},
  "graph": { kind: "ds", pats: [
    ["DFS / BFS on grid", "Islands, flood fill, spreading.", "Count islands; Flood Fill; Max area of an island"],
    ["Topological sort", "Tasks with dependencies (order).", "Topological order (Kahn's algorithm); Course schedule: fewest semesters"],
    ["Union find", "Connected groups, redundant edge.", "Redundant Connection; Number of Provinces"],
    ["Shortest path, weights", "Dijkstra with a heap; Bellman-Ford with negative edges.", "Network Delay Time; Cheapest Flights Within K Stops"],
    ["Minimum spanning tree", "Connect everything as cheaply as possible.", "Min Cost to Connect All Points"]]},
  "backtracking": { kind: "tq", pats: [
    ["Subsets", "Include or skip each item.", "All subsets; Subsets II"],
    ["Permutations", "Every order of items.", "All permutations"],
    ["Combinations", "Pick items to hit a target.", "Combination Sum; Phone keypad letter combinations"],
    ["Board search", "Try a cell, recurse, undo.", "N-Queens; Sudoku Solver; Word search in a grid"]]},
  "greedy": { kind: "tq", pats: [
    ["Take the best choice now", "Safe when a local best never hurts later.", "Jump Game; Gas station circuit; Assign Cookies"],
    ["Intervals", "Sort by start or end, then merge or count overlaps.", "Merge overlapping intervals; Non-overlapping Intervals; Insert an interval"],
    ["Sort + pair up", "Match smallest with smallest (or largest).", "Boats to Save People; Two City Scheduling"]]},
  "dynamic-programming": { kind: "tq", pats: [
    ["1D DP", "Answer at i depends on earlier i.", "Climbing Stairs; House Robber; Fewest coins"],
    ["2D DP", "Two strings or a grid.", "Longest Common Subsequence; Edit Distance; Unique paths in a grid"],
    ["Knapsack", "Pick items with a limit.", "Partition Equal Subset Sum; Target Sum; Coin change II (number of ways)"],
    ["LIS", "Longest increasing subsequence and friends.", "Longest Increasing Subsequence"],
    ["Interval / partition DP", "Best way to split a range.", "Burst Balloons; Palindrome Partitioning II"]]}
};
const KIND = { ds: ["Data structure", "what you have"], tq: ["Technique", "how you solve it"], basics: ["Basics", ""] };
// clue → pattern → topic (from "How to pick a pattern")
const CLUES = [
  ["The array is sorted", "Binary search or two pointers", ["binary-search", "two-pointers"]],
  ["\"Contiguous subarray / substring\", longest or shortest", "Sliding window", ["sliding-window"]],
  ["\"Sum of a subarray equals k\"", "Prefix sum + hash map", ["array", "hashmap"]],
  ["\"Have I seen it?\", count, or pairs", "Hash map / set", ["hashmap"]],
  ["Pairs or triplets that add up to a target", "Two pointers (after sorting)", ["two-pointers"]],
  ["\"Top K\", \"K largest / smallest\"", "Heap", ["heap"]],
  ["\"Next greater / smaller element\"", "Monotonic stack", ["monotonic-stack"]],
  ["Brackets, nesting, undo", "Stack", ["stack"]],
  ["Max / min of every window of size k", "Monotonic deque", ["queue"]],
  ["Linked list middle or cycle", "Fast & slow pointers", ["linked-list"]],
  ["Tree: answer uses left and right child", "DFS recursion", ["tree"]],
  ["Tree: level by level", "BFS with deque", ["tree", "bfs"]],
  ["Words sharing a prefix", "Trie", ["trie"]],
  ["Grid or network, \"connected\", \"spread\"", "Graph DFS / BFS", ["graph", "bfs"]],
  ["Tasks with prerequisites", "Topological sort", ["graph"]],
  ["Shortest path, no weights / with weights", "BFS / Dijkstra", ["bfs", "graph"]],
  ["\"All combinations / subsets / permutations\"", "Backtracking", ["backtracking"]],
  ["\"How many ways\" or \"min / max cost\"", "Dynamic programming", ["dynamic-programming"]],
  ["\"Minimum X so that it works\"", "Binary search on the answer", ["binary-search"]],
  ["Overlapping ranges", "Sort + intervals merge", ["greedy", "sorting"]],
  ["Digits, primes, GCD, \"mod 10^9+7\"", "Math", ["math"]],
  ["The same smaller problem again and again", "Recursion (then memoize)", ["recursion", "dynamic-programming"]]
];
const normT = s => String(s).toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9]+/g, " ").trim();
let TITLE_IDX = null;
function findProb(name, mid) {
  if (!TITLE_IDX) { TITLE_IDX = {}; for (const pid in PROB) { const k = normT(PROB[pid].title); (TITLE_IDX[k] = TITLE_IDX[k] || []).push(pid); } }
  const hits = TITLE_IDX[normT(name)] || [];
  return hits.find(p => PROB[p].module === mid) || hits[0] || null;
}
function tryLinks(list, mid) {
  return list.split("; ").map(n => { const pid = findProb(n, mid);
    return pid ? `<a href="#p-${pid}">${esc(n)}</a>${solved(pid) ? " ✓" : ""}` : `<a href="https://leetcode.com/problemset/?search=${encodeURIComponent(n)}" target="_blank" rel="noopener">${esc(n)} ↗</a>`; }).join(", ");
}
function patTree(mid) {
  const P = PATTERNS[mid]; if (!P) return "";
  const leaf = p => `<li><div class="tn">${esc(p[0])}</div>${p[1] ? `<div class="tw">${esc(p[1])}</div>` : ""}${p[2] ? `<div class="tx"><b>Try:</b> ${tryLinks(p[2], mid)}</div>` : ""}${p[3] ? `<ul>${p[3].map(leaf).join("")}</ul>` : ""}</li>`;
  return `<ul class="ptree"><li class="root"><div class="tn">${esc(MOD[mid].title)}</div><ul>${P.pats.map(leaf).join("")}</ul></li></ul>`;
}
function clueList(mid) {
  const cs = CLUES.filter(c => c[2].includes(mid)); if (!cs.length) return "";
  return `<ul class="cl">${cs.map(c => `<li><span>${esc(c[0])}</span><b>${esc(c[1])}</b></li>`).join("")}</ul>`;
}
function patCard(mid) {
  if (!PATTERNS[mid]) return "";
  return `<section class="card"><h3 style="margin-bottom:6px">Patterns in this topic</h3>
    <p class="muted" style="margin:0 0 10px;font-size:14px">Learn to spot these. Problems marked with a link are on this site.</p>${patTree(mid)}
    ${clueList(mid) ? `<h3 style="margin:14px 0 8px;font-size:15px" class="muted">Clues in the question</h3>${clueList(mid)}` : ""}</section>`;
}
function patternMapHtml() {
  const mids = ORDER.filter(m => PATTERNS[m]);
  const tiles = mids.map((mid, i) => { const P = PATTERNS[mid], m = MOD[mid];
    return `<button type="button" class="ptile" data-pm="${mid}" aria-haspopup="dialog">
      <span class="trow"><span class="tnum">${i + 1}</span><span class="kind ${P.kind}">${KIND[P.kind][0]}</span></span>
      <span class="ttl">${esc(m.title)}</span>
      <span class="tpats">${P.pats.map(p => `<span class="chip">${esc(p[0])}</span>`).join("")}</span>
      <span class="tcnt">${doneCount(mid)} / ${m.problems.length} solved</span></button>`; }).join("");
  const rows = CLUES.map(c => `<tr><td>${esc(c[0])}</td><td>${esc(c[1])}</td><td>${c[2].map(k => `<a href="#m-${k}">${esc(MOD[k].title)}</a>`).join(", ")}</td></tr>`).join("");
  return `<section class="track" id="patmap"><h2><span>DSA pattern map</span></h2>
    <p class="muted" style="margin:0 0 8px">Tap a topic to see its patterns, the clues that point to it, and problems to try.</p>
    <p class="legend"><span class="kind ds">Data structure</span> = what you have. <span class="kind tq">Technique</span> = how you solve it.</p>
    <div class="pmap">${tiles}</div></section>
    <section class="track" id="clues"><h2><span>How to pick a pattern</span></h2>
    <p class="muted" style="margin:0 0 8px">Read the question and look for these clues.</p>
    <div class="scrollx"><table class="clue"><thead><tr><th>If you see…</th><th>Try</th><th>Topic</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}
function openPatSheet(mid, origin) {
  const m = MOD[mid]; let ov = $("#psheet");
  if (!ov) { ov = document.createElement("div"); ov.id = "psheet"; ov.className = "pov"; ov.hidden = true; document.body.append(ov);
    ov.addEventListener("click", e => { if (e.target === ov || e.target.closest("[data-close]") || e.target.closest("a")) closePatSheet(); });
    document.addEventListener("keydown", e => { if (e.key === "Escape") closePatSheet(); }); }
  ov._origin = origin || null;
  ov.innerHTML = `<div class="psh" role="dialog" aria-modal="true" aria-labelledby="pshT"><div class="pshead"><h2 id="pshT">${esc(m.title)}</h2>
    <button type="button" class="btn ghost" data-close aria-label="Close">✕</button></div>
    <p class="muted" style="margin:0 0 10px">${esc(m.summary)}</p>
    ${patTree(mid)}
    ${clueList(mid) ? `<h3 class="muted" style="margin:16px 0 8px;font-size:15px">Clues in the question</h3>${clueList(mid)}` : ""}
    <div class="btns" style="margin-top:16px"><a class="btn red" href="#m-${mid}">Open the topic →</a><a class="btn ghost" href="#m-${mid}" data-drills="${mid}">Problems (${doneCount(mid)}/${m.problems.length})</a></div></div>`;
  const d = $("[data-drills]", ov); if (d) d.addEventListener("click", () => { MODTAB[mid] = "drills"; });
  ov.hidden = false; document.body.classList.add("lock"); $("[data-close]", ov).focus({ preventScroll: true });
}
function closePatSheet() { const ov = $("#psheet"); if (!ov || ov.hidden) return; ov.hidden = true; document.body.classList.remove("lock"); if (ov._origin && ov._origin.isConnected) ov._origin.focus({ preventScroll: true }); }

// ---------- module page
const MODTAB = {};
V.module = mid => {
  const m = MOD[mid]; if (!m) return V.course();
  const st = modState(mid);
  const idx = ORDER.indexOf(mid), prev = ORDER[idx - 1], next = ORDER[idx + 1];
  let tab = MODTAB[mid] || (!lessonRead(mid) ? "lesson" : !quizPassed(mid) ? "quiz" : "drills");
  const tabs = [["lesson", `1 Lesson${lessonRead(mid) ? " ✓" : ""}`], ["quiz", `2 Quick check ${quizPassed(mid) ? "✓" : Math.max(0, quizBest(mid)) + "%"}`], ["drills", `3 Drills ${doneCount(mid)}/${m.problems.length}`], ["notes", "Notes" + (S.notes["m-" + mid] && S.notes["m-" + mid].text ? " ●" : "")]];
  $("#main").innerHTML = `<div class="view">
    <div class="crumb"><a href="#course">Topics</a> / ${esc(m.track)} / ${ORDER.filter(x => MOD[x].track === m.track).indexOf(mid) + 1}</div>
    <div><h1>${esc(m.title)}</h1><p class="lead">${esc(m.summary)}</p></div>
    ${st === "locked" ? `<div class="banner warn">This lesson unlocks after you finish “${esc(MOD[prev].title)}”. You can still open it now. <button class="btn" type="button" id="unlock" style="margin-left:8px">Open anyway</button></div>` : ""}
    <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" type="button" data-tab="${k}" aria-selected="${k === tab}">${esc(l)}</button>`).join("")}</div>
    <div id="tabbody"></div>
    <div class="btns">${prev ? `<a class="btn ghost" href="#m-${prev}">← ${esc(MOD[prev].title)}</a>` : ""}${next ? `<a class="btn ghost" href="#m-${next}">${esc(MOD[next].title)} →</a>` : ""}</div>
  </div>`;
  if ($("#unlock")) $("#unlock").addEventListener("click", () => { S.p.unlocked[mid] = true; S.save(); V.module(mid); });
  $$(".tabs button").forEach(b => b.addEventListener("click", () => { MODTAB[mid] = b.dataset.tab; V.module(mid); }));
  ({ lesson: tabLesson, quiz: tabQuiz, drills: tabDrills, notes: tabNotes })[tab](mid);
};
function tabLesson(mid) {
  const m = MOD[mid];
  $("#tabbody").innerHTML = `<div class="view">
    <article class="card lesson">${m.lesson}</article>
    ${patCard(mid)}
    <div class="btns"><button class="btn red" type="button" id="read-done">${lessonRead(mid) ? "Go to the quick check →" : "I've read it → take the quick check"}</button></div>
    <section class="steel ai-only"><h3 style="margin-bottom:10px">Questions about this lesson?</h3>
      <div class="btns ai-only" style="margin-bottom:10px"><button class="btn ghost" type="button" id="simpler">Explain it more simply</button><button class="btn ghost" type="button" id="example">Show one more worked example</button></div>
      ${askBox("mod", "e.g. Why does the loop stop at n - 1?")}</section>
    <section class="card"><h3 style="margin-bottom:10px">Videos on this topic</h3>${videoHtml(m.title + (m.track === "DSA topics" ? " pattern" : ""))}</section>
    ${m.links.length ? `<section class="card"><h3 style="margin-bottom:10px">More practice on LeetCode / CSES / Codeforces / CodingBat</h3>${linksHtml(m.links)}</section>` : ""}
  </div>`;
  const text = $(".lesson").innerText.slice(0, 6000);
  $("#read-done").addEventListener("click", () => {
    if (!lessonRead(mid)) { S.p.lessons[mid] = today(); S.act(); S.save(); }
    MODTAB[mid] = "quiz"; V.module(mid); window.scrollTo(0, 0);
  });
  $("#simpler").addEventListener("click", () => AI.ask(`Explain this lesson again much more simply, with one everyday analogy and one tiny ${langName()} example. Under 200 words.\n\nLesson "${m.title}":\n${text}`, $("#mod-o")));
  $("#example").addEventListener("click", () => AI.ask(`Give one new small worked example for this lesson in ${langName()}: a tiny problem, the plain-English steps, the code, and a short dry-run table. Under 250 words.\n\nLesson "${m.title}":\n${text}`, $("#mod-o")));
  bindAsk("mod", q => `Lesson "${m.title}":\n${text}\n\nSantosh asks: "${q}"\nAnswer simply in under 180 words. Show ${langName()} code if useful.`);
}
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function tabQuiz(mid) {
  const bank = QUIZ[mid] || [];
  // each attempt: up to QUIZ_N random questions from the bank, options shuffled (answer index re-mapped)
  const qs = shuffle(bank).slice(0, QUIZ_N).map(q => {
    const order = shuffle(q.options.map((_, j) => j));
    return Object.assign({}, q, { options: order.map(j => q.options[j]), answer: order.indexOf(q.answer) });
  });
  const total = qs.length, need = Math.ceil(total * QUIZ_PASS / 100);
  const best = quizBest(mid);
  $("#tabbody").innerHTML = `<div class="view">
    <p class="muted" style="margin:0">${total} questions, picked at random from ${bank.length} — every try is different. Get ${need} right (${QUIZ_PASS}%) to pass. ${best >= 0 ? `Your best: <b>${best}%</b>.` : ""}</p>
    <form id="quiz" class="view">${qs.map((q, i) => `<fieldset class="card qcard" style="margin:0"><legend class="sr">Question ${i + 1}</legend>
      <h3>${i + 1}. ${esc(q.q).replace(/`([^`]+)`/g, "<code>$1</code>")}</h3>
      ${q.code ? `<pre>${esc(q.code)}</pre>${q.stdin ? `<p class="muted" style="margin:0">Input: <code>${esc(q.stdin.trim())}</code></p>` : ""}` : ""}
      <div class="opts">${q.options.map((o, j) => `<label><input type="radio" name="q${i}" value="${j}" required><span>${esc(o)}</span></label>`).join("")}</div>
      <p class="why" hidden></p></fieldset>`).join("")}
      <div class="btns"><button class="btn red">Check my answers</button></div></form>
    <div id="qres"></div></div>`;
  $("#quiz").addEventListener("submit", e => {
    e.preventDefault();
    let score = 0;
    qs.forEach((q, i) => {
      const fs = $$("#quiz fieldset")[i];
      const picked = +(fs.querySelector("input:checked") || {}).value;
      fs.querySelectorAll("label").forEach((l, j) => { l.classList.toggle("right", j === q.answer); l.classList.toggle("wrong", j === picked && j !== q.answer); });
      const why = fs.querySelector(".why"); why.hidden = false; why.textContent = (picked === q.answer ? "Correct. " : "Not quite. ") + q.why;
      if (picked === q.answer) score++;
    });
    const prevBest = quizBest(mid), pct = total ? Math.round(100 * score / total) : 0;
    S.p.quiz[mid] = { pct: Math.max(prevBest, pct), last: pct, at: today() };
    S.act(); S.save();
    $("#qres").innerHTML = pct >= QUIZ_PASS
      ? `<div class="banner ok">${score}/${total} (${pct}%) — passed! ${score === total ? "Perfect score." : ""}</div><div class="btns" style="margin-top:10px"><button class="btn red" type="button" id="to-drills">Start the drills →</button><button class="btn ghost" type="button" id="retry">Try again</button></div>`
      : `<div class="banner bad">${score}/${total} (${pct}%). Read the explanations above, then try again — you get new questions. You need ${need}.</div><div class="btns" style="margin-top:10px"><button class="btn red" type="button" id="retry">Try again</button><button class="btn ghost" type="button" id="relesson">Back to the lesson</button></div>`;
    $("#quiz button.red").disabled = true;
    const r = $("#retry"); if (r) r.addEventListener("click", () => tabQuiz(mid));
    const d = $("#to-drills"); if (d) d.addEventListener("click", () => { MODTAB[mid] = "drills"; V.module(mid); });
    const l = $("#relesson"); if (l) l.addEventListener("click", () => { MODTAB[mid] = "lesson"; V.module(mid); });
    $("#qres").scrollIntoView({ block: "nearest" });
  });
}
function tabDrills(mid) {
  const m = MOD[mid];
  const gens = GENERATED.filter(g => g.module === mid);
  $("#tabbody").innerHTML = `<div class="view">
    <p class="muted" style="margin:0">Solve <b>${need(mid)}</b> of ${m.problems.length} to finish this lesson. Use the 5-step routine: example by hand → steps in English → match moves → comments → code.</p>
    ${m.problems.length > 12 ? `<div class="seg" role="group" aria-label="Filter by difficulty" id="lvf" style="align-self:flex-start">${[["all", "All " + m.problems.length], ["1", "Easy"], ["2", "Medium"], ["3", "Hard"], ["todo", "Unsolved"]].map(([k, l], i) => `<button type="button" data-f="${k}" aria-pressed="${i === 0}">${l}</button>`).join("")}</div>` : ""}
    <ul class="plist" id="dlist">${m.problems.map(pid => probRow(PROB[pid]).replace("<li>", `<li data-l="${PROB[pid].level}" data-s="${solved(pid) ? 1 : 0}">`)).join("")}${gens.map(g => probRow(PROB["g-" + g.id], `<span class="pill">AI-made</span>`)).join("")}</ul>
    <div class="steel ai-only"><h3>Want more practice on this topic?</h3><p class="muted" style="margin:6px 0 10px">Your instructor writes a new problem. Its tests are checked by running the instructor's solution for real before it's added.</p>
      <div class="btns"><button class="btn ghost" type="button" data-lv="1">Make an easy one</button><button class="btn ghost" type="button" data-lv="2">Make a medium one</button><button class="btn ghost" type="button" data-lv="3">Make a hard one</button></div>
      <div class="status" id="gen-status" aria-live="polite"></div></div>
  </div>`;
  $$("[data-lv]").forEach(b => b.addEventListener("click", () => generateProblem(mid, +b.dataset.lv)));
  $$("#lvf [data-f]").forEach(b => b.addEventListener("click", () => {
    $$("#lvf [data-f]").forEach(x => x.setAttribute("aria-pressed", x === b ? "true" : "false"));
    const f = b.dataset.f;
    $$("#dlist > li").forEach(li => { li.hidden = !(f === "all" || (f === "todo" ? li.dataset.s === "0" : li.dataset.l === f)); });
  }));
}
function noteEditor(key, title, hostSel, rows) {
  const n = S.notes[key] || { text: "" };
  $(hostSel).innerHTML = `<label class="sr" for="note-${esc(key)}">Notes</label><textarea class="note" id="note-ta" ${rows ? `style="min-height:${rows}px"` : ""} placeholder="Write the idea in your own words. The moves, a mistake you made, a trick to remember…">${esc(n.text)}</textarea><div class="status" id="note-st" aria-live="polite">${n.updatedAt ? "Saved" : ""}</div>`;
  let t; const ta = $("#note-ta");
  ta.addEventListener("input", () => { $("#note-st").textContent = "Typing…"; clearTimeout(t); t = setTimeout(() => S.saveNote(key, title, ta.value).then(() => { $("#note-st").textContent = "Saved"; }), 700); });
}
function tabNotes(mid) {
  $("#tabbody").innerHTML = `<div class="card view"><h3>My notes: ${esc(MOD[mid].title)}</h3><div id="nhost"></div><p class="muted" style="margin:0">All notes are listed on the <a href="#notes">Notes</a> page.</p></div>`;
  noteEditor("m-" + mid, MOD[mid].title, "#nhost");
}

// ---------- problem page
const REDO = {};
const lastResult = {};
const session = { pid: null, attempts: 0, help: false };
let editor = null;
const codeKey = (pid, l) => "code:" + pid + ":" + l;
V.problem = pid => {
  const p = PROB[pid]; if (!p) return V.course();
  const m = MOD[p.module] || { title: "AI problems", id: "" };
  const isGen = pid.startsWith("g-");
  if (session.pid !== pid) { session.pid = pid; session.attempts = 0; session.help = false; }
  const inReview = !!S.p.review[pid];
  const redo = REDO[pid];
  const list = m.id ? [...m.problems, ...GENERATED.filter(g => g.module === m.id).map(g => "g-" + g.id)] : [];
  const i = list.indexOf(pid), nextP = list[i + 1];
  const samples = (p.samples || []).map((t, k) => `<div><h3 style="font-size:14px" class="muted">Example ${k + 1}</h3><div class="sample"><div><span class="muted">Input</span><pre>${esc(t.in)}</pre></div><div><span class="muted">Output</span><pre>${esc(t.out)}</pre></div></div></div>`).join("");
  $("#main").innerHTML = `<div class="view">
    <div class="crumb"><a href="#course">Topics</a> / ${m.id ? `<a href="#m-${m.id}">${esc(m.title)}</a>` : "AI problems"}</div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><h1 style="font-size:clamp(26px,3vw,36px)">${esc(p.title)}</h1><span class="pill l${p.level}">${LEVEL[p.level] || ""}</span>${isGen ? `<span class="pill">AI-made</span>` : ""}<span id="flags"></span></div>
    ${redo ? `<div class="banner warn">Review: solve it again from memory. Your old code is hidden; peek only if you're stuck.</div>` : ""}
    <div class="work">
      <section class="card statement" aria-label="Problem">
        ${isGen ? `<div style="white-space:pre-wrap">${esc(p.statementText)}</div>` : p.statement}
        ${samples}
        <p class="muted" style="font-size:14px;margin:0">${nTests(p)} tests · time limit ${p.tl}s per test.</p>
        ${linksHtml(p.links)}
        ${isGen ? "" : videoHtml(p.title.replace(/\s*\(.*?\)\s*/g, " ").trim() + " " + ((MOD[p.module] || {}).title || ""))}
        <details><summary>Run with my own input</summary>
          <label class="sr" for="cin">Custom input</label><textarea class="plain" id="cin">${esc((p.samples[0] || {}).in || "")}</textarea>
          <div class="btns" style="margin-top:8px"><button class="btn ghost" type="button" id="crun">Run</button></div><pre id="cout" hidden></pre></details>
      </section>
      <section class="card ed" aria-label="Your solution">
        <div class="edhead"><span class="muted" style="font-family:var(--fc);font-size:14px">${lang === "py" ? "solution.py" : "Main.java"}</span>
          <div class="btns"><button class="btn ghost" type="button" id="reset">Reset</button>${redo ? `<button class="btn ghost" type="button" id="peek">Peek at my old code</button>` : ""}</div></div>
        <div id="cm"></div>
        <div class="btns">
          <button class="btn" type="button" id="run-s">Run examples</button>
          <button class="btn red" type="button" id="submit">${lang === "py" || !HAS_AI ? "Submit (all tests)" : "Check with AI judge"}</button>
          ${lang === "py" ? `<button class="btn ghost" type="button" id="viz-b">Dry-run visualizer</button>` : ""}
        </div>
        <p class="muted kbd-hint" style="margin:0;font-size:13px">Ctrl/⌘ + Enter submits · Ctrl/⌘ + / comments a line</p>
        <div class="status" id="status" aria-live="polite"></div>
        <div class="results" id="results"></div>
      </section>
    </div>
    <section id="viz-host" hidden></section>
    <section class="steel" aria-label="Help"><h3 style="margin-bottom:10px">Stuck? Get help</h3>
      <div class="btns" style="margin-bottom:10px">
        <button class="btn ghost ai-only" type="button" id="plan">Help me with the plan (steps)</button>
        <button class="btn ghost" type="button" id="hint">Show hint ${p.hints && p.hints.length ? "(1/" + p.hints.length + ")" : ""}</button>
        <button class="btn ghost ai-only" type="button" id="ai-hint">Personal hint for my code</button>
        <button class="btn ghost ai-only" type="button" id="review">Review my code</button>
        <button class="btn ghost ai-only" type="button" id="explain">Explain the problem simply</button>
        <button class="btn ghost" type="button" id="show-sol">Show solution</button>
      </div>
      <ol class="hintlist" id="hints"></ol>
      ${askBox("p", "Ask anything about this problem…")}
      <div id="solution"></div>
    </section>
    <details class="card"><summary>My notes for this problem${S.notes["p-" + pid] && S.notes["p-" + pid].text ? " ●" : ""}</summary><div id="pnote" style="margin-top:10px"></div></details>
    <div class="btns">
      <button class="btn ghost" type="button" id="rv-toggle">${inReview ? "Remove from review" : "Add to review"}</button>
      ${nextP ? `<a class="btn" href="#p-${esc(nextP)}">Next problem →</a>` : m.id ? `<a class="btn" href="#m-${m.id}">Back to the lesson</a>` : ""}
    </div>
  </div>`;
  updateFlags(pid);
  const saved = LS.get(codeKey(pid, lang), null);
  const start = redo ? (p["starter_" + lang] || STARTER[lang]) : (saved ?? (p["starter_" + lang] || STARTER[lang]));
  editor = window.CodeMirror($("#cm"), {
    value: start, mode: lang === "py" ? "python" : "text/x-java", lineNumbers: true, indentUnit: 4, tabSize: 4, indentWithTabs: false,
    matchBrackets: true, autoCloseBrackets: true, styleActiveLine: true, lineWrapping: false, viewportMargin: 50,
    extraKeys: {
      Tab: cm => cm.somethingSelected() ? cm.indentSelection("add") : cm.replaceSelection("    ", "end"),
      "Shift-Tab": cm => cm.indentSelection("subtract"),
      "Ctrl-Enter": () => $("#submit").click(), "Cmd-Enter": () => $("#submit").click(),
      "Ctrl-/": "toggleComment", "Cmd-/": "toggleComment"
    }
  });
  symBar(editor);
  let t; const myLang = lang; editor.on("change", cm => { clearTimeout(t); t = setTimeout(() => { const v = cm.getValue(); if (!REDO[pid] || v !== STARTER[myLang]) LS.set(codeKey(pid, myLang), v); }, 400); });
  $("#reset").addEventListener("click", e => { if (confirmInline(e.target, "Click again to reset")) editor.setValue(p["starter_" + lang] || STARTER[lang]); });
  if ($("#peek")) $("#peek").addEventListener("click", e => { if (confirmInline(e.target, "Sure? Click again")) { $("#solution").innerHTML = saved ? `<h3 style="margin-top:10px">Your old code</h3><pre>${esc(saved)}</pre>` : `<p class="muted">No old code saved.</p>`; session.help = true; } });
  $("#run-s").addEventListener("click", () => lang === "py" ? judgePy(p, true) : judgeJavaLocal(p, true));
  $("#submit").addEventListener("click", () => lang === "py" ? judgePy(p, false) : judgeJavaLocal(p, false));
  if ($("#viz-b")) $("#viz-b").addEventListener("click", () => {
    const host = $("#viz-host"); host.hidden = false;
    mountViz(host, () => editor.getValue(), () => $("#cin").value || ((p.samples[0] || {}).in || ""), "Dry run of your code (input: the custom-input box, or Example 1)");
    host.scrollIntoView({ block: "start", behavior: "smooth" });
  });
  $("#crun").addEventListener("click", async () => {
    const out = $("#cout"); out.hidden = false;
    if (lang !== "py") { out.textContent = "Java can't run inside a web page. Switch to Python, or run it in IntelliJ."; return; }
    out.textContent = "Running…";
    try { await Py.load(s => out.textContent = s); const r = await Py.run(editor.getValue(), $("#cin").value.endsWith("\n") ? $("#cin").value : $("#cin").value + "\n", p.tl || 5); out.textContent = (r.out || "(nothing printed)") + (r.err ? "\n" + r.err : "") + (r.status === "TLE" ? "\nTime limit exceeded" : ""); }
    catch (e) { out.textContent = e.message || String(e); }
  });
  let hi = 0;
  $("#hint").addEventListener("click", () => {
    if (!p.hints || hi >= p.hints.length) { $("#p-o").textContent = "No more built-in hints. Try \"Personal hint for my code\"."; return; }
    const li = document.createElement("li"); li.textContent = p.hints[hi++]; $("#hints").appendChild(li);
    $("#hint").textContent = hi < p.hints.length ? `Show hint (${hi + 1}/${p.hints.length})` : "No more hints";
    markHelp(pid);
  });
  const code = () => editor.getValue().slice(0, 8000);
  $("#plan").addEventListener("click", () => { markHelp(pid); AI.ask(`${brief(p)}\n\nSantosh goes blank on how to start. Do NOT write code. Give: 1) Example 1 solved by hand in 3-5 short lines, 2) the plan as 3-6 plain-English steps he can paste as comments, 3) which basic moves they use (e.g. count, best-so-far, neighbours, two pointers, map, prefix sums). Under 200 words.`, $("#p-o")); });
  $("#ai-hint").addEventListener("click", () => { markHelp(pid); AI.ask(`${brief(p)}\n\nSantosh's ${langName()} code:\n\`\`\`\n${code()}\n\`\`\`\nGive ONE small next-step hint (2–4 sentences). Do NOT write the full solution or more than 2 lines of code.`, $("#p-o")); });
  $("#review").addEventListener("click", () => AI.ask(`${brief(p)}\n\nSantosh's ${langName()} code:\n\`\`\`\n${code()}\n\`\`\`\nLast judge result: ${lastResult[pid] || "not run yet"}.\nReview like an interviewer, short and simple: 1) correct? name any bug with the line, 2) time and memory complexity, 3) one thing to make it cleaner, 4) score out of 10 with one sentence why.`, $("#p-o")));
  $("#explain").addEventListener("click", () => AI.ask(`${brief(p)}\n\nExplain what this problem asks in very simple words, walk through Example 1 by hand step by step, and say which technique fits (no code). Under 200 words.`, $("#p-o")));
  $("#show-sol").addEventListener("click", e => {
    if (!confirmInline(e.target, "Sure? Try the plan or a hint first. Click again")) return;
    markHelp(pid); S.p.help[pid] = Object.assign({}, S.p.help[pid], { sol: true }); S.save();
    const sol = p["sol_" + lang];
    $("#solution").innerHTML = sol ? `<h3 style="margin-top:10px">Reference solution (${langName()})</h3><pre>${esc(sol)}</pre><p class="muted">Read it, close it, then type it yourself from memory. It's now in your review list so it comes back in a day.</p>` : `<p class="muted">No ${langName()} solution stored.</p>`;
    if (!S.p.review[pid]) { S.p.review[pid] = { stage: 0, due: addDays(1) }; S.save(); updateBadge(); }
  });
  bindAsk("p", q => `${brief(p)}\n\nHis current code:\n\`\`\`\n${editor.getValue().slice(0, 6000)}\n\`\`\`\nSantosh asks: "${q}". Answer simply, under 180 words, no full solution unless he asks.`);
  $("#rv-toggle").addEventListener("click", () => {
    if (S.p.review[pid]) delete S.p.review[pid]; else S.p.review[pid] = { stage: 0, due: addDays(1) };
    S.save(); updateBadge(); V.problem(pid);
  });
  $("details.card").addEventListener("toggle", function once() { if (this.open && !$("#note-ta")) noteEditor("p-" + pid, p.title, "#pnote", 140); });
};
function markHelp(pid) { session.help = true; S.p.help[pid] = Object.assign({ hints: 0 }, S.p.help[pid]); S.p.help[pid].hints++; S.save(); }
function updateFlags(pid) {
  const el = $("#flags"); if (!el) return;
  const h = solvedHow(pid), r = S.p.review[pid];
  el.innerHTML = (h ? `<span class="pill ok">Solved${h === "py" ? " in Python" : " in Java"}</span> ` : "") + (r ? `<span class="pill warn">Review ${r.due <= today() ? "due now" : "on " + esc(r.due)}</span>` : "");
}
function onAccepted(p, how, code) {
  const pid = p.id, first = !solved(pid);
  const cur = S.p.solved[pid] || {}; cur[how] = cur[how] || new Date().toISOString(); S.p.solved[pid] = cur;
  if (first) S.p.solvedOn[today()] = (S.p.solvedOn[today()] || 0) + 1;
  const struggled = session.attempts > 1 || session.help;
  const r = S.p.review[pid];
  let msg = "";
  if (r && r.due <= today()) {
    if (struggled) { r.stage = 0; r.due = addDays(1); msg = "Review: it was hard this time, so it comes back tomorrow."; }
    else { r.stage++; S.p.reviewsDone = (S.p.reviewsDone || 0) + 1; if (r.stage >= GAPS.length) { delete S.p.review[pid]; msg = "Review complete: you've mastered this one."; } else { r.due = addDays(GAPS[r.stage]); msg = `Review passed. Next review in ${GAPS[r.stage]} days.`; } }
    delete REDO[pid];
  } else if (!r && struggled) { S.p.review[pid] = { stage: 0, due: addDays(1) }; msg = "You needed some help, so this comes back for review tomorrow."; }
  S.act(); S.save(); updateBadge(); updateFlags(pid);
  if (S.db && code) {
    const id = S.safeId(S.uid + "__" + pid + "__" + how);
    S.chain = S.chain.then(() => S.db.collection("accepted").doc(id).set({ uid: S.uid, problem: pid, how, code: code.slice(0, 60000), at: new Date().toISOString() })).catch(() => {});
  }
  return msg;
}
// Full test sets live in tests/<id>.json and load on the first submit (keeps data.json small).
const nTests = p => p.tests ? p.tests.length : (p.nTests || 0);
async function loadTests(p) {
  if (!p.tests) { const r = await fetch("tests/" + encodeURIComponent(p.id) + ".json", { cache: "no-cache" }); if (!r.ok) throw new Error("Couldn't load the tests (HTTP " + r.status + ")."); p.tests = await r.json(); }
  return p.tests;
}
// Touch screens: a row of coding keys under the editor (phone keyboards hide these symbols).
function symBar(ed) {
  const keys = [["⇥", "    "], ["⇤", "OUT"], ["( )", "()"], ["[ ]", "[]"], ["{ }", "{}"], [":", ":"], ["=", "="], ["\"", "\"\""], ["'", "''"], ["<", "<"], [">", ">"], ["+", "+"], ["-", "-"], ["*", "*"], ["/", "/"], ["%", "%"], [";", ";"], ["#", "# "], ["↶", "UNDO"]];
  const bar = document.createElement("div"); bar.className = "symbar"; bar.setAttribute("aria-label", "Coding keys");
  bar.innerHTML = keys.map(([l, v], i) => `<button type="button" data-k="${i}" tabindex="-1">${esc(l)}</button>`).join("");
  ed.getWrapperElement().after(bar);
  // mousedown/touch: keep the editor focused so the phone keyboard stays open
  bar.addEventListener("pointerdown", e => e.preventDefault());
  bar.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    const v = keys[+b.dataset.k][1];
    if (v === "UNDO") ed.undo();
    else if (v === "OUT") ed.indentSelection("subtract");
    else if (v.length === 2 && "([{\"'".includes(v[0]) && !ed.somethingSelected()) { ed.replaceSelection(v); const c = ed.getCursor(); ed.setCursor({ line: c.line, ch: c.ch - 1 }); }
    else ed.replaceSelection(v);
    ed.focus();
  });
}
const short = (s, n = 600) => { s = String(s ?? ""); return s.length > n ? s.slice(0, n) + `\n… (${s.length - n} more characters)` : s; };
async function judgePy(p, samplesOnly) {
  const code = editor.getValue();
  let tests;
  try { tests = samplesOnly ? (p.samples || []) : await loadTests(p); } catch (e) { $("#results").innerHTML = `<div class="banner warn">${esc(e.message)}</div>`; return; }
  const btns = ["#run-s", "#submit"].map(s => $(s)); btns.forEach(b => b.disabled = true);
  const status = $("#status"), res = $("#results"); res.innerHTML = "";
  try {
    await Py.load(m => status.textContent = m);
    if (!samplesOnly) { S.p.attempts[p.id] = (S.p.attempts[p.id] || 0) + 1; session.attempts++; S.act(); S.save(); }
    const rows = []; let ok = true, fail = null;
    for (let i = 0; i < tests.length; i++) {
      status.textContent = `Running test ${i + 1} of ${tests.length}…`;
      await new Promise(r => setTimeout(r, 15));
      const t = tests[i], r = await Py.run(code, t.in, p.tl || 5);
      let v = r.status; if (v === "AC" && norm(r.out) !== norm(t.out)) v = "WA";
      if (v !== "AC") { ok = false; if (!fail) fail = { i, t, r, v }; }
      rows.push({ i, v, time: r.time });
      if (!samplesOnly && v !== "AC") break;
    }
    status.textContent = "";
    let extra = "";
    if (ok && !samplesOnly) extra = onAccepted(p, "py", code);
    const banner = ok ? (samplesOnly ? `<div class="banner ok">Examples pass. Now submit to run all ${nTests(p)} tests.</div>` : `<div class="banner ok">Accepted! All ${p.tests.length} tests passed.${extra ? " " + esc(extra) : ""}</div>`)
      : `<div class="banner bad">${{ WA: "Wrong answer", RE: "Runtime error", TLE: "Time limit exceeded" }[fail.v]} on ${samplesOnly ? "example" : "test"} ${fail.i + 1}.</div>`;
    const detail = fail ? `<details open><summary>${samplesOnly ? "Example" : "Test"} ${fail.i + 1} details</summary>
      <div class="muted">Input</div><pre>${esc(short(fail.t.in))}</pre><div class="muted">Expected</div><pre>${esc(short(fail.t.out))}</pre>
      <div class="muted">Your output</div><pre>${esc(short(fail.r.out) || "(nothing printed)")}</pre>${fail.r.err ? `<div class="muted">Error</div><pre>${esc(fail.r.err)}</pre>` : ""}
      ${fail.v === "TLE" ? `<p class="muted">Too slow, or an endless loop. Check the limits and the lesson's Big-O tips.</p>` : `<p class="muted">Tip: open the <b>Dry-run visualizer</b> with this input to watch your code line by line.</p>`}</details>` : "";
    res.innerHTML = banner + `<table><thead><tr><th>Test</th><th>Verdict</th><th>Time</th></tr></thead><tbody>${rows.map(r => `<tr><td>${samplesOnly ? "Example" : "Test"} ${r.i + 1}</td><td><span class="verdict v-${r.v}">${r.v}</span></td><td>${r.time}s</td></tr>`).join("")}</tbody></table>` + detail;
    if (fail && fail.t.in.length < 2000 && $("#cin")) $("#cin").value = fail.t.in;
    lastResult[p.id] = ok ? (samplesOnly ? "examples passed" : "all tests passed") : `${fail.v} on test ${fail.i + 1}`;
  } catch (e) { status.textContent = ""; res.innerHTML = `<div class="banner warn">${esc(e.message || e)}</div>`; }
  finally { btns.forEach(b => b.disabled = false); }
}
async function judgeJavaLocal(p, samplesOnly) {
  const code = editor.getValue(), res = $("#results"), status = $("#status");
  let tests;
  try { tests = samplesOnly ? (p.samples || []) : await loadTests(p); } catch (e) { res.innerHTML = `<div class="banner warn">${esc(e.message)}</div>`; return; }
  const btns = ["#run-s", "#submit"].map(s => $(s)); btns.forEach(b => b.disabled = true);
  res.innerHTML = ""; status.textContent = "Sending your Java code to the local judge…";
  let r;
  try {
    const resp = await withTimeout(fetch(JAVA_JUDGE + "/run", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, inputs: tests.map(t => t.in), tl: p.tl || 5, stopOnFail: !samplesOnly, expected: samplesOnly ? null : tests.map(t => t.out) }) }), 120000);
    if (!resp.ok) throw new Error("HTTP " + resp.status);
    r = await resp.json();
  } catch (e) {
    btns.forEach(b => b.disabled = false); status.textContent = "";
    if (HAS_AI && !samplesOnly) return judgeJava(p);
    return javaNote(p);
  }
  btns.forEach(b => b.disabled = false); status.textContent = "";
  if (!samplesOnly) { S.p.attempts[p.id] = (S.p.attempts[p.id] || 0) + 1; session.attempts++; S.act(); S.save(); }
  if (r.compileError) { res.innerHTML = `<div class="banner bad">Compile error</div><pre>${esc(r.compileError)}</pre>`; lastResult[p.id] = "compile error"; return; }
  const rows = []; let ok = true, fail = null;
  (r.results || []).forEach((x, i) => {
    let v = x.status; if (v === "AC" && norm(x.out) !== norm(tests[i].out)) v = "WA";
    if (v !== "AC") { ok = false; if (!fail) fail = { i, t: tests[i], r: x, v }; }
    rows.push({ i, v, time: x.time });
  });
  if ((r.results || []).length < tests.length && ok) ok = false;
  const extra = ok && !samplesOnly ? onAccepted(p, "java", code) : "";
  const banner = ok ? (samplesOnly ? `<div class="banner ok">Examples pass in Java. Now submit to run all ${nTests(p)} tests.</div>` : `<div class="banner ok">Accepted in Java! All ${p.tests.length} tests passed.${extra ? " " + esc(extra) : ""}</div>`)
    : fail ? `<div class="banner bad">${{ WA: "Wrong answer", RE: "Runtime error", TLE: "Time limit exceeded" }[fail.v] || fail.v} on ${samplesOnly ? "example" : "test"} ${fail.i + 1}.</div>` : `<div class="banner bad">The judge stopped early.</div>`;
  const detail = fail ? `<details open><summary>${samplesOnly ? "Example" : "Test"} ${fail.i + 1} details</summary>
    <div class="muted">Input</div><pre>${esc(short(fail.t.in))}</pre><div class="muted">Expected</div><pre>${esc(short(fail.t.out))}</pre>
    <div class="muted">Your output</div><pre>${esc(short(fail.r.out) || "(nothing printed)")}</pre>${fail.r.err ? `<div class="muted">Error</div><pre>${esc(short(fail.r.err, 1500))}</pre>` : ""}</details>` : "";
  res.innerHTML = banner + `<table><thead><tr><th>Test</th><th>Verdict</th><th>Time</th></tr></thead><tbody>${rows.map(x => `<tr><td>${samplesOnly ? "Example" : "Test"} ${x.i + 1}</td><td><span class="verdict v-${x.v}">${x.v}</span></td><td>${x.time}s</td></tr>`).join("")}</tbody></table>` + detail;
  lastResult[p.id] = ok ? (samplesOnly ? "examples passed" : "all tests passed") : fail ? `${fail.v} on test ${fail.i + 1}` : "stopped";
}
function javaNote(p) {
  const s = (p.samples || [])[0];
  $("#results").innerHTML = `<div class="banner warn">The local Java judge isn't running. In a terminal, run <code>python3 java_judge.py</code> in the site folder, then press the button again. Or run it in IntelliJ with this input:</div>${s ? `<pre>${esc(s.in)}</pre><p class="muted">Expected output:</p><pre>${esc(s.out)}</pre>` : ""}`;
}
async function judgeJava(p) {
  const code = editor.getValue(), res = $("#results"), status = $("#status");
  const btns = ["#run-s", "#submit"].map(s => $(s)); btns.forEach(b => b.disabled = true);
  S.p.attempts[p.id] = (S.p.attempts[p.id] || 0) + 1; session.attempts++; S.act(); S.save();
  await loadTests(p);
  const tests = p.tests.filter(t => t.in.length <= 1500).slice(0, 5), skipped = p.tests.length - tests.length;
  const prompt = `You are a strict Java 17 judge. Check this submission WITHOUT running it: read it like a compiler and trace it on each test.
${brief(p)}

SUBMISSION (class must be Main):
\`\`\`java
${code.slice(0, 12000)}
\`\`\`

TESTS:
${tests.map((t, i) => `#${i + 1} input:\n${t.in}\nexpected:\n${t.out}`).join("\n\n")}

Reply with ONLY a JSON object:
{"compiles": true|false, "compileErrors": "short text or empty", "tests": [{"n": 1, "verdict": "AC|WA|RE|TLE", "got": "what it prints (short)"}], "complexity": "O(...)", "tleRisk": "too slow for the stated limits? short", "summary": "2-3 simple sentences"}
Be careful with number types: int holds only -2147483648..2147483647. A test value outside that range read with nextInt()/Integer.parseInt() is RE; an int calculation past it overflows (WA). Check every test value against the types used.
Mark TLE if the algorithm is clearly too slow for the problem's stated limits even if tiny tests pass.`;
  status.textContent = "The AI judge is reading your code…";
  const scratch = document.createElement("div");
  const text = await AI.ask(prompt, scratch, { silent: true, tier: "complex" });
  btns.forEach(b => b.disabled = false); status.textContent = "";
  const j = AI.json(text);
  if (!j) { res.innerHTML = `<div class="banner warn">The AI judge didn't return a clear result.</div><div class="ai-out">${esc(scratch.textContent || text || "")}</div>`; return; }
  const vs = (j.tests || []).map(t => ({ n: t.n, v: ["AC", "WA", "RE", "TLE"].includes(t.verdict) ? t.verdict : "WA", got: t.got }));
  const ok = j.compiles && vs.length && vs.every(t => t.v === "AC") && !/^(yes|too slow|will be slow)/i.test(String(j.tleRisk || "").trim());
  const extra = ok ? onAccepted(p, "java", code) : "";
  res.innerHTML = `<div class="banner ${ok ? "ok" : "bad"}">${!j.compiles ? "Compile error (AI-checked)" : ok ? "Accepted by the AI judge ✓" + (extra ? " " + esc(extra) : "") : "Not accepted yet (AI-checked)"}</div>
    ${!j.compiles ? `<pre>${esc(j.compileErrors || "")}</pre>` : ""}
    <table><thead><tr><th>Test</th><th>Verdict</th><th>Output (AI trace)</th></tr></thead><tbody>${vs.map(t => `<tr><td>${esc(t.n)}</td><td><span class="verdict v-${t.v}">${t.v}</span></td><td><code>${esc(short(t.got, 120))}</code></td></tr>`).join("")}</tbody></table>
    <p class="muted" style="margin:8px 0 0">Complexity: ${esc(j.complexity || "?")} · Speed: ${esc(j.tleRisk || "?")}${skipped ? ` · ${skipped} large test(s) not traced` : ""}</p>
    <div class="ai-out" style="margin-top:8px">${esc(j.summary || "")}</div>
    <p class="muted" style="font-size:13px">The AI reads your code instead of compiling it, so it can be wrong. For certainty, run it in IntelliJ, or solve it in Python here.</p>`;
  lastResult[p.id] = ok ? "AI judge: all tests passed" : "AI judge: " + (j.summary || "not accepted");
}

// ---------- AI-made problems
function genToProblem(g) {
  return { id: "g-" + g.id, module: g.module, title: String(g.title || "AI problem"), level: +g.level || 2, statementText: String(g.statement || ""), text: String(g.statement || ""),
    samples: (g.tests || []).slice(0, 2), tests: g.tests || [], hints: (g.hints || []).map(String).slice(0, 4), links: [], sol_py: String(g.solution_py || ""), sol_java: String(g.solution_java || ""), tl: 5 };
}
async function generateProblem(mid, level) {
  const m = MOD[mid], st = $("#gen-status"), set = s => { if (st) st.textContent = s; };
  const existing = [...m.problems.map(pid => PROB[pid].title), ...GENERATED.filter(g => g.module === mid).map(g => g.title)];
  set("The instructor is writing a new problem…");
  const scratch = document.createElement("div");
  const text = await AI.ask(`Create ONE new practice problem for the lesson "${m.title}" (${m.track}). Level: ${LEVEL[level]}. It must practise this lesson's technique. Do not repeat: ${existing.join("; ")}.
Format: stdin/stdout like a coding judge. Short statement in simple English, plain text (no HTML/markdown), with Input:, Output: and Limits: sections (keep n ≤ 20000).
Reply with ONLY a JSON object:
{"title": "...", "statement": "...", "inputs": ["exact stdin for test 1", ... 6 to 8 tests incl. edge cases], "solution_py": "correct Python 3 program", "solution_java": "correct Java 17 program with public class Main", "hints": ["hint 1", "hint 2", "hint 3"]}`, scratch, { silent: true, tier: "complex" });
  const j = AI.json(text);
  if (!j || !j.solution_py || !Array.isArray(j.inputs) || !j.inputs.length) { set("The problem came out malformed. Please try again."); return; }
  set("Checking the instructor's solution on every test (running real Python)…");
  try {
    await Py.load(set);
    const tests = [];
    for (const inp of j.inputs.slice(0, 10)) {
      const input = String(inp).endsWith("\n") ? String(inp) : String(inp) + "\n";
      const r = await Py.run(String(j.solution_py), input, 8);
      if (r.status !== "AC") { set("The instructor's own solution failed a test, so the problem was thrown away. Please try again."); return; }
      tests.push({ in: input, out: norm(r.out) });
    }
    const g = { module: mid, level, title: String(j.title).slice(0, 120), statement: String(j.statement).slice(0, 4000), tests, hints: (j.hints || []).slice(0, 4).map(String),
      solution_py: String(j.solution_py).slice(0, 20000), solution_java: String(j.solution_java || "").slice(0, 20000), createdAt: new Date().toISOString(), by: S.uid };
    let id;
    try { if (!S.db) throw new Error("storage isn't available in this view"); id = (await S.db.collection("generated").add(g)).id; }
    catch (e) { id = "local" + Date.now(); set("Couldn't save it permanently (" + (e.message || e) + "). It works until you reload."); }
    GENERATED.unshift(Object.assign({ id }, g)); PROB["g-" + id] = genToProblem(Object.assign({ id }, g));
    location.hash = "#p-g-" + id;
  } catch (e) { set(e.message || String(e)); }
}

// =====================================================================================
// Dry-run visualizer
// =====================================================================================
const VIZ_EXAMPLES = [
  { name: "Biggest number (best so far)", input: "5\n3 9 2 9 1\n", code: "n = int(input())\na = list(map(int, input().split()))\nbest = a[0]\npos = 0\nfor i in range(n):\n    if a[i] > best:\n        best = a[i]\n        pos = i\nprint(best, pos)\n" },
  { name: "Prime check (while loop)", input: "25\n", code: "def is_prime(x):\n    if x < 2:\n        return False\n    i = 2\n    while i * i <= x:\n        if x % i == 0:\n            return False\n        i += 1\n    return True\n\nx = int(input())\nprint(is_prime(x))\n" },
  { name: "GCD (Euclid)", input: "48 18\n", code: "def gcd(a, b):\n    while b != 0:\n        t = a % b\n        a = b\n        b = t\n    return a\n\na, b = map(int, input().split())\nprint(gcd(a, b))\n" },
  { name: "Two pointers: palindrome", input: "5\n1 2 3 2 1\n", code: "n = int(input())\na = list(map(int, input().split()))\nl, r = 0, n - 1\nok = True\nwhile l < r:\n    if a[l] != a[r]:\n        ok = False\n        break\n    l += 1\n    r -= 1\nprint('YES' if ok else 'NO')\n" },
  { name: "Count with a map", input: "6\n3 1 3 2 1 3\n", code: "n = int(input())\na = list(map(int, input().split()))\ncnt = {}\nfor x in a:\n    cnt[x] = cnt.get(x, 0) + 1\nprint(cnt)\n" },
  { name: "Prefix sums", input: "4\n2 4 6 8\n", code: "n = int(input())\na = list(map(int, input().split()))\npre = [0] * (n + 1)\nfor i in range(1, n + 1):\n    pre[i] = pre[i - 1] + a[i - 1]\nprint(pre[3] - pre[1])\n" },
  { name: "Happy number (seen set)", input: "7\n", code: "def next_number(x):\n    s = 0\n    while x > 0:\n        d = x % 10\n        s += d * d\n        x //= 10\n    return s\n\nx = int(input())\nseen = set()\nwhile x != 1 and x not in seen:\n    seen.add(x)\n    x = next_number(x)\nprint('HAPPY' if x == 1 else 'SAD')\n" },
  { name: "Recursion: factorial", input: "4\n", code: "def fact(n):\n    if n <= 1:\n        return 1\n    return n * fact(n - 1)\n\nprint(fact(int(input())))\n" }
];
function valHtml(v) {
  if (!v) return "";
  if (v.t === "v") return `<span>${esc(v.v)}</span>`;
  if (v.t === "seq") {
    const label = v.k === "list" ? "" : `<span class="muted" style="font-size:12px">${esc(v.k)} </span>`;
    if (!v.v.length) return label + `<span>${v.k === "set" ? "set()" : v.k === "tuple" ? "()" : "[]"}</span>`;
    return label + `<div class="cells">${v.v.map((x, i) => `<div class="cell">${v.k === "set" ? "" : `<i>${i}</i>`}<span>${x.t === "v" ? esc(x.v) : valHtml(x)}</span></div>`).join("")}${v.n > v.v.length ? `<div class="cell"><span>…${v.n - v.v.length} more</span></div>` : ""}</div>`;
  }
  if (v.t === "dict") {
    if (!v.v.length) return "<span>{}</span>";
    return `<table class="dtab"><tbody>${v.v.map(([k, x]) => `<tr><td>${valHtml(k)}</td><td>${valHtml(x)}</td></tr>`).join("")}</tbody></table>`;
  }
  if (v.t === "obj") return `<span class="muted" style="font-size:12px">${esc(v.k)} object</span><table class="dtab"><tbody>${v.v.map(([k, x]) => `<tr><td>${esc(k)}</td><td>${valHtml(x)}</td></tr>`).join("")}</tbody></table>`;
  return "";
}
function mountViz(host, getCode, getInput, title) {
  host.innerHTML = `<div class="card view"><div class="edhead"><h3>${esc(title)}</h3><button class="btn ghost" type="button" id="vz-close">Close</button></div><div id="vz-body"><p class="muted">Preparing…</p></div></div>`;
  $("#vz-close").addEventListener("click", () => { host.hidden = true; host.innerHTML = ""; });
  runViz($("#vz-body"), getCode(), getInput());
}
async function runViz(body, code, input) {
  body.innerHTML = `<p class="status" id="vz-st">Starting…</p>`;
  let res;
  try { await Py.load(s => { const e = $("#vz-st"); if (e) e.textContent = s; }); res = await Py.trace(code, input.endsWith("\n") ? input : input + "\n", 1500); }
  catch (e) { body.innerHTML = `<div class="banner warn">${esc(e.message || e)}</div>`; return; }
  S.p.flags.viz = true; S.save();
  const steps = res.steps;
  if (!steps.length) { body.innerHTML = `<div class="banner warn">Nothing to show. ${esc(res.err || "")}</div>`; return; }
  const lines = code.replace(/\n$/, "").split("\n");
  body.innerHTML = `
    <div class="vctl"><button class="btn ghost" type="button" data-v="first" aria-label="First step">⏮</button><button class="btn ghost" type="button" data-v="prev">◀ Back</button>
      <button class="btn red" type="button" data-v="next">Next ▶</button><button class="btn ghost" type="button" data-v="last" aria-label="Last step">⏭</button>
      <button class="btn ghost" type="button" data-v="play">Play</button>
      <label class="sr" for="vz-r">Step</label><input type="range" id="vz-r" min="0" max="${steps.length - 1}" value="0"><span class="vinfo" id="vz-i"></span></div>
    ${res.status === "limit" ? `<div class="banner warn">Showing the first ${steps.length} steps only (long run or endless loop).</div>` : ""}
    ${res.status === "error" ? `<div class="banner bad">The program stops with an error at the end: ${esc(res.err)}</div>` : ""}
    <p class="muted" id="vz-what" style="margin:0"></p>
    <div class="viz"><div class="vcode" id="vz-code">${lines.map((l, i) => `<div class="vline" data-l="${i + 1}"><span class="arrow"></span><span class="ln">${i + 1}</span><span class="src">${esc(l) || " "}</span></div>`).join("")}</div>
      <div class="view" style="gap:10px"><div class="frames" id="vz-frames"></div><div><span class="muted">Printed so far</span><pre class="vout" id="vz-out"></pre></div></div></div>
    <p class="muted" style="font-size:13px;margin:0">The red arrow shows the line that is <b>about to run</b>. Yellow values just changed. Keyboard: ← / → to step.</p>`;
  let k = 0, timer = null;
  const show = i => {
    k = Math.max(0, Math.min(steps.length - 1, i));
    const s = steps[k], prev = steps[k - 1];
    $("#vz-r").value = k; $("#vz-i").textContent = `Step ${k + 1} / ${steps.length}`;
    $$("#vz-code .vline").forEach(el => { const l = +el.dataset.l; el.classList.toggle("cur", l === s.line); el.classList.toggle("prev", !!prev && l === prev.line && l !== s.line); el.querySelector(".arrow").textContent = l === s.line ? "➜" : ""; });
    const cur = $(`#vz-code .vline[data-l="${s.line}"]`); if (cur) cur.scrollIntoView({ block: "nearest" });
    const fn = s.stack.length ? s.stack[s.stack.length - 1].fn : "";
    $("#vz-what").textContent = s.ev === "return" ? `${fn === "main program" ? "The program finishes." : fn + " returns " + (s.ret && s.ret.t === "v" ? s.ret.v : "a value")}` : `Inside ${fn}: about to run line ${s.line}.`;
    const prevVals = {};
    if (prev) prev.stack.forEach((f, fi) => f.vars.forEach(([n, v]) => { prevVals[fi + ":" + f.fn + ":" + n] = JSON.stringify(v); }));
    $("#vz-frames").innerHTML = s.stack.slice().reverse().map((f, ri) => {
      const fi = s.stack.length - 1 - ri;
      return `<div class="frame ${ri === 0 ? "top" : ""}"><h4>${esc(f.fn)}</h4>${f.vars.length ? `<div class="vars">${f.vars.map(([n, v]) => {
        const key = fi + ":" + f.fn + ":" + n, changed = prev && prevVals[key] !== JSON.stringify(v);
        return `<span class="k">${esc(n)}</span><span class="val ${changed ? "chg" : ""}">${valHtml(v)}</span>`;
      }).join("")}</div>` : `<p class="muted" style="margin:8px 10px">No variables yet.</p>`}</div>`;
    }).join("");
    $("#vz-out").textContent = s.out || "";
  };
  const stop = () => { clearInterval(timer); timer = null; const b = body.querySelector('[data-v="play"]'); if (b) b.textContent = "Play"; };
  body.querySelectorAll("[data-v]").forEach(b => b.addEventListener("click", () => {
    const a = b.dataset.v;
    if (a === "play") { if (timer) return stop(); b.textContent = "Pause"; timer = setInterval(() => { if (k >= steps.length - 1) return stop(); show(k + 1); }, 650); return; }
    stop(); show(a === "first" ? 0 : a === "last" ? steps.length - 1 : a === "prev" ? k - 1 : k + 1);
  }));
  $("#vz-r").addEventListener("input", e => { stop(); show(+e.target.value); });
  const key = e => { if (!document.body.contains(body)) { document.removeEventListener("keydown", key); return; } if (e.target.closest && e.target.closest(".CodeMirror, input, textarea")) return; if (e.key === "ArrowRight") { stop(); show(k + 1); } if (e.key === "ArrowLeft") { stop(); show(k - 1); } };
  document.addEventListener("keydown", key);
  show(0);
}
V.visualizer = () => {
  const ex = VIZ_EXAMPLES[LS.get("vizex", 0)] || VIZ_EXAMPLES[0];
  const saved = LS.get("vizcode", null);
  $("#main").innerHTML = `<div class="view">
    <div><h1>Dry-run visualizer</h1><p class="lead">Paste any Python program and its input. Step through it line by line and watch every variable, list and map change. It's the dry-run table, done for you, so you can check your own by hand.</p></div>
    <div class="work">
      <section class="card ed"><div class="edhead"><label for="vz-ex" class="muted">Start from an example</label>
        <select id="vz-ex" style="padding:8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);min-height:40px">${VIZ_EXAMPLES.map((e, i) => `<option value="${i}" ${e === ex ? "selected" : ""}>${esc(e.name)}</option>`).join("")}</select></div>
        <div id="cm"></div></section>
      <section class="card ed"><label for="vz-in"><b>Input</b> (what the program reads)</label><textarea class="plain" id="vz-in">${esc(saved ? saved.input : ex.input)}</textarea>
        <div class="btns"><button class="btn red" type="button" id="vz-go">Visualize ▶</button></div>
        <p class="muted" style="margin:0;font-size:14px">Python only. For Java, write the same logic in Python here to check your dry run — the steps are the same.</p></section>
    </div>
    <section class="card" id="vz-host"><p class="muted">Press <b>Visualize</b> to start.</p></section>
  </div>`;
  editor = window.CodeMirror($("#cm"), { value: saved ? saved.code : ex.code, mode: "python", lineNumbers: true, indentUnit: 4, matchBrackets: true, autoCloseBrackets: true, styleActiveLine: true,
    extraKeys: { Tab: cm => cm.replaceSelection("    ", "end"), "Ctrl-/": "toggleComment", "Cmd-/": "toggleComment" } });
  symBar(editor);
  const ved = editor; const persist = () => { const inp = $("#vz-in"); if (inp) LS.set("vizcode", { code: ved.getValue(), input: inp.value }); };
  editor.on("change", persist); $("#vz-in").addEventListener("input", persist);
  $("#vz-ex").addEventListener("change", e => { const x = VIZ_EXAMPLES[+e.target.value]; LS.set("vizex", +e.target.value); editor.setValue(x.code); $("#vz-in").value = x.input; persist(); });
  $("#vz-go").addEventListener("click", () => runViz($("#vz-host"), editor.getValue(), $("#vz-in").value));
};

// =====================================================================================
// Review, notes, progress
// =====================================================================================
V.review = () => {
  const due = dueReviews();
  const later = Object.entries(S.p.review).filter(([pid, r]) => PROB[pid] && r.due > today()).sort((a, b) => a[1].due.localeCompare(b[1].due));
  $("#main").innerHTML = `<div class="view">
    <div><h1>Review</h1><p class="lead">Problems you needed help with come back after 1, 3, 7 and 21 days. Solve each one again from memory. Pass without help and it moves to the next gap; need help again and it comes back tomorrow.</p></div>
    <section class="card"><h2 style="margin-bottom:12px">Due now (${due.length})</h2>
      ${due.length ? `<ul class="plist">${due.map(pid => `<li><a href="#p-${esc(pid)}" data-redo="${esc(pid)}">${dot(pid)}<span class="t">${esc(PROB[pid].title)}</span><span class="pill">${esc((MOD[PROB[pid].module] || {}).title || "")}</span><span class="pill red">Redo from memory</span></a></li>`).join("")}</ul>` : `<p class="muted">Nothing due today.</p>`}</section>
    <section class="card"><h2 style="margin-bottom:12px">Coming up</h2>
      ${later.length ? `<ul class="plist">${later.map(([pid, r]) => `<li><a href="#p-${esc(pid)}">${dot(pid)}<span class="t">${esc(PROB[pid].title)}</span><span class="pill">round ${r.stage + 1} of ${GAPS.length}</span><span class="pill warn">${esc(r.due)}</span></a></li>`).join("")}</ul>` : `<p class="muted">Nothing scheduled. Use “Add to review” on any problem to schedule it yourself.</p>`}</section>
  </div>`;
  $$("[data-redo]").forEach(a => a.addEventListener("click", () => { REDO[a.dataset.redo] = true; }));
};
V.notes = () => {
  const items = Object.entries(S.notes).filter(([, n]) => n.text && n.text.trim()).sort((a, b) => String(b[1].updatedAt).localeCompare(String(a[1].updatedAt)));
  $("#main").innerHTML = `<div class="view">
    <div><h1>My notes</h1><p class="lead">Your notes from lessons and problems. Writing the idea in your own words is one of the best ways to remember it.</p></div>
    ${items.length ? items.map(([key, n]) => {
      const href = key.startsWith("m-") ? "#" + key : "#" + key;
      const kind = key.startsWith("m-") ? "Lesson" : "Problem";
      return `<article class="card"><div class="edhead"><h3><a href="${esc(href)}" class="nl" data-key="${esc(key)}">${esc(n.title || key)}</a></h3><span class="pill">${kind} · ${esc(String(n.updatedAt).slice(0, 10))}</span></div><p style="white-space:pre-wrap;margin:10px 0 0">${esc(n.text)}</p></article>`;
    }).join("") : `<div class="card"><p class="muted" style="margin:0">No notes yet. Open any lesson's <b>Notes</b> tab, or “My notes for this problem” under a problem.</p></div>`}
  </div>`;
  $$(".nl").forEach(a => a.addEventListener("click", () => { if (a.dataset.key.startsWith("m-")) MODTAB[a.dataset.key.slice(2)] = "notes"; }));
};
const BADGES = [
  ["1", "First solve", "Solve your first problem", () => Object.keys(S.p.solved).length >= 1],
  ["10", "Ten down", "Solve 10 problems", () => Object.keys(S.p.solved).length >= 10],
  ["50", "Half century", "Solve 50 problems", () => Object.keys(S.p.solved).length >= 50],
  ["3d", "Warming up", "3-day streak", () => streak() >= 3],
  ["7d", "One week strong", "7-day streak", () => streak() >= 7],
  ["F", "Foundations", "Finish every Foundations lesson", () => ORDER.filter(m => MOD[m].track === "Foundations").every(isDone)],
  ["I", "Pattern hunter", "Finish every Interview patterns lesson", () => ORDER.filter(m => MOD[m].track === "Interview patterns").every(isDone)],
  ["C", "Contestant", "Finish every Competitive programming lesson", () => ORDER.filter(m => MOD[m].track === "Competitive programming").every(isDone)],
  ["★", "Sharp", "Score 100% on a quick check", () => Object.keys(S.p.quiz).some(m => quizBest(m) === 100)],
  ["R", "It sticks", "Pass 10 reviews", () => (S.p.reviewsDone || 0) >= 10],
  ["J+P", "Bilingual", "Solve one problem in both Java and Python", () => Object.values(S.p.solved).some(s => s.py && s.java)],
  ["▶", "Dry runner", "Use the visualizer", () => !!S.p.flags.viz],
  ["✎", "Note taker", "Write 5 notes", () => Object.values(S.notes).filter(n => n.text && n.text.trim()).length >= 5]
];
V.progress = () => {
  const x = xp(), L = levelOf(x);
  const solvedN = Object.keys(S.p.solved).length, total = COURSE.problems.length;
  const quizzes = Object.values(S.p.quiz).filter(q => q.best >= 0);
  const avg = quizzes.length ? (quizzes.reduce((a, q) => a + q.best, 0) / quizzes.length).toFixed(1) : "–";
  const end = new Date(); const startD = new Date(); startD.setDate(end.getDate() - 7 * 20 + 1); startD.setDate(startD.getDate() - startD.getDay());
  const cells = [];
  for (const d = new Date(startD); d <= end; d.setDate(d.getDate() + 1)) { const k = dstr(d), n = S.p.activity[k] || 0; cells.push(`<i class="${n >= 6 ? "a3" : n >= 3 ? "a2" : n >= 1 ? "a1" : ""}" title="${k}: ${n} action${n === 1 ? "" : "s"}"></i>`); }
  $("#main").innerHTML = `<div class="view">
    <div><h1>Your progress</h1><p class="lead">Level ${L.lv} · ${x} XP. Lessons give 10 XP, quick checks 20, problems 20–50 by difficulty, reviews 15.</p></div>
    <div class="grid">
      <div class="card stat"><span>Problems solved</span><b>${solvedN} / ${total}</b><div class="bar"><i style="width:${100 * solvedN / total}%"></i></div></div>
      <div class="card stat"><span>Lessons finished</span><b>${ORDER.filter(isDone).length} / ${ORDER.length}</b></div>
      <div class="card stat"><span>Day streak</span><b>${streak()}</b><span>${S.p.days.length} practice days total</span></div>
      <div class="card stat"><span>Quick-check average</span><b>${avg}${avg === "–" ? "" : " / 3"}</b></div>
    </div>
    <section class="card"><h2 style="margin-bottom:12px">Activity, last 20 weeks</h2><div class="heat" aria-label="Activity heatmap">${cells.join("")}</div></section>
    <section class="card"><h2 style="margin-bottom:12px">By track</h2>${COURSE.tracks.map(t => {
      const ids = COURSE.problems.filter(p => (MOD[p.module] || {}).track === t).map(p => p.id); const d = ids.filter(solved).length;
      return `<div style="margin-bottom:14px"><div style="display:flex;justify-content:space-between"><b>${esc(t)}</b><span class="muted">${d} / ${ids.length}</span></div><div class="bar"><i style="width:${ids.length ? 100 * d / ids.length : 0}%"></i></div></div>`;
    }).join("")}</section>
    <section class="card"><h2 style="margin-bottom:12px">Badges</h2><div class="badges">${BADGES.map(([m, n, d, f]) => { const got = f(); return `<div class="bdg ${got ? "got" : ""}"><span class="m">${esc(m)}</span><span><b>${esc(n)}</b><br><span class="muted" style="font-size:14px">${esc(d)}</span></span></div>`; }).join("")}</div></section>
    <section class="card view" style="gap:12px"><h2>Settings</h2>
      <label style="display:flex;gap:10px;align-items:center;min-height:44px"><input type="checkbox" id="unlock-all" ${S.p.settings.unlockAll ? "checked" : ""} style="width:20px;height:20px;accent-color:var(--red)"> Unlock every lesson (skip the path order)</label>
      <label style="display:flex;gap:10px;align-items:center">Daily goal <select id="goal" style="padding:8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);min-height:40px">${[1, 2, 3, 5, 8].map(n => `<option ${n === (S.p.settings.goal || 3) ? "selected" : ""}>${n}</option>`).join("")}</select> problems</label>
      <div class="btns"><button class="btn ghost" type="button" id="copy">Copy my progress (JSON)</button></div><div class="status" id="copy-st"></div></section>
  </div>`;
  $("#unlock-all").addEventListener("change", e => { S.p.settings.unlockAll = e.target.checked; S.save(); });
  $("#goal").addEventListener("change", e => { S.p.settings.goal = +e.target.value; S.save(); });
  $("#copy").addEventListener("click", async () => { try { await navigator.clipboard.writeText(JSON.stringify(S.p, null, 2)); $("#copy-st").textContent = "Copied."; } catch (e) { $("#copy-st").textContent = "Copy isn't allowed here."; } });
};

// =====================================================================================
// Search, router, boot
// =====================================================================================
function setupSearch() {
  const q = $("#q"), box = $("#sres");
  const items = () => [...ORDER.map(m => ({ href: "#m-" + m, t: MOD[m].title, s: "Lesson · " + MOD[m].track })), ...COURSE.problems.map(p => ({ href: "#p-" + p.id, t: p.title, s: "Problem · " + ((MOD[p.module] || {}).title || "") }))];
  const render = () => {
    const v = q.value.trim().toLowerCase();
    if (!v) { box.style.display = "none"; return; }
    const hits = items().filter(i => (i.t + " " + i.s).toLowerCase().includes(v)).slice(0, 12);
    box.innerHTML = hits.length ? hits.map(h => `<a href="${esc(h.href)}">${esc(h.t)}<small>${esc(h.s)}</small></a>`).join("") : `<a href="#course">No match<small>Open the course map</small></a>`;
    box.style.display = "block";
  };
  q.addEventListener("input", render);
  q.addEventListener("keydown", e => { if (e.key === "Enter") { const a = box.querySelector("a"); if (a) { location.hash = a.getAttribute("href"); q.value = ""; render(); } } if (e.key === "Escape") { q.value = ""; render(); } });
  box.addEventListener("click", () => { q.value = ""; setTimeout(render, 0); });
  document.addEventListener("click", e => { if (!e.target.closest(".search")) box.style.display = "none"; });
}
function route() {
  if (!COURSE) return;
  const h = location.hash.slice(1) || "today";
  editor = null;
  let nav = h;
  if (h.startsWith("m-")) { V.module(h.slice(2)); nav = "course"; }
  else if (h.startsWith("p-")) { V.problem(h.slice(2)); nav = "course"; }
  else if (V[h] && !["module", "problem"].includes(h)) V[h]();
  else { V.today(); nav = "today"; }
  $$(".nav a").forEach(a => { if (a.dataset.nav === nav) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  updateBadge();
  window.scrollTo(0, 0);
}
function setLang(l) {
  lang = l; LS.set("lang", l);
  document.body.classList.toggle("lang-java", l === "java");
  $("#lang-py").setAttribute("aria-pressed", String(l === "py"));
  $("#lang-java").setAttribute("aria-pressed", String(l === "java"));
  if (COURSE && location.hash.startsWith("#p-")) route();
}
$("#lang-py").addEventListener("click", () => setLang("py"));
$("#lang-java").addEventListener("click", () => setLang("java"));
window.addEventListener("hashchange", route);

(async function boot() {
  document.body.classList.toggle("no-ai", !HAS_AI);
  setLang(lang);
  try {
    const [c, q] = await Promise.all([fetch("data.json", { cache: "no-cache" }).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }), fetch("quiz.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : {})]);
    COURSE = c; QUIZ = q;
  } catch (e) {
    $("#main").innerHTML = `<div class="view"><div class="banner bad">Couldn't load the course (${esc(e.message)}). Reload the page to try again.</div></div>`;
    return;
  }
  COURSE.modules.forEach(m => { MOD[m.id] = m; }); COURSE.problems.forEach(p => { PROB[p.id] = p; });
  ORDER = COURSE.modules.map(m => m.id);
  setupSearch();
  route();
  await S.init();
  const h = location.hash;
  if (h.startsWith("#p-") || h === "#visualizer") { updateBadge(); if (h.startsWith("#p-")) { if (PROB[h.slice(3)]) updateFlags(h.slice(3)); else route(); } }
  else route();
})();
}
