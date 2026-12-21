#!/usr/bin/env python3
"""Check quick-check questions. Usage: python3 validate_quiz.py [module_id ...]  (no args = all)
Checks every question in quiz.json-to-be (base + content/<topic>.json + content/quiz/<id>.json):
 - shape: q, 4 distinct options, answer 0-3, why
 - no duplicate question text inside a module
 - Python snippets (code with no Java markers) run without error; if what they print equals an option
   exactly, that option must be the marked answer."""
import glob, json, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
want = set(sys.argv[1:])
banks = {}
bq = json.load(open(os.path.join(ROOT, "base", "quiz.json")))
for f in glob.glob(os.path.join(ROOT, "content", "*.json")):
    if os.path.basename(f).startswith("_"): continue
    c = json.load(open(f)); banks.setdefault(c["module"]["id"], []).extend(("content", q) for q in c.get("quiz", []))
for mid in ["f1", "f2", "f3", "f4", "f5", "f6", "f6m", "f7", "f8", "f9", "b7", "b15", "c1", "c8"]:
    banks.setdefault(mid, []).extend(("base", q) for q in bq.get(mid, []))
for f in glob.glob(os.path.join(ROOT, "content", "quiz", "*.json")):
    mid = os.path.basename(f)[:-5]
    try: qs = json.load(open(f))
    except Exception as e: print(f"quiz/{mid}: invalid JSON: {e}"); sys.exit(1)
    if mid not in banks: print(f"quiz/{mid}: unknown module id"); sys.exit(1)
    banks[mid].extend(("quiz/" + mid, q) for q in qs)

errs = []
for mid, items in sorted(banks.items()):
    if want and mid not in want: continue
    seen = set()
    for i, (src, q) in enumerate(items):
        tag = f"{src} #{i + 1}"
        opts = q.get("options", [])
        if not q.get("q") or len(opts) != 4 or len(set(map(str, opts))) != 4 or not (isinstance(q.get("answer"), int) and 0 <= q["answer"] < 4) or not q.get("why"):
            errs.append(f"{mid} {tag}: needs q, 4 distinct options, answer 0-3, why"); continue
        k = re.sub(r"\s", "", q["q"].lower()) + "|" + re.sub(r"\s", "", str(q.get("code") or ""))
        if k in seen: errs.append(f"{mid} {tag}: duplicate question")
        seen.add(k)
        code = q.get("code")
        if code and not re.search(r"\b(public|System\.out|int\s+\w+\s*=|;\s*$)", code, re.M):
            try:
                r = subprocess.run([sys.executable, "-I", "-c", code], input=q.get("stdin") or "", capture_output=True, text=True, timeout=10)
            except subprocess.TimeoutExpired:
                errs.append(f"{mid} {tag}: snippet timed out"); continue
            out = r.stdout.strip()
            hits = [j for j, o in enumerate(opts) if str(o).strip() == out]
            wants_error = "error" in str(opts[q["answer"]]).lower()
            if r.returncode != 0 and not wants_error:
                errs.append(f"{mid} {tag}: snippet raises an error but the answer is not an error: {r.stderr.strip().splitlines()[-1][:120]}")
            elif hits and q["answer"] not in hits and r.returncode == 0:
                errs.append(f"{mid} {tag}: snippet prints {out!r} = option {hits[0]}, but answer is {q['answer']}")
print("\n".join(errs) if errs else "OK: quiz checks pass")
print("bank sizes:", {m: len(v) for m, v in sorted(banks.items()) if not want or m in want})
sys.exit(1 if errs else 0)
