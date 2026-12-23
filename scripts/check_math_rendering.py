"""Check that GitHub renders every formula in the tutorial exactly as written.

GitHub parses markdown before it looks for math, so inside ordinary $...$ and $$...$$ a backslash before punctuation
(\\, \\; \\{ \\} \\| \\%) is dropped, * and _ can pair up as emphasis, a line inside a formula that starts with + or -
becomes a list item, and a formula that spans a line break is not recognised. The tutorial therefore writes display
math as ```math blocks and any inline formula with such characters as $`...`$; both are code to markdown and reach
the math renderer verbatim. One exception: inside a list item that also has inline math, GitHub shows a ```math block
as code, so a displayed formula there is written as its own paragraph $`\\displaystyle ...`$. And in a displayed
formula the page reads '<' followed by a letter as the start of an HTML tag, so write j < k with spaces.

This script renders each file through GitHub's Markdown API (`gh api markdown`, so the GitHub CLI must be logged in)
and reports (1) formulas that were not recognised: a '$' left in the text that is not a price or a currency label
such as "($)", or a ```math block left as code, and (2) formulas that were changed: the TeX GitHub hands to its renderer does not appear in the source.

    python scripts/check_math_rendering.py                 # docs/tutorial/*.md
    python scripts/check_math_rendering.py FILE.md [...]

Exit status 1 if any formula would be shown wrongly.
"""
from __future__ import annotations

import argparse
import html
import json
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def render(text: str, tries: int = 4) -> str:
    payload = json.dumps({"text": text, "mode": "gfm", "context": "RasmusCodes/optimal-execution-lab"})
    for attempt in range(tries):
        r = subprocess.run(["gh", "api", "markdown", "--input", "-"], capture_output=True, text=True,
                           encoding="utf-8", input=payload)
        if r.returncode == 0:
            return r.stdout
        time.sleep(2 + 3 * attempt)                          # network hiccups (TLS timeouts) are common
    raise SystemExit(f"gh api markdown failed: {r.stderr.strip()}")


def squash(s: str) -> str:
    return re.sub(r"\s+", "", s)


def check(path: Path) -> tuple[int, list[str], list[str]]:
    src = path.read_text(encoding="utf-8")
    out = render(src)
    formulas = re.findall(r"<math-renderer[^>]*>(.*?)</math-renderer>", out, flags=re.S)
    changed = []
    for f in formulas:
        tex = html.unescape(html.unescape(f)).strip()      # the page decodes once more: p &lt; a is shown as p < a
        inner = tex[2:-2] if tex.startswith("$$") and tex.endswith("$$") else tex[1:-1]
        if squash(inner) not in squash(src):
            changed.append(re.sub(r"\s+", " ", inner)[:120])
        # seen on github.com, not in the API's HTML: in a displayed formula the page parses '<' + letter as a tag
        elif tex.startswith("$$") and re.search(r"<[A-Za-z/!?]", inner):
            changed.append("'<' before a letter (the page reads a tag): " + re.sub(r"\s+", " ", inner)[:80])
    rest = re.sub(r"<math-renderer.*?</math-renderer>", "M", out, flags=re.S)
    missed = []
    for m in re.finditer(r'<pre lang="math".*?</pre>', rest, flags=re.S):    # a ```math block GitHub left as code
        missed.append("math block shown as code: " + " ".join(re.sub(r"<[^>]+>", " ", m.group(0)).split())[:80])
    rest = re.sub(r"<pre.*?</pre>|<code[^>]*>.*?</code>", "C", rest, flags=re.S)
    for m in re.finditer(r"\$(?![\d),])", rest):            # '$5', '($)', '($, ...': a price or a unit
        if m.start() and rest[m.start() - 1] == "$":
            continue
        missed.append(html.unescape(re.sub(r"\s+", " ", rest[max(0, m.start() - 50): m.start() + 60])))
    return len(formulas), changed, missed


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="*", type=Path, help="markdown files (default: docs/tutorial/*.md)")
    files = ap.parse_args(argv).files or sorted((ROOT / "docs" / "tutorial").glob("*.md"))
    missing = [str(f) for f in files if not f.is_file()]
    if missing:
        ap.error("no such file: " + ", ".join(missing))
    bad = 0
    for f in files:
        n, changed, missed = check(f)
        bad += len(changed) + len(missed)
        name = f.resolve().relative_to(ROOT).as_posix() if f.resolve().is_relative_to(ROOT) else str(f)
        print(f"{name}: {n} formulas, {len(changed)} changed by GitHub, {len(missed)} not recognised")
        for c in changed:
            print("    changed:       ", c)
        for m in missed:
            print("    not recognised:", m)
    print("all formulas render as written" if not bad else f"{bad} problems")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
