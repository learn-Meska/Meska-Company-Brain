#!/usr/bin/env python3
"""Build one Meska-branded Arabic transcript PDF for a training day, one section per recording.

usage: make_pdf.py meta.json cache_dir out.pdf
meta.json: {"program","day","date","time","trainer","support","duration","summary":[...],
            "parts":[{"n","audio_id","file","minutes"}]}; cache_dir/<audio_id>.json is each part's Whisper output.
"""
import base64, html, json, re, subprocess, sys, tempfile, pathlib

ASSETS = pathlib.Path(__file__).resolve().parent / "assets"
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


def fonts_css():
    out = ""
    for weight, f in [(400, "Poppins-Regular.ttf"), (600, "Poppins-SemiBold.ttf")]:
        data = base64.b64encode((ASSETS / f).read_bytes()).decode()
        out += f"@font-face {{ font-family: Poppins; font-weight: {weight}; src: url(data:font/ttf;base64,{data}) format('truetype') }}\n"
    return out


def print_pdf(html_path, out):
    """Chrome on a Mac; Playwright's Chromium anywhere else (the cloud run)."""
    if pathlib.Path(CHROME).exists():
        subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-pdf-header-footer", f"--print-to-pdf={out}", f"file://{html_path}"], check=True, capture_output=True)
        return
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page()
        pg.goto(f"file://{html_path}", wait_until="load")
        pg.pdf(path=str(out), prefer_css_page_size=True, print_background=True)
        b.close()


def secs(ts: str) -> int:
    h, m, s = ts.split(":")
    return int(h) * 3600 + int(m) * 60 + int(float(s.replace(",", ".")))


def clean(text: str) -> str:
    text = text.strip()
    # whisper loops: the same word or phrase many times in a row
    text = re.sub(r"\b(\S+)(?:\s+\1\b){2,}", r"\1", text)
    text = re.sub(r"(\S+ \S+ \S+)(?: \1){1,}", r"\1", text)
    return text


def paragraphs(segments, every=40):
    """Group segments into paragraphs of about `every` seconds, dropping repeated lines."""
    out, cur, start, last = [], [], None, None
    for s in segments:
        t = clean(s["text"])
        if not t or t == last:
            continue
        last = t
        at = secs(s["timestamps"]["from"])
        if start is None:
            start = at
        cur.append(t)
        if at - start >= every and re.search(r"[؟?.!]$|^\S+$", t) is None or at - start >= every * 1.5:
            out.append((start, " ".join(cur)))
            cur, start = [], None
    if cur:
        out.append((start, " ".join(cur)))
    return out


def speaker(sid):
    return f"المتحدث {int(sid.rsplit('_', 1)[1]) + 1}" if sid else ""


def scribe_paragraphs(words, every=40):
    """ElevenLabs Scribe words -> [(start secs, [(speaker label, text), ...])], a paragraph about every 40 s;
    speaker changes stay inside the paragraph so quick back-and-forth reads as one block."""
    out, turns, cur, start, spk = [], [], "", None, None
    def close_turn():
        nonlocal cur
        if cur.strip():
            turns.append((speaker(spk), cur.strip()))
        cur = ""
    for w in words:
        if w["type"] == "audio_event":
            continue
        if w["type"] == "word":
            if start is not None and (w["start"] - start >= every and (cur.rstrip()[-1:] in ".؟?!" or w.get("speaker_id") != spk) or w["start"] - start >= every * 1.5):
                close_turn()
                out.append((int(start), turns))
                turns, start = [], None
            if w.get("speaker_id") != spk:
                close_turn()
                spk = w.get("speaker_id")
            if start is None:
                start = w["start"]
        cur += w["text"]
    close_turn()
    if turns:
        out.append((int(start or 0), turns))
    return out


def part_paragraphs(d):
    """Paragraphs for one recording's cached transcript, ElevenLabs or (older) Whisper: [(start, [(speaker, text)])]."""
    if "words" in d:
        return scribe_paragraphs(d["words"])
    return [(t, [("", x)]) for t, x in paragraphs(d["transcription"])]


def mmss(n: int) -> str:
    return f"{n // 3600}:{n % 3600 // 60:02d}:{n % 60:02d}" if n >= 3600 else f"{n // 60:02d}:{n % 60:02d}"


