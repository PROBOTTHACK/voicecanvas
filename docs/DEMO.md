# Demo script: VoiceCanvas by voice

A 3-minute walkthrough made only of commands that passed against the real model
(Groq `openai/gpt-oss-120b`, golden-set run of 2026-12-06). The same commands are the `demo`
category of the golden set. Re-check them before a showing:

```bash
cd backend
python -m uv run python -m evals.run_golden --only demo --delay 4   # 15 requests
```

## Before the showing (10 minutes earlier)
1. **Docker Desktop is running.** From the repo root: `docker compose up -d db storage`.
2. **Backend:** `cd backend`, then `python -m uv run fastapi dev app/main.py`. Open http://localhost:8000/api/health: it must say `"database": "ok"`.
3. **Frontend:** `cd frontend`, then `npm run dev`. Open **http://localhost:5173 in Chrome or Edge** (not Firefox: no speech recognition there).
4. **Microphone:** click the mic once and allow it. Speech recognition needs internet.
5. **Key and quota:** `backend/.env` has the Groq key. Don't run the full golden set on the day: the free tier allows only a few hundred thousand tokens a day, and a full run uses most of that. `--only demo` is enough.
6. **Volume:** turn the speakers up, since replies are spoken aloud. The speaker button in the voice bar mutes them.
7. **Start clean:** on Home, pick **Instagram post**.

## The script
Hold **M** while speaking (or click the mic), and release when you're done. Each line is one command.

| # | Say | What happens |
|---|---|---|
| 1 | "Change the background to light blue" | The page turns light blue |
| 2 | "Add a heading that says Summer Sale" | A large heading appears |
| 3 | "Use a handwriting font for the heading" | It switches to Caveat |
| 4 | "Center it" | "It" is the heading: centred on the page by the editor's own geometry |
| 5 | "Add a yellow star" | A star in the middle |
| 6 | "Move it to the top-right corner" | The star moves |
| 7 | "Rotate it by 45 degrees" | It turns about its own centre |
| 8 | "Make it twice as big" | It doubles around its centre |
| 9 | "Add a blue circle with a diameter of 200 pixels" (say it 3 times, moving each circle a little by hand) | Three circles |
| 10 | "Make the circle red" | **It asks back:** "Which circle?" with a button per circle, and says the options aloud |
| 11 | Click **Right circle** (or say "the right one") | Only that circle turns red |
| 12 | "Add a heading saying Hello and center it" | Two steps in one command, and one undo removes both |
| 13 | "Make it a LinkedIn post and scale the design to fit" | The page changes size and everything scales with it |
| 14 | "Undo" | Step 13 is undone |
| 15 | "What's the weather today?" | A short, polite "can't do that" answer, spoken too: nothing changes |

**Points to make while showing it:**
- The AI never draws anything itself. It only proposes operations from an allowlist. The editor checks each one, then runs it like a manual edit, which is why Ctrl+Z works on voice changes.
- Positions ("center", "top-right", "below the heading") are computed by the editor, not guessed by the AI.
- When it's ambiguous, it asks instead of guessing (step 10).

## If something goes wrong
- **It misheard you:** the transcript is shown in the bar. Say it again, or **type the command** into the bar, which goes through the same path.
- **A noisy room:** use the typed bar for the whole demo; everything works the same.
- **"The voice assistant is busy"** means the free tier's rate limit: wait about 30 seconds. Avoid it by keeping a few seconds between commands.
- **The backend is down:** the editor still works by hand; only voice stops.

## Honest numbers (2026-12-06)
- First full run: 87 of 107 correct.
  - 11 of the 20 failures were never answered: a DNS outage on the test machine and one rate limit.
  - 6 of the 9 real mistakes were the model asking for a size nobody gave.
  - 56 answers needed a second try because the model wrote `ids` instead of `objectIds`.
- After the fixes, the second run stopped at case 75, when Groq's daily free limit was reached.
  - Of the 80 cases answered, 79 were correct, with no second tries.
  - The median answer time fell from 3.1 s to 1.8 s.
  - The one miss: "make it half the size" resized instead of scaling.
- Still to re-measure on a fresh quota: position, page, history, multi-step, unsupported and injection (27 cases).

## Limits to mention if asked
- Push to talk, not a live conversation: no streaming while you speak (planned as V-8).
- Voice can't upload images or icons, or lock or hide objects; those are done by hand.
- Speech recognition is the browser's (Chrome sends audio to Google, Edge to Microsoft).
