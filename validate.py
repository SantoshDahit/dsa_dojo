#!/usr/bin/env python3
"""Check content/<slug>.json files: shape, unique ids, and that sol_py and sol_java
both pass every test. Usage: python3 validate.py [slug ...]   (no args = all files)."""
import json, os, re, subprocess, sys, tempfile, glob

ROOT = os.path.dirname(os.path.abspath(__file__))
BASE = json.load(open(os.path.join(ROOT, "base", "data.json")))
BASE_IDS = {p["id"] for p in BASE["problems"]}
SLUGS = ["array", "string", "hashmap", "math", "recursion", "sorting", "binary-search", "two-pointers",
         "sliding-window", "stack", "monotonic-stack", "queue", "linked-list", "heap", "tree", "trie",
         "bfs", "graph", "backtracking", "greedy", "dynamic-programming"]


def norm(s):
    return "\n".join(l.rstrip() for l in str(s).replace("\r", "").split("\n")).strip("\n").strip()


def run(cmd, inp, cwd=None, t=10):
    try:
        r = subprocess.run(cmd, input=inp, capture_output=True, text=True, timeout=t, cwd=cwd)
        return r.returncode, r.stdout, r.stderr
    except subprocess.TimeoutExpired:
        return -1, "", "TIMEOUT"


def check_file(path, all_ids):
    errs = []
    slug = os.path.basename(path)[:-5]
    try:
        c = json.load(open(path))
    except Exception as e:
        return [f"{slug}: invalid JSON: {e}"]
    m = c.get("module", {})
    if m.get("id") != slug: errs.append(f"{slug}: module.id must be '{slug}'")
    for k in ("title", "summary", "lesson", "links", "problems"):
        if not m.get(k): errs.append(f"{slug}: module.{k} missing")
    if "lang-py" not in m.get("lesson", "") or "lang-java" not in m.get("lesson", ""):
        errs.append(f"{slug}: lesson needs <div class=\"dual\"> blocks with lang-py and lang-java code")
    q = c.get("quiz", [])
    if len(q) < 3: errs.append(f"{slug}: need at least 3 quiz questions")
    for i, x in enumerate(q):
        if len(x.get("options", [])) != 4 or not (0 <= x.get("answer", -1) < 4) or not x.get("why"):
            errs.append(f"{slug}: quiz[{i}] needs 4 options, answer 0-3, why")
    new = {p.get("id"): p for p in c.get("problems", [])}
    for pid in m.get("problems", []):
        if pid not in new and pid not in BASE_IDS: errs.append(f"{slug}: module lists unknown problem '{pid}'")
    for pid in new:
        if pid not in m.get("problems", []): errs.append(f"{slug}: problem '{pid}' not listed in module.problems")
    for pid, p in new.items():
        tag = f"{slug}/{pid}"
        if not re.fullmatch(r"[a-z0-9-]+", pid or ""): errs.append(f"{tag}: id must be lowercase-hyphen")
        if pid in BASE_IDS: errs.append(f"{tag}: id clashes with an existing problem")
        if all_ids.get(pid, slug) != slug: errs.append(f"{tag}: id also used in {all_ids[pid]}")
        all_ids[pid] = slug
        for k in ("title", "statement", "hints", "links", "sol_py", "sol_java"):
            if not p.get(k): errs.append(f"{tag}: {k} missing")
        if p.get("level") not in (1, 2, 3): errs.append(f"{tag}: level must be 1, 2 or 3")
        tests = p.get("tests", [])
        if len(tests) < 6: errs.append(f"{tag}: need at least 6 tests (has {len(tests)})")
        if "public class Main" not in p.get("sol_java", ""): errs.append(f"{tag}: sol_java needs public class Main")
        for i, t in enumerate(tests):
            rc, out, err = run([sys.executable, "-I", "-c", p.get("sol_py", "")], t["in"])
            if rc != 0 or norm(out) != norm(t["out"]):
                errs.append(f"{tag}: sol_py test {i}: rc={rc} got {norm(out)[:80]!r} want {norm(t['out'])[:80]!r} {err[-200:]}")
        with tempfile.TemporaryDirectory() as td:
            open(os.path.join(td, "Main.java"), "w").write(p.get("sol_java", ""))
            rc, _, err = run(["javac", "Main.java"], "", cwd=td, t=60)
            if rc != 0:
                errs.append(f"{tag}: sol_java does not compile: {err[-300:]}")
            else:
                for i, t in enumerate(tests):
                    rc, out, err = run(["java", "-cp", td, "Main"], t["in"], t=10)
                    if rc != 0 or norm(out) != norm(t["out"]):
                        errs.append(f"{tag}: sol_java test {i}: rc={rc} got {norm(out)[:80]!r} want {norm(t['out'])[:80]!r} {err[-200:]}")
    return errs


