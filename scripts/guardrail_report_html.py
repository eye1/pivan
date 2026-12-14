from __future__ import annotations

import html
from pathlib import PurePosixPath

PREVIEW_ROWS = 8
STATUS_LABEL = {"ok": "Under control", "watch": "Watch", "act": "Act"}
LANGUAGE_ORDER = ("TypeScript", "Rust", "Python")
LANGUAGE_OF = {"JS/TS": "TypeScript", "Rust": "Rust", "Python": "Python"}

CSS = """
:root{--bg:#f6f6f7;--panel:#fff;--text:#1d1d1f;--muted:#5f6368;--line:#e4e4e8;--accent:#2f5fd0;
--ok:#1e7a3c;--ok-bg:#e6f4ea;--watch:#8a5a00;--watch-bg:#fff4e0;--act:#b42318;--act-bg:#fde7e7;
--bar:#e8a3a3;--bar-doc:#b9c8ee;--chip:#eef0f4;--missing-bg:#fdf0d5;--missing-line:#e7c27d}
@media (prefers-color-scheme:dark){:root{--bg:#17181a;--panel:#202124;--text:#e8e8ea;--muted:#a3a7ad;
--line:#35373b;--accent:#8ab4f8;--ok:#81c995;--ok-bg:#1d3326;--watch:#ffd78a;--watch-bg:#3b2f17;
--act:#ff8a80;--act-bg:#4a2323;--bar:#8a3b3b;--bar-doc:#3a4f7a;--chip:#2c2e33;--missing-bg:#3b2f17;--missing-line:#7a5a22}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:1020px;margin:0 auto;padding:28px 24px 64px}h1{font-size:26px;margin:0}h2{font-size:17px;margin:0 0 6px}
h3{font-size:15px;margin:0}.meta,.muted,.sub{color:var(--muted)}.sub{font-weight:400;font-size:13px;margin-left:6px}
.small{font-size:13px}.lead{margin:0 0 12px;color:var(--muted)}a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-word}
section{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:20px 22px;margin:16px 0}
.banner{background:var(--missing-bg);border:1px solid var(--missing-line);border-radius:12px;padding:16px 20px;margin:16px 0}
.banner b{display:block;margin-bottom:4px}.answer{display:flex;gap:12px;align-items:flex-start;font-size:17px;padding:12px 14px;border-radius:10px}
.answer.ok{background:var(--ok-bg)}.answer.watch{background:var(--watch-bg)}.answer.act{background:var(--act-bg)}
.dot{flex:none;width:14px;height:14px;border-radius:50%;margin-top:6px}.ok .dot{background:var(--ok)}.watch .dot{background:var(--watch)}.act .dot{background:var(--act)}
.takeaways{margin:16px 0 0;padding-left:22px}.takeaways li{margin:8px 0}.author{margin:12px 0 0}
table{width:100%;border-collapse:collapse}th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font-size:12px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.03em}
.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.nowrap{white-space:nowrap}
.bars td{vertical-align:middle}.barcell{width:38%}.bar{display:block;height:12px;border-radius:6px;background:var(--bar)}.bar.doc{background:var(--bar-doc)}
.over{color:var(--act);font-weight:600}.note{margin-top:4px;font-size:13px}.note .tag{font-weight:600;margin-right:4px}
.note.ok .tag{color:var(--ok)}.note.watch .tag{color:var(--watch)}.note.act .tag{color:var(--act)}
tr.watch{background:var(--watch-bg)}tr.act{background:var(--act-bg)}
details.more summary{cursor:pointer;color:var(--accent);font-size:13px;margin-top:10px}
.langs{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:18px}
.lang{border:1px solid var(--line);border-radius:10px;padding:14px 16px}.lang.flag{background:var(--watch-bg)}
.big{font-size:30px;font-weight:650;line-height:1.2;margin-top:6px}.plain{list-style:none;padding:0;margin:8px 0 0}.plain li{margin:0 0 10px}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}.chip{background:var(--chip);border-radius:999px;padding:2px 10px;font-size:13px}
.accepted{display:grid;grid-template-columns:1fr 1fr;gap:14px}.acc{display:flex;gap:12px;align-items:flex-start}
.acc .n{font-size:24px;font-weight:650;min-width:44px;text-align:right;color:var(--muted)}ul{margin:6px 0 0;padding-left:20px}
.empty{color:var(--muted);margin:0}
@media (max-width:760px){.langs,.accepted{grid-template-columns:1fr}}
"""


