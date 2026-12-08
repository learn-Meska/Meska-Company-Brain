#!/usr/bin/env python3
"""Daily transcription of training-session audio with ElevenLabs Scribe: one PDF per training day. See README.md.

Runs in a Claude Code cloud task (SUPABASE_URL from the environment; the Supabase and ElevenLabs keys are either
network secrets the cloud proxy adds to each request, or SUPABASE_SECRET_KEY / ELEVENLABS_API_KEY) or on a Mac (keys from ../meska-trainers/.env.local and
~/.config/meska/elevenlabs.key). Each recording's transcript is kept in storage (materials/_transcripts-cache/),
so a day can be rebuilt when a recording is added without sending the old ones to ElevenLabs again.

  job.py prepare [id]       transcribe every audio that is not in a transcript yet, grouped by training day
                            (only that training day if a booking id is given)
  job.py text <booking id>  print a day's prepared transcript (all parts) as plain text
  job.py finish             build + upload the PDF for every prepared day that has a summary
  job.py finish --dry-run   build the PDFs into work/ only, upload nothing
"""
import datetime as dt, json, os, pathlib, re, shutil, subprocess, sys, time, urllib.error, urllib.parse, urllib.request, uuid
from make_pdf import part_paragraphs, mmss

HERE = pathlib.Path(__file__).resolve().parent
WORK = HERE / "work"    # one folder per training day waiting for its summary
CACHE_PREFIX = "_transcripts-cache/"  # in the materials bucket: <audio id>.json per recording
ENV = HERE.parent / "meska-trainers" / ".env.local"
ELEVEN_KEY = pathlib.Path.home() / ".config/meska/elevenlabs.key"
ACTOR = "90c787f7-5651-450a-af2c-65877cda2794"  # Amr Khattab's app user: shown as the uploader
BUCKET = "materials"
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def settings():
    url = os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
    if url:  # cloud: key from the environment, or None when the proxy adds it as a network secret
        return url.rstrip("/"), os.environ.get("SUPABASE_SECRET_KEY")
    vals = {}
    for line in ENV.read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            vals[k.strip()] = v.strip().strip('"')
    return vals["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/"), vals["SUPABASE_SECRET_KEY"]


URL, KEY = settings()


def call(method, path, body=None, headers=None, raw=False):
    h = {"apikey": KEY, "Authorization": f"Bearer {KEY}"} if KEY else {}
    h.update(headers or {})
    data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
    if data is not None and "Content-Type" not in h:
        h["Content-Type"] = "application/json"
    req = urllib.request.Request(URL + path, data=data, method=method, headers=h)
    with urllib.request.urlopen(req, timeout=600) as r:
        out = r.read()
    return out if raw else (json.loads(out) if out else None)


def rest(query):
    return call("GET", "/rest/v1/" + query)


def obj(path):
    return f"/storage/v1/object/{BUCKET}/" + urllib.parse.quote(path)


def fmt_time(t):
    h, m = int(t[:2]), int(t[3:5])
    return f"{(h - 1) % 12 + 1}:{m:02d} {'ص' if h < 12 else 'م'}"


AR_DAYS = ["الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"]
AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]


def ar_date(iso):
    d = dt.date.fromisoformat(iso)
    return f"{AR_DAYS[d.weekday()]} {d.day} {AR_MONTHS[d.month - 1]} {d.year}"


def minutes(n):
    n = round(n)
    return f"{n} دقيقة" if n < 60 else f"{n // 60} ساعة و{n % 60} دقيقة" if n % 60 else f"{n // 60} ساعة"


def audios():
    return rest("booking_materials?select=id,booking_id,file_path,file_name,created_at&file_path=like.*%2Faudio-*&order=created_at")


def transcripts():
    """Transcript PDFs in the system: their rows, and the audio ids each one covers."""
    rows = rest("booking_materials?select=id,booking_id,file_path,created_at&file_path=like.*transcript-*")
    logs = rest("audit_log?select=details&action=eq.transcript_uploaded")
    covered = set()
    for l in logs:
        covered.update((l.get("details") or {}).get("audio_ids") or [])
    for r in rows:  # older uploads named the single audio they covered
        covered.update(UUID.findall(r["file_path"].rsplit("transcript-", 1)[1]))
    return rows, covered


