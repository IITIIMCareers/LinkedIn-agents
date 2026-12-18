#!/usr/bin/env python3
"""Regenerate skills.js from the upstream skill folders. Run after updating ./skills."""
import json, re, sys
from pathlib import Path
root = Path(__file__).parent
skills = {}
for d in sorted((root / "skills").iterdir()):
    f = d / "SKILL.md"
    if not f.exists():
        continue
    m = re.match(r"---\n(.*?)\n---\n(.*)", f.read_text(encoding="utf-8"), re.S)
    front, body = m.groups()
    name = re.search(r"^name:\s*(.+)$", front, re.M).group(1).strip()
    desc = re.search(r"^description:\s*>-?\n((?:[ \t]+.+\n?)+)", front, re.M)
    desc = " ".join(l.strip() for l in desc.group(1).splitlines()) if desc else ""
    extras = "\n\n".join(f"--- FILE: {x.name} ---\n{x.read_text(encoding='utf-8')}" for x in sorted(d.iterdir())
                         if x.suffix in (".json", ".md") and x.name not in ("SKILL.md", "words.json"))
    skills[name] = {"description": desc, "body": body, "extras": extras}
words = json.loads((root / "skills/li-human/words.json").read_text(encoding="utf-8"))
words = {k: words.get(k, {} if k == "swap" else []) for k in ("swap", "cut", "watch")}
(root / "skills.js").write_text("window.STUDIO_DATA = " + json.dumps({"skills": skills, "words": words}, ensure_ascii=False) + ";\n", encoding="utf-8")
print(f"wrote skills.js with {len(skills)} skills")