def esc(value: object) -> str:
    return html.escape("" if value is None else str(value))


def kib(size: int) -> str:
    if abs(size) < 1024:
        return f"{size} B"
    return f"{size / 1024:.1f}".removesuffix(".0") + " KB"


def percent(before: int, after: int) -> str:
    if before <= 0:
        return ""
    share = (after - before) / before * 100
    return f"({'<1' if share < 1 else f'{share:.0f}'}%)"


class Page:
    def __init__(self, facts: dict, analysis: dict | None, state: str):
        self.facts, self.analysis, self.state = facts, analysis, state
        self.notes = analysis["notes"] if analysis else {}
        self.parts: list[str] = []

    def add(self, text: str) -> None:
        self.parts.append(text)

    def note(self, fact_id: str) -> str:
        note = self.notes.get(fact_id)
        if not note:
            return ""
        return (f"<div class='note {note['status']}'><span class='tag'>{esc(STATUS_LABEL[note['status']])}</span>"
                f"{esc(note['text'])}</div>")

    def row_class(self, fact_id: str) -> str:
        note = self.notes.get(fact_id)
        return f" class='{note['status']}'" if note and note["status"] != "ok" else ""

    def link(self, item: dict) -> str:
        url = self.facts["repository"]["url"]
        label = esc(item["subject"]) or esc(item["commit"])
        if url and item.get("pr"):
            return f"<a href='{esc(url)}/pull/{item['pr']}'>{label}</a>"
        if url:
            return f"<a href='{esc(url)}/commit/{esc(item['commit'])}'>{label}</a>"
        return label

    def header(self) -> None:
        repo = self.facts["repository"]
        self.add("<header><h1>Are guardrail exceptions under control?</h1>"
                 f"<p class='meta'>main <code>{esc(repo['head'])}</code> · {esc(repo['date'])} · "
                 f"facts <code>{esc(self.facts['factsId'])}</code></p></header>")

    def verdict(self) -> None:
        guide = esc(self.facts["analysisGuide"])
        if self.state == "missing":
            self.add("<div class='banner'><b>Analysis not written yet.</b>This page shows measurements only. "
                     "The verdict, takeaways and notes come from an analysis file that an AI session or a person "
                     f"writes from the facts file; see <code>{guide}</code>.</div>")
            return
        if self.state == "stale":
            self.add("<div class='banner'><b>Analysis is out of date.</b>It was written for facts "
                     f"<code>{esc(self.analysis['factsId'])}</code>, but the measurements are now "
                     f"<code>{esc(self.facts['factsId'])}</code>. Rewrite it before relying on the verdict; "
                     f"see <code>{guide}</code>.</div>")
        verdict = self.analysis["verdict"]
        self.add(f"<section><div class='answer {verdict['status']}'><span class='dot'></span><div>"
                 f"<b>{esc(verdict['headline'])}</b> {esc(verdict['summary'])}</div></div><ol class='takeaways'>")
        for item in self.analysis["takeaways"]:
            self.add(f"<li><b>{esc(item['action'])}</b> {esc(item['detail'])}</li>")
        self.add(f"</ol><p class='author small muted'>Analysis by {esc(self.analysis['author'])}.</p></section>")

    def raised_limits(self) -> None:
        limits = self.facts["limitChanges"]
        raised = limits["raised"]
        self.add("<section><h2>1 · Limits raised instead of fixed <span class='sub'>watch list</span></h2>"
                 f"<p class='lead'>Since {esc(limits['since'])}, recorded limits were lowered {limits['lowered']} times "
                 f"and raised {len(raised)} times. A raise means a change grew a capped file or finding count and "
                 "updated its record instead of fixing it.</p>")
        if raised:
            self.add("<table><thead><tr><th>Date</th><th>What</th><th class='num'>Before</th><th class='num'>After</th>"
                     "<th class='num'>Growth</th><th>Change</th></tr></thead><tbody>")
            for item in raised:
                self.add(f"<tr{self.row_class(item['id'])}><td class='nowrap'>{esc(item['date'])}</td>"
                         f"<td><code>{esc(item['identity'])}</code><div class='muted small'>{esc(item['kind'])}</div>"
                         f"{self.note(item['id'])}</td><td class='num'>{item['from']:,}</td><td class='num'>{item['to']:,}</td>"
                         f"<td class='num'>+{item['to'] - item['from']:,} <span class='muted'>{percent(item['from'], item['to'])}</span></td>"
                         f"<td>{self.link(item)}</td></tr>")
            self.add("</tbody></table>")
        else:
            self.add("<p class='empty'>No limit has been raised.</p>")
        if limits["added"]:
            self.add("<details class='more'><summary>"
                     f"{len(limits['added'])} new records added after the baseline</summary><ul class='small'>")
            for item in limits["added"]:
                self.add(f"<li>{esc(item['date'])} <code>{esc(item['identity'])}</code> "
                         f"<span class='muted'>{esc(item['kind'])}</span> — {self.link(item)}{self.note(item['id'])}</li>")
            self.add("</ul></details>")
        self.add("</section>")

    def bars(self, items: list[dict], label, size, bar_class: str) -> None:
        peak = max((item["over"] for item in items), default=1) or 1
        rows = []
        for item in items:
            width = max(item["over"] / peak * 100, 1)
            rows.append(f"<tr{self.row_class(item['id'])}><td>{label(item)}{self.note(item['id'])}</td>"
                        f"<td class='barcell'><span class='bar {bar_class}' style='width:{width:.0f}%'></span></td>"
                        f"<td class='num'>{size(item)}</td><td class='num over'>+{kib(item['over'])}</td></tr>")
        self.add(f"<table class='bars'><tbody>{''.join(rows[:PREVIEW_ROWS])}</tbody></table>")
        if len(rows) > PREVIEW_ROWS:
            self.add(f"<details class='more'><summary>Show {len(rows) - PREVIEW_ROWS} more</summary>"
                     f"<table class='bars'><tbody>{''.join(rows[PREVIEW_ROWS:])}</tbody></table></details>")

    def oversized(self) -> None:
        data = self.facts["oversizedFiles"]
        items = data["items"]
        self.add("<section><h2>2 · Oversized source files <span class='sub'>debt to pay down</span></h2>"
                 f"<p class='lead'>{len(items)} files are over the {kib(data['ceiling'])} production cap by "
                 f"{kib(sum(item['over'] for item in items))} in total.</p>")
        path = PurePosixPath
        self.bars(items, lambda item: (f"<span class='muted small'>{esc(path(item['path']).parent)}/</span><br>"
                                       f"<b>{esc(path(item['path']).name)}</b>"),
                  lambda item: kib(item["bytes"]), "")
        self.add("</section>")

    def docs(self) -> None:
        items = self.facts["docsOverBudget"]["items"]
        self.add("<section><h2>3 · Docs over budget <span class='sub'>debt to pay down</span></h2>"
                 f"<p class='lead'>{len(items)} doc sections or files are over their size budget by "
                 f"{kib(sum(item['over'] for item in items))} in total.</p>")
        self.bars(items, lambda item: (f"<b>{esc(PurePosixPath(item['path']).name)}</b><br><span class='muted small'>"
                                       f"{esc((item['section'] or 'whole file').lstrip('# '))}</span>"),
                  lambda item: f"{kib(item['bytes'])} <span class='muted'>/ {kib(item['budget'])}</span>", "doc")
        self.add("</section>")

    def lint(self) -> None:
        lint = self.facts["lint"]
        groups = {language: [] for language in LANGUAGE_ORDER}
        for item in lint["inline"]:
            groups[LANGUAGE_OF[item["language"]]].append(item)
        self.add("<section><h2>4 · Lint exceptions <span class='sub'>by language</span></h2>"
                 f"<p class='lead'>{len(lint['inline'])} inline exceptions in production code and "
                 f"{lint['recorded']['total']} recorded Python lint findings.</p><div class='langs'>")
        for language, items in groups.items():
            inactive = [item for item in items if item["inactive"]]
            rules = sorted({item["rule"] or item["type"] for item in items})
            self.add(f"<div class='lang{' flag' if inactive else ''}'><h3>{language}</h3><div class='big'>{len(items)}</div>"
                     f"<div class='muted small'>inline{': ' + esc(', '.join(rules)) if rules else ''}</div>")
            if inactive:
                self.add(f"<p class='small'><b>{len(inactive)} suppress nothing:</b> {esc(inactive[0]['inactive'])}.</p>")
            if items:
                body = "".join(
                    f"<li><code>{esc(PurePosixPath(item['path']).name)}:{item['line']}</code> "
                    f"<span class='chip'>{esc(item['rule'] or item['type'])}</span>"
                    f"<div class='muted small'>{esc(item['reason']) or 'no reason given'}</div>{self.note(item['id'])}</li>"
                    for item in items)
                self.add(f"<details class='more'><summary>Show {len(items)}</summary><ul class='plain'>{body}</ul></details>")
            if language == "Python" and lint["recorded"]["total"]:
                chips = "".join(f"<span class='chip'><b>{esc(rule)}</b> {count}</span>"
                                for rule, count in lint["recorded"]["byRule"].items())
                self.add(f"<p class='small muted'>Plus {lint['recorded']['total']} recorded ruff findings in "
                         f"{lint['recorded']['files']} files:</p><div class='chips'>{chips}</div>")
            self.add("</div>")
        self.add("</div><h3>Relaxed in config files</h3>")
        relaxations = self.analysis["configRelaxations"] if self.analysis else None
        if relaxations is None:
            sources = ", ".join(f"<code>{esc(item['path'])}</code>" for item in self.facts["configSources"])
            self.add(f"<p class='empty'>Not reviewed yet. The analysis lists what {sources} relax.</p>")
        elif not relaxations:
            self.add("<p class='empty'>The analysis found no relaxations.</p>")
        else:
            self.add("<table><thead><tr><th>Language</th><th>Where</th><th>What is relaxed</th><th>Why</th></tr></thead><tbody>")
            for item in relaxations:
                self.add(f"<tr><td class='nowrap'>{esc(item['language'])}</td><td><b>{esc(item['scope'])}</b>"
                         f"<div class='muted small'><code>{esc(item['source'])}</code></div></td>"
                         f"<td>{esc(item['relaxed'])}</td><td class='muted'>{esc(item['why'])}</td></tr>")
            self.add("</tbody></table>")
        self.add("</section>")

    def accepted(self) -> None:
        self.add("<section><h2>Accepted by design <span class='sub'>no action</span></h2><div class='accepted'>")
        for item in self.facts["accepted"]:
            self.add(f"<div class='acc'><div class='n'>{item['count']}</div><div><b>{esc(item['label'])}</b>"
                     f"<div class='muted small'>{esc(item['note'])}</div></div></div>")
        self.add("</div></section><section><h2>Not checked here</h2><ul class='small'>")
        for item in self.facts["uncovered"]:
            self.add(f"<li><code>{esc(item['source'])}</code> — {esc(item['note'])}</li>")
        self.add("</ul></section>")


def render(facts: dict, analysis: dict | None, state: str) -> str:
    page = Page(facts, analysis, state)
    for part in (page.header, page.verdict, page.raised_limits, page.oversized, page.docs, page.lint, page.accepted):
        part()
    return ("<!doctype html><html lang='en'><head><meta charset='utf-8'>"
            "<meta name='viewport' content='width=device-width,initial-scale=1'><title>Guardrail exceptions</title>"
            f"<style>{CSS}</style></head><body><main>{''.join(page.parts)}</main></body></html>\n")
