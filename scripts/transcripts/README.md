# Session transcripts (daily cloud task)

Every audio uploaded to a training day is transcribed with ElevenLabs Scribe v2 (Arabic, speakers separated),
summarised by Claude, and turned into ONE Meska-branded PDF per training day, uploaded back to that day as a
delivery document named "Transcript – <program> – Day N.pdf". A day with several recordings gets one PDF with a
section per recording in upload order (الجزء 1, الجزء 2, …). When a recording is added to a day that already has
a transcript, the day's PDF is rebuilt with every part and the earlier PDF is removed.

It runs every morning as a Claude Code cloud scheduled task. The task's environment needs:

- environment variable `SUPABASE_URL`
- network secrets (the proxy adds them, the session never sees the keys): for the Supabase host, headers
  `Authorization: Bearer <secret key>` and `apikey: <secret key>`; for `api.elevenlabs.io`, header `xi-api-key`.
  (Alternatively the env vars `SUPABASE_SECRET_KEY` and `ELEVENLABS_API_KEY`.)
- network access to the Supabase host, api.elevenlabs.io, github.com and the Playwright download hosts
- setup: `pip install playwright && python -m playwright install --with-deps chromium && sudo apt-get install -y fonts-noto-core`

Commands (run in this folder):

- `python3 job.py prepare [booking id]` find training days with audio not yet in a transcript, transcribe what is
  missing, write `work/<booking id>/meta.json` (only that day if an id is given)
- `python3 job.py text <booking id>` print the day's transcript, all parts, for writing the summary
- `python3 job.py finish [--dry-run]` build the PDF for every day whose meta.json has a summary, upload it, replace
  the day's earlier transcript and log `transcript_uploaded` in the history; `--dry-run` only builds the PDF

Each recording's transcript is kept in the `materials` bucket under `_transcripts-cache/<audio id>.json`, so a
recording is sent to ElevenLabs only once. Which recordings a PDF covers is in the history entry
(`details.audio_ids`). Nothing is emailed.
