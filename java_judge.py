#!/usr/bin/env python3
"""Local Java judge for DSA Dojo.

Run:  python3 java_judge.py            (listens on 127.0.0.1:7777)
The site sends your Main.java and the test inputs here; this compiles with javac and runs each test.

Safety: it listens on this computer only (127.0.0.1) and accepts requests only from the origins
listed in ALLOWED_ORIGINS, so other websites you visit cannot make it run code.
Add your deployed site's address with:  python3 java_judge.py --origin https://your-site.vercel.app
"""
import json, os, shutil, subprocess, sys, tempfile, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 7777
ALLOWED_ORIGINS = {"http://localhost:8000", "http://127.0.0.1:8000", "http://localhost:5500", "http://127.0.0.1:5500"}
args = sys.argv[1:]
while args:
    a = args.pop(0)
    if a == "--origin" and args: ALLOWED_ORIGINS.add(args.pop(0).rstrip("/"))
    elif a == "--port" and args: PORT = int(args.pop(0))


def judge(body):
    code = str(body.get("code", ""))[:200000]
    inputs = [str(x) for x in body.get("inputs", [])][:60]
    expected = body.get("expected")
    tl = min(float(body.get("tl", 5)), 15)
    stop = bool(body.get("stopOnFail"))
    td = tempfile.mkdtemp(prefix="dsadojo-")
    try:
        open(os.path.join(td, "Main.java"), "w").write(code)
        c = subprocess.run(["javac", "-encoding", "UTF-8", "Main.java"], cwd=td, capture_output=True, text=True, timeout=60)
        if c.returncode != 0:
            return {"compileError": (c.stderr or c.stdout)[-4000:]}
        results = []
        for i, inp in enumerate(inputs):
            t0 = time.time()
            try:
                r = subprocess.run(["java", "-Xss64m", "-cp", td, "Main"], input=inp, capture_output=True, text=True, timeout=tl)
                st = "AC" if r.returncode == 0 else "RE"
                out, err = r.stdout[:5000000], r.stderr[-4000:]
            except subprocess.TimeoutExpired:
                st, out, err = "TLE", "", "time limit"
            results.append({"status": st, "out": out, "err": err, "time": round(time.time() - t0, 2)})
            if stop and expected is not None:
                norm = lambda s: "\n".join(l.rstrip() for l in str(s).replace("\r", "").split("\n")).strip()
                if st != "AC" or norm(out) != norm(expected[i]): break
        return {"results": results}
    finally:
        shutil.rmtree(td, ignore_errors=True)


class H(BaseHTTPRequestHandler):
    def cors(self):
        o = self.headers.get("Origin", "")
        if o in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", o)
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Vary", "Origin")
        return o in ALLOWED_ORIGINS

    def do_OPTIONS(self):
        ok = self.headers.get("Origin", "") in ALLOWED_ORIGINS
        self.send_response(204 if ok else 403); self.cors(); self.end_headers()

    def do_POST(self):
        if self.path != "/run" or self.headers.get("Origin", "") not in ALLOWED_ORIGINS:
            self.send_response(403); self.end_headers(); return
        n = int(self.headers.get("Content-Length", 0) or 0)
        if n > 5_000_000:
            self.send_response(413); self.end_headers(); return
        try:
            res = judge(json.loads(self.rfile.read(n)))
            data, code = json.dumps(res).encode(), 200
        except Exception as e:
            data, code = json.dumps({"error": str(e)}).encode(), 500
        self.send_response(code); self.cors()
        self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(data)))
        self.end_headers(); self.wfile.write(data)

    def log_message(self, fmt, *a):
        sys.stderr.write("judge: " + (fmt % a) + "\n")


if __name__ == "__main__":
    if not shutil.which("javac"):
        sys.exit("javac not found. Install a JDK first.")
    print(f"DSA Dojo Java judge on http://127.0.0.1:{PORT}  (allowed sites: {', '.join(sorted(ALLOWED_ORIGINS))})")
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
