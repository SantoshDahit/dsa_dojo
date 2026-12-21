# Brief for topic writers (DSA Dojo)

Project: /Users/santsohdahit/Downloads/dsa_dojo — a personal DSA learning site (editor + judge + step-by-step visualizer + spaced review).
The learner is a Java/Spring backend engineer (~2.5 yrs) preparing for coding tests; he goes blank when starting a problem.
Write in SIMPLE, plain English, short sentences.

## Your output
One file per topic: content/<slug>.json, same shape as content/_EXAMPLE.json:
{
  "module": {"id": "<slug>", "title": "...", "summary": "one line", "lesson": "<html>", "links": [{"name","url"}], "problems": [ordered ids]},
  "quiz": [3-4 questions: {"q","code" (python or null),"stdin","options":[4],"answer":0-3,"why"}],
  "problems": [ NEW problems only: {"id","title","level":1|2|3,"statement":"<html>","tests":[{"in","out"}],"hints":[3],"links":[],"sol_py","sol_java"} ]
}
- module.problems: about 10 ids in total, ordered easy -> hard so each one builds the pattern. Include the EXISTING ids you were given
  (they live in base/data.json — read them there for style and I/O conventions; do NOT copy them into "problems").
- Problems read stdin and print stdout (judge compares trimmed output). State the input/output format exactly in the statement,
  with constraints. Trees: one line, level-order values with "null" for missing children (check base/data.json "tree-levels" and
  follow it if it differs). Linked lists: n then n values. Graphs: "n m" then m edge lines. Grids: "r c" then r rows.
- tests: 6-8 per problem: the 2 first are the shown examples; include edge cases (empty / single / duplicates / negatives / max-ish size).
  Generate every expected "out" by RUNNING your solution, and cross-check with a brute force where you can.
- sol_py: clean Python 3, sys.stdin. sol_java: Java 17, `public class Main`, BufferedReader. Both must be efficient.
- hints: 3, from "what pattern is this" to "the key step"; no code.
- links: LeetCode / GFG / CSES page of the same classic problem ONLY when you are sure the URL exists. Otherwise [].
- Write all statements in your own words. Do not copy text from DSA Yatra, LeetCode or any site.
- ids: lowercase-hyphen, unique, not clashing with base/data.json ids.

## The lesson (most important: "a clear vision of the pattern")
HTML, ~500-900 words, sections with <h3>:
1. What the pattern is (one everyday picture).
2. How to recognise it: the signals in a problem statement (bullet list).
3. The template: code in BOTH languages inside
   <div class="dual"><pre class="lang-py">...</pre><pre class="lang-java">...</pre></div>  (escape < > & in code as &lt; &gt; &amp;)
4. Common variations (each mapped to one of this module's problems by title).
5. Complexity, and the classic mistakes.
6. "When you go blank" — 3-4 steps to start.
You may use <div class="tip"><b>Interview line:</b> ...</div>, <table>, <code>.
module.links: first item {"name":"DSA Yatra · <Topic>","url":"https://dsayatra.theboringeducation.com/sheets?topic=<slug>"}, then 1-3 good free references you are sure exist.

## Done means
`python3 validate.py <slug> [<slug> ...]` prints "OK" for your slugs (it runs sol_py AND sol_java on every test). Fix until it does.
Only write your own content/<slug>.json files. Do not edit any other file.
