# Brief: quick-check questions (DSA Dojo)

Each topic/lesson has a quick check. The site draws 10 random questions from the module's bank each attempt
(options shuffled), pass = 70%. Banks are too small; you add questions.

Write ONLY: content/quiz/<module id>.json  =  a JSON list of questions:
  {"q": "question text (use `backticks` for inline code)", "code": "python snippet or null", "stdin": "input for the snippet or \"\"",
   "options": [4 distinct short strings], "answer": 0-3, "why": "1-2 sentence explanation"}

Before writing, read the module's lesson and problems (content/<topic>.json + content/extra/<topic>-*.json for DSA topics;
base/data.json modules f1..f9, f6m, b7, b15, c1, c8 for warm-up/extras) and its existing questions
(content/<topic>.json "quiz", base/quiz.json) — do not repeat them.

Good question mix for a DSA topic (simple English, the learner is preparing for coding tests):
- Recognise the pattern: "Which approach fits this problem: …?"
- Complexity: time/space of the template or a variation.
- Trace: "What does this print?" with a short Python snippet (the checker RUNS it; the printed output must equal the answer option exactly).
- Spot the bug / which line is wrong / what breaks on an edge case (empty, one element, duplicates, negatives, overflow in Java).
- Next step: "In this state, what does the algorithm do next?"
- Java vs Python gotchas where relevant (int overflow, == on strings, integer division).
Keep options plausible (common mistakes), only one correct. Vary which index is correct.
For warm-up modules: basics of input/output, operators, conditions, loops, functions, lists/strings, dict/set, classes, Big-O —
in both Python and Java terms where useful (snippets must be Python so the checker can run them; Java can be shown inside "q" text).

Done means: `python3 validate_quiz.py <module ids…>` prints OK for your modules and each bank reaches the target size.