def booking_meta(booking_id):
    b = rest(f"bookings?select=id,program_name,day_number,date,start_time,end_time,trainer_id,cofacilitator_id,shadower_ids&id=eq.{booking_id}")[0]
    ids = [x for x in [b["trainer_id"], b["cofacilitator_id"], *(b["shadower_ids"] or [])] if x]
    names = {t["id"]: t["full_name"] for t in rest(f"trainers?select=id,full_name&id=in.({','.join(ids)})")} if ids else {}
    support = []
    if b["cofacilitator_id"]:
        support.append(f"{names.get(b['cofacilitator_id'], '—')} (Co-facilitator)")
    support += [f"{names.get(s, '—')} (Shadower)" for s in b["shadower_ids"] or []]
    return {
        "booking_id": b["id"], "program": b["program_name"], "day_number": b["day_number"], "day": f"اليوم {b['day_number']}",
        "date": ar_date(b["date"]), "date_iso": b["date"], "time": f"{fmt_time(b['start_time'])} – {fmt_time(b['end_time'])}",
        "trainer": names.get(b["trainer_id"], "—"), "support": "، ".join(support) or "—",
    }


def scribe(path):
    """Send one audio file to ElevenLabs Scribe v2 (Arabic, speakers separated) and return its JSON."""
    key = os.environ.get("ELEVENLABS_API_KEY") or (ELEVEN_KEY.read_text().strip() if ELEVEN_KEY.exists() else None)
    boundary = uuid.uuid4().hex
    body = b""
    for k, v in {"model_id": "scribe_v2", "language_code": "ara", "diarize": "true", "tag_audio_events": "false"}.items():
        body += f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
    body += f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{path.name}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode()
    body += path.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request("https://api.elevenlabs.io/v1/speech-to-text", data=body, method="POST",
                                 headers={**({"xi-api-key": key} if key else {}), "Content-Type": f"multipart/form-data; boundary={boundary}"})
    try:
        with urllib.request.urlopen(req, timeout=3600) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as err:
        raise SystemExit(f"ElevenLabs refused {path.name}: HTTP {err.code} {err.read()[:300].decode(errors='replace')}")


def transcribe(a):
    """Transcript of one audio, from the cache or by sending it to ElevenLabs now (the local copy is deleted after)."""
    try:
        return json.loads(call("GET", obj(CACHE_PREFIX + f"{a['id']}.json"), raw=True))
    except urllib.error.HTTPError as err:
        if err.code not in (400, 404):
            raise
    tmp = WORK / "_tmp"
    tmp.mkdir(parents=True, exist_ok=True)
    src = tmp / ("audio" + pathlib.Path(a["file_path"]).suffix)
    try:
        src.write_bytes(call("GET", obj(a["file_path"]), raw=True))
        t0 = time.time()
        d = scribe(src)
        d["engine"] = "elevenlabs scribe_v2"
        d["duration_secs"] = d.get("audio_duration_secs") or 0
        call("POST", obj(CACHE_PREFIX + f"{a['id']}.json"), json.dumps(d, ensure_ascii=False).encode(),
             {"Content-Type": "application/json", "x-upsert": "true"})
        print(f"    transcribed {a['file_name']}: {round(d['duration_secs'] / 60)} min in {round(time.time() - t0)}s")
        return d
    finally:
        for f in tmp.glob("*"):
            f.unlink()
        tmp.rmdir()