def build(meta: dict, cache: pathlib.Path) -> str:
    logo = base64.b64encode((ASSETS / "logo-horizontal-white-text.png").read_bytes()).decode()
    e = html.escape
    facts = [("البرنامج", meta["program"]), ("اليوم", meta["day"]), ("التاريخ", meta["date"]), ("الوقت", meta["time"]),
             ("المدرب", meta["trainer"]), ("الدعم", meta.get("support") or "—"), ("عدد التسجيلات", str(len(meta["parts"]))), ("المدة الكلية", meta["duration"])]
    facts_html = "".join(f"<div class='f'><span>{e(k)}</span><b>{e(v)}</b></div>" for k, v in facts)
    summary = "".join(f"<li>{e(x)}</li>" for x in meta.get("summary", []))
    many = len(meta["parts"]) > 1
    paras = ""
    for part in meta["parts"]:
        d = json.loads((cache / f"{part['audio_id']}.json").read_text())
        if many:
            paras += f"<h3>الجزء {part['n']}<small>{part['minutes']} دقيقة · <bdi>{e(part['file'])}</bdi></small></h3>"
        paras += "<div class='part'>" + "".join(f"<div class='p'><span class='ts'>{mmss(t)}</span><p>{' '.join((f'<b class=sp>{sp}:</b> ' if sp else '') + e(x) for sp, x in turns)}</p></div>" for t, turns in part_paragraphs(d)) + "</div>"
    parts_list = "".join(f"<li>الجزء {p['n']}: <bdi>{e(p['file'])}</bdi> ({p['minutes']} دقيقة)</li>" for p in meta["parts"]) if many else ""
    note = e(meta.get("note", "تفريغ آلي (ElevenLabs Scribe). «المتحدث 1، 2…» تمييز آلي للأصوات وليس أسماء. قد يحتوي على كلمات غير دقيقة، فارجع للتسجيل عند الشك."))
    return f"""<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
{fonts_css()}
@page {{ size: A4; margin: 16mm 15mm 18mm; @bottom-center {{ content: counter(page) " / " counter(pages); font: 8pt Poppins; color:#2563EB; direction: ltr; unicode-bidi: isolate }} }}
* {{ box-sizing: border-box }}
body {{ font-family: 'Geeza Pro', 'SF Arabic', 'Noto Naskh Arabic', 'Noto Sans Arabic', Poppins, sans-serif; color:#1F2937; font-size: 10.5pt; line-height: 1.85; margin:0 }}
.band {{ background: linear-gradient(150deg,#0B1E3A 0%,#14315E 45%,#1D4ED8 130%); color:#fff; border-radius:14px; padding:18px 22px 20px; margin-bottom:14px }}
.band img {{ height: 26px; display:block; margin-bottom: 14px }}
.kicker {{ font-family: Poppins; font-size:7.5pt; letter-spacing:2.5px; text-transform:uppercase; color:#93C5FD }}
h1 {{ font-size: 20pt; margin: 4px 0 2px; line-height:1.3 }}
.sub {{ color:#BFDBFE; font-size: 10pt }}
.facts {{ display:grid; grid-template-columns: repeat(4, 1fr); gap:8px; margin-bottom:14px }}
.f {{ background:#EFF6FF; border-radius:10px; padding:7px 10px; font-size:8.5pt; line-height:1.5 }}
.f span {{ display:block; color:#6B7280; font-size:7.5pt }}
.f b {{ color:#0B1E3A; font-weight:600; word-break: break-word }}
h2 {{ break-after: avoid; color:#0B1E3A; font-size: 13pt; margin: 16px 0 8px; border-bottom: 2px solid #2563EB; padding-bottom:4px }}
.callout {{ background: linear-gradient(90deg,#EFF6FF,#F8FBFF); border-right: 4px solid #2563EB; border-radius:10px; padding:10px 14px }}
.callout ul {{ margin:0; padding-right:18px }}
.callout li {{ margin: 3px 0 }}
.note {{ color:#6B7280; font-size:8.5pt; margin: 6px 0 0 }}
.p {{ display:flex; gap:10px; padding:6px 0; border-bottom: 1px solid #EEF2F7 }}
.p:nth-child(even) {{ background:#F6F9FF }}
.ts {{ flex: none; width: 46px; font-family: Poppins; font-size: 8pt; color:#2563EB; padding-top:3px; direction:ltr; text-align:center }}
.p p {{ margin:0 }}
.sp {{ color:#2563EB; font-weight:600 }}
h3 {{ break-after: avoid; color:#fff; background:#0B1E3A; border-radius:10px; font-size:11.5pt; padding:6px 14px; margin: 18px 0 6px; display:flex; justify-content:space-between; align-items:center }}
h3 small {{ color:#93C5FD; font-size:8.5pt; font-weight:400 }}
.parts {{ margin:6px 0 0; padding-right:18px; color:#374151; font-size:9pt }}
</style></head><body>
<div class="band"><img src="data:image/png;base64,{logo}"><div class="kicker">Session transcript</div>
<h1>تفريغ تسجيل الجلسة</h1><div class="sub">{e(meta["program"])} · {e(meta["day"])} · {e(meta["date"])}</div></div>
<div class="facts">{facts_html}</div>
<h2>ملخص</h2><div class="callout"><ul>{summary}</ul></div><p class="note">{note}</p>{f"<ul class='parts'>{parts_list}</ul>" if parts_list else ""}
<h2>النص الكامل</h2>{paras}
</body></html>"""


def main():
    mj, cache, out = sys.argv[1:4]
    page = build(json.load(open(mj)), pathlib.Path(cache))
    with tempfile.NamedTemporaryFile("w", suffix=".html", delete=False, encoding="utf-8") as f:
        f.write(page)
    print_pdf(f.name, out)
    print(out)


if __name__ == "__main__":
    main()
