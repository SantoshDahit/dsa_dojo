# DSA Dojo

Personal DSA practice site: 21 topics in the DSA Yatra order, with the same number of problems per topic (546 + warm-up/extras), a pattern lesson + quick check per topic,
problems easy → hard, code editor, real judge, step-by-step dry-run visualizer, notes, and spaced review.

- **Python** runs inside the page (Pyodide, loaded from jsDelivr).
- **Java** is judged for real by `java_judge.py` running on your own computer (needs a JDK).
- **Show solution → review:** opening a solution, using a hint, or failing more than once puts the problem
  in Review. It comes back after 1, 3, 7 and 21 days.
- Every problem and topic has "Watch" buttons: YouTube searches (general, take U forward, NeetCode).
- Progress is saved in this browser (localStorage).

## Run locally
```
python3 -m http.server 8000      # the site → http://localhost:8000
python3 java_judge.py            # optional, for Java (second terminal)
```
On a deployed site, allow its address in the judge: `python3 java_judge.py --origin https://your-site.vercel.app`

## Content
- `base/` — the original Code Dojo course (warm-up, extras, existing problems).
- `content/<topic>.json` — one file per DSA topic (lesson, quick check, first problems). See `content/_BRIEF.md`.
- `content/extra/*.json` — more problems for a topic: `{"topic": slug, "problems": [...]}`. See `content/_BRIEF_MORE.md`.
- `python3 validate.py [topic …]` — runs every Python and Java solution on every test.
- `python3 build.py` — writes `data.json`, `quiz.json` and `tests/<id>.json` (full tests, loaded on submit), and stamps the app.js version into index.html.