def prepare(only=None):
    all_audio = audios()
    _, covered = transcripts()
    days = sorted({a["booking_id"] for a in all_audio if a["id"] not in covered and (only is None or a["booking_id"] == only)})
    print(f"{len(days)} training day(s) with audio that is not in a transcript yet")
    for booking_id in days:
        parts = [a for a in all_audio if a["booking_id"] == booking_id]
        meta = booking_meta(booking_id)
        print(f"  {meta['program']} Day {meta['day_number']} ({meta['date_iso']}): {len(parts)} part(s)")
        d = WORK / booking_id
        d.mkdir(parents=True, exist_ok=True)
        old = json.loads((d / "meta.json").read_text()) if (d / "meta.json").exists() else {}
        meta["parts"] = []
        for i, a in enumerate(parts, 1):
            t = transcribe(a)
            (d / "parts").mkdir(exist_ok=True)
            (d / "parts" / f"{a['id']}.json").write_text(json.dumps(t, ensure_ascii=False))
            meta["parts"].append({"n": i, "audio_id": a["id"], "file": a["file_name"], "uploaded": a["created_at"][:10], "minutes": round(t.get("duration_secs", 0) / 60)})
        same = [p["audio_id"] for p in old.get("parts", [])] == [p["audio_id"] for p in meta["parts"]]
        meta["summary"] = old.get("summary", []) if same else []
        meta["duration"] = minutes(sum(p["minutes"] for p in meta["parts"]))
        (d / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1))
    print("next: write each work/<booking id>/meta.json summary (python3 job.py text <booking id>), then: python3 job.py finish")


def text(booking_id):
    meta = json.loads((WORK / booking_id / "meta.json").read_text())
    print(f"# {meta['program']} · {meta['day']} · {meta['date']} · {len(meta['parts'])} part(s), {meta['duration']}")
    for p in meta["parts"]:
        print(f"\n## Part {p['n']} — {p['file']} ({p['minutes']} min)")
        for t, turns in part_paragraphs(json.loads((WORK / booking_id / "parts" / f"{p['audio_id']}.json").read_text())):
            for sp, x in turns:
                print(mmss(t) + " " + (f"{sp}: " if sp else "") + x)


def finish(dry=False):
    rows, _ = transcripts()
    for d in sorted(p.parent for p in WORK.glob("*/meta.json")):
        meta = json.loads((d / "meta.json").read_text())
        if not meta.get("summary"):
            print(f"  {d.name}: no summary yet, skipped")
            continue
        pdf = d / "transcript.pdf"
        subprocess.run([sys.executable, str(HERE / "make_pdf.py"), str(d / "meta.json"), str(d / "parts"), str(pdf)], check=True, capture_output=True)
        name = f"Transcript – {meta['program']} – Day {meta['day_number']}.pdf"
        if dry:
            print(f"  built (not uploaded): {pdf}")
            continue
        b = meta["booking_id"]
        path = f"{b}/brief-{int(time.time() * 1000)}-transcript-{b}.pdf"
        call("POST", obj(path), pdf.read_bytes(), {"Content-Type": "application/pdf", "x-upsert": "false"})
        call("POST", "/rest/v1/booking_materials", {"booking_id": b, "file_path": path, "file_name": name, "size_bytes": pdf.stat().st_size,
                                                     "uploaded_by": ACTOR, "kind": "brief"}, {"Prefer": "return=minimal"})
        # The day's earlier transcript PDF (made by this job) is replaced by this one.
        replaced = [r for r in rows if r["booking_id"] == b]
        for r in replaced:
            call("DELETE", f"/rest/v1/booking_materials?id=eq.{r['id']}", headers={"Prefer": "return=minimal"})
            call("DELETE", obj(r["file_path"]))
        call("POST", "/rest/v1/audit_log", {"actor_id": ACTOR, "action": "transcript_uploaded", "booking_id": b, "details": {
            "program": f"{meta['program']} — Day {meta['day_number']}", "parts": len(meta["parts"]), "audio_ids": [p["audio_id"] for p in meta["parts"]],
            "replaced_earlier": len(replaced), "automatic": True}}, {"Prefer": "return=minimal"})
        done = HERE / "done"
        done.mkdir(exist_ok=True)
        safe = "".join(c if c.isalnum() or c in " -" else " " for c in meta["program"]).strip()
        pdf.rename(done / f"{meta['date_iso']} - {safe} - Day {meta['day_number']}.pdf")
        shutil.rmtree(d)
        print(f"  uploaded: {name} ({len(meta['parts'])} part(s){', replaced the earlier one' if replaced else ''})")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "prepare":
        prepare(sys.argv[2] if len(sys.argv) > 2 else None)
    elif cmd == "text":
        text(sys.argv[2])
    elif cmd == "finish":
        finish(dry="--dry-run" in sys.argv)
    else:
        print(__doc__)
        sys.exit(1)
