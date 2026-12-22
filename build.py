#!/usr/bin/env python3
"""Build data.json + quiz.json from base/ (the original Code Dojo course) and content/<topic>.json.
Order: Warm-up (basics) → DSA topics (DSA Yatra order) → Extras. Run: python3 build.py"""
import html, json, os, re, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
TOPICS = ["array", "string", "hashmap", "math", "recursion", "sorting", "binary-search", "two-pointers",
          "sliding-window", "stack", "monotonic-stack", "queue", "linked-list", "heap", "tree", "trie",
          "bfs", "graph", "backtracking", "greedy", "dynamic-programming"]
WARMUP = ["f1", "f2", "f3", "f4", "f5", "f6", "f6m", "f7", "f8", "f9"]
EXTRAS = ["b7", "b15", "c1", "c8"]          # LVIS streams, LRU design, fast I/O, Fenwick tree
T_DSA, T_WARM, T_EXTRA = "DSA topics", "Warm-up (basics)", "Extras"

base = json.load(open(os.path.join(ROOT, "base", "data.json")))
bquiz = json.load(open(os.path.join(ROOT, "base", "quiz.json")))
BMOD = {m["id"]: m for m in base["modules"]}
BPROB = {p["id"]: p for p in base["problems"]}


def text_of(h):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", h))).strip()


import glob
EXTRA = {}   # content/extra/*.json: {"topic": slug, "problems": [...]} — more problems for a topic
for f in sorted(glob.glob(os.path.join(ROOT, "content", "extra", "*.json"))):
    e = json.load(open(f)); EXTRA.setdefault(e["topic"], []).extend(e["problems"])

modules, problems, quiz, missing = [], {}, {}, []
for slug in TOPICS:
    f = os.path.join(ROOT, "content", slug + ".json")
    if not os.path.exists(f):
        missing.append(slug); continue
    c = json.load(open(f))
    m = dict(c["module"]); m["track"] = T_DSA
    modules.append(m)
    quiz[slug] = c.get("quiz", [])
    new = {p["id"]: p for p in c.get("problems", []) + EXTRA.get(slug, [])}
    ids = list(m["problems"]) + [p["id"] for p in EXTRA.get(slug, [])]
    lvl = lambda pid: (new.get(pid) or BPROB[pid])["level"]
    m["problems"] = sorted(ids, key=lvl)   # stable: easy → hard, keeping the written order inside a level
    for pid in m["problems"]:
        p = dict(new.get(pid) or BPROB[pid])
        p["module"] = slug
        p.setdefault("text", text_of(p["statement"]))
        p["samples"] = p["tests"][:2]
        p.setdefault("tl", 5)
        problems[pid] = p

for mid, track in [(x, T_WARM) for x in WARMUP] + [(x, T_EXTRA) for x in EXTRAS]:
    m = dict(BMOD[mid]); m["track"] = track
    modules.append(m)
    if mid in bquiz: quiz[mid] = bquiz[mid]
    for pid in m["problems"]:
        if pid not in problems:
            p = dict(BPROB[pid]); p["module"] = mid; problems[pid] = p
    m["problems"] = [pid for pid in m["problems"] if problems[pid]["module"] == mid]

# Split full test sets into tests/<id>.json, loaded by the site on the first submit.
import shutil
tdir = os.path.join(ROOT, "tests"); shutil.rmtree(tdir, ignore_errors=True); os.makedirs(tdir)
for pid, p in problems.items():
    p.setdefault("samples", p["tests"][:2])
    json.dump(p["tests"], open(os.path.join(tdir, pid + ".json"), "w"), ensure_ascii=False, separators=(",", ":"))
    p["nTests"] = len(p["tests"]); p["tests"] = None

# LeetCode Premium problems (checked 2026-12-21): label the link so it isn't a surprise.
PREMIUM = {"design-hit-counter", "encode-and-decode-strings", "longest-substring-with-at-most-k-distinct-characters",
           "meeting-rooms-ii", "number-of-distinct-substrings-in-a-string", "parallel-courses"}
for p in problems.values():
    p["links"] = [dict(l) for l in p.get("links", [])]
    for l in p["links"]:
        m = re.match(r"https://leetcode\.com/problems/([a-z0-9-]+)", l["url"])
        if m and m.group(1) in PREMIUM and "remium" not in l["name"]: l["name"] += " (Premium)"

unplaced = [pid for pid in BPROB if pid not in problems]
# Warm-up first, then the DSA topics, then extras.
modules.sort(key=lambda m: (T_WARM, T_DSA, T_EXTRA).index(m["track"]))   # stable: keeps order inside a track
# Extra quick-check questions: content/quiz/<module id>.json = [ {q, code, stdin, options[4], answer, why}, ... ]
for f in sorted(glob.glob(os.path.join(ROOT, "content", "quiz", "*.json"))):
    mid = os.path.basename(f)[:-5]
    if any(m["id"] == mid for m in modules): quiz.setdefault(mid, []).extend(json.load(open(f)))
tracks = [t for t in (T_WARM, T_DSA, T_EXTRA) if any(m["track"] == t for m in modules)]
out = {"version": "dsa-dojo-1", "tracks": tracks, "modules": modules, "problems": list(problems.values())}
json.dump(out, open(os.path.join(ROOT, "data.json"), "w"), ensure_ascii=False, separators=(",", ":"))
json.dump(quiz, open(os.path.join(ROOT, "quiz.json"), "w"), ensure_ascii=False, separators=(",", ":"))
n_dsa = sum(1 for p in problems.values() if p["module"] in TOPICS)
print(f"built: {len(modules)} modules, {len(problems)} problems ({n_dsa} in DSA topics)")
if missing: print("topics not written yet:", ", ".join(missing))
if unplaced: print("old problems not placed anywhere:", ", ".join(unplaced))

# Cache-bust app.js: stamp its content hash into index.html so browsers load the new code after a rebuild.
import hashlib
h = hashlib.sha1(open(os.path.join(ROOT, "app.js"), "rb").read()).hexdigest()[:10]
ip = os.path.join(ROOT, "index.html"); page = open(ip).read()
page2 = re.sub(r'<script src="app\.js(\?v=[0-9a-f]+)?"></script>', f'<script src="app.js?v={h}"></script>', page)
hs = hashlib.sha1(open(os.path.join(ROOT, "sync.js"), "rb").read()).hexdigest()[:10]
page2 = re.sub(r'<script type="module" src="sync\.js(\?v=[0-9a-f]+)?"></script>', f'<script type="module" src="sync.js?v={hs}"></script>', page2)
if page2 != page: open(ip, "w").write(page2)