def check_extra(path, all_ids, topic_titles):
    """content/extra/<name>.json = {"topic": slug, "problems": [...]} — more problems for an existing topic."""
    name = os.path.basename(path)[:-5]
    try:
        c = json.load(open(path))
    except Exception as e:
        return [f"extra/{name}: invalid JSON: {e}"]
    slug = c.get("topic")
    if slug not in SLUGS: return [f"extra/{name}: topic must be one of the topic slugs"]
    fake = os.path.join(tempfile.gettempdir(), f"__extra_{os.getpid()}", slug + ".json")
    os.makedirs(os.path.dirname(fake), exist_ok=True)
    mod = {"id": slug, "title": "x", "summary": "x", "lesson": "lang-py lang-java", "links": [1],
           "problems": [p.get("id") for p in c.get("problems", [])]}
    q = [{"options": [1, 2, 3, 4], "answer": 0, "why": "x"}] * 3
    json.dump({"module": mod, "quiz": q, "problems": c.get("problems", [])}, open(fake, "w"))
    errs = [e.replace(f"{slug}/", f"extra/{name}/", 1).replace(f"{slug}:", f"extra/{name}:", 1) for e in check_file(fake, all_ids)]
    seen = topic_titles.setdefault(slug, {})
    for p in c.get("problems", []):
        key = re.sub(r"[^a-z0-9]", "", str(p.get("title", "")).lower())
        if key in seen: errs.append(f"extra/{name}/{p.get('id')}: same title as '{seen[key]}' already in {slug}")
        seen[key] = p.get("id")
    return errs


def topic_title_index():
    idx = {}
    base_p = {p["id"]: p for p in BASE["problems"]}
    for f in glob.glob(os.path.join(ROOT, "content", "*.json")):
        slug = os.path.basename(f)[:-5]
        if slug not in SLUGS: continue
        c = json.load(open(f)); new = {p["id"]: p for p in c.get("problems", [])}
        for pid in c["module"]["problems"]:
            p = new.get(pid) or base_p.get(pid) or {}
            idx.setdefault(slug, {})[re.sub(r"[^a-z0-9]", "", str(p.get("title", "")).lower())] = pid
    return idx


def main():
    files = sorted(glob.glob(os.path.join(ROOT, "content", "*.json")))
    files = [f for f in files if not os.path.basename(f).startswith("_")]
    want = sys.argv[1:]
    all_ids = {}
    errs = []
    for f in files:
        slug = os.path.basename(f)[:-5]
        if slug not in SLUGS: errs.append(f"{slug}: not a known topic slug"); continue
        if want and slug not in want:
            try:
                for p in json.load(open(f)).get("problems", []): all_ids.setdefault(p.get("id"), slug)
            except Exception: pass
            continue
        errs += check_file(f, all_ids)
    # extra problem files: checked when named as extra/<name> (or with no args)
    titles = topic_title_index()
    for f in sorted(glob.glob(os.path.join(ROOT, "content", "extra", "*.json"))):
        name = "extra/" + os.path.basename(f)[:-5]
        if want and name not in want:
            try:
                c = json.load(open(f))
                for p in c.get("problems", []):
                    all_ids.setdefault(p.get("id"), name)
                    titles.setdefault(c.get("topic"), {}).setdefault(re.sub(r"[^a-z0-9]", "", str(p.get("title", "")).lower()), p.get("id"))
            except Exception: pass
            continue
        errs += check_extra(f, all_ids, titles)
    print("\n".join(errs) if errs else "OK: all checked files pass")
    sys.exit(1 if errs else 0)


main()
