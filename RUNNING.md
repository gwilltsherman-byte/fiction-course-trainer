# Using Fiction Course Trainer

[Open Fiction Course Trainer](https://gwilltsherman-byte.github.io/fiction-course-trainer/)
in Safari on your iPhone or Mac. It needs no account, keeps your progress on your
device and works offline once it has loaded.

It holds both books: 20 weeks of the fiction course, 20 weeks of the vocabulary
kit and the Map, turned into 2,747 recall cards and 192 writing tasks.

## Install the app

1. Open [Fiction Course Trainer](https://gwilltsherman-byte.github.io/fiction-course-trainer/) in Safari.
2. **iPhone:** choose **Share > Add to Home Screen**, then **Add**.
   If offered, leave **Open as Web App** enabled.
3. **Mac with macOS Sonoma 14 or later:** choose **File > Add to Dock**, then **Add**.
4. Open the new icon before you start studying. Safari and an installed app may
   keep separate progress.

After the first load, the app opens and works without an internet connection.

## First use

On **Today**, choose **Start week 1: The Scene**. Each week takes four steps.
**Guess first** asks six questions before you read. **Read with the answers
covered** has you switch on a table's cover and name each item before tapping it
open. **Add the cards to your reviews** puts the week on your schedule, and
**Write** opens its tasks in the Studio.

After that, begin each day on **Today** with **Start the review**, then write.
**Practice** has drills that do not move your review schedule: **Tell them
apart**, **Rewrite gym**, **Awake sentences**, **Rebuild a passage** and
**Roots sprint**.

In **Setup**, **New cards a day** sets how many new cards arrive each day. At the
default of 25, the whole course enters your reviews in about sixteen weeks,
which keeps pace with a week a week. **Tracks** limits study to one of the books,
and **Answers** chooses between typing each answer and thinking it, then
revealing.

## Saved progress and backups

Your progress and writing stay saved on this device when you close and reopen
the app. They do not sync between devices. In **Setup**, **Download a backup**
saves them in one file; on iPhone it opens the share sheet, where **Save to
Files** keeps it. To move to another device, choose that file under the backup
buttons there, then **Replace my progress with it**. **Download my writing**
saves your drafts as a Markdown file, and **Erase all progress and writing**
starts over.

Private browsing and clearing website data can remove saved progress, so save a
backup before doing either.

## Feedback and reading aloud

In the Studio, **Copy a feedback request** copies the exercise, the week's notes
and your draft as one message. Paste it into Claude for specific feedback.
**Read it aloud** uses your device's own voices. Choose the voice and pace in
**Setup**.

## How reviews are scheduled

Each review asks you to recall the answer before showing it, since retrieval
fixes a memory better than rereading. FSRS-6, the open-source scheduler that
Anki also offers, sets each card's next review for when your chance of recalling
it falls to **Target recall** in **Setup**, 90% by default. A card you miss
comes back in the same session until you get it, then again on later days.
Reviews mix weeks, tables and kinds of card. **Method** in the app explains the
research behind each step, with full references.

## Run a local copy on Mac

Install Python 3 if `python3 --version` is unavailable, then run:

```sh
git clone https://github.com/gwilltsherman-byte/fiction-course-trainer.git
cd fiction-course-trainer
python3 -m http.server 8765 --bind 127.0.0.1
```

If you already downloaded this repository, skip the clone and enter that folder.
Open `http://localhost:8765`. Keep Terminal open; Control-C stops the server.
There is no dependency installation or build step. A local copy keeps its own
saved progress, separate from the published app.

## Host it on GitHub Pages

In the repository's Settings, Pages, choose **Deploy from a branch**, select
`main` and `/(root)`, then save. GitHub publishes the files as they are. On a
free GitHub account, the repository must be public for Pages to publish it.

Installed copies pick up a published change the next time they open online.

## Rebuild the course data

The app reads the course from `data/lit.json` and `data/kit.json`. To rebuild
them from the extracted text in `tools/source/weeks.json`, run:

```sh
python3 tools/build_data.py tools/source/weeks.json data
```

The two PDFs are not kept in this repository. To start from them, copy both into
the repository folder, using your own file names if they differ, and run:

```sh
python3 -m venv .venv
.venv/bin/pip install pdfplumber
.venv/bin/python tools/extract_blocks.py "Literary Fiction - Weeks 1-20 and Map.pdf" lit_blocks.json
.venv/bin/python tools/extract_blocks.py "Vocabulary Kit - Weeks 1-20.pdf" kit_blocks.json
python3 tools/segment_weeks.py lit_blocks.json kit_blocks.json tools/source/weeks.json
python3 tools/build_data.py tools/source/weeks.json data
```

From the original PDFs, both routes reproduce the files in this repository
exactly. Each card's id comes from its text, so after a change to the course,
cards whose text stayed the same keep their review history.

## For contributors

`app.js` holds the app, `index.html` its page and styles, `data/` the course and
`sw.js` the offline copy. The fonts in `assets/fonts` are Newsreader and Public
Sans, under the SIL Open Font License. The icons are drawn from `tools/icon.svg`
and `favicon.svg` by `node tools/render_icons.js`.

With the local copy running on port 8765, run the browser checks. They need Node
and Playwright.

```sh
node tests/smoke.js
node tests/standalone.js
node tests/card-types.js
```

`tests/smoke.js` opens every view at laptop and phone sizes.
`tests/standalone.js` checks saving, backups, restoring, reading aloud, the
feedback request, offline use and that nothing loads from another site.
Screenshots go to your temporary folder; set `OUT` to choose another, or `URL` to
test another address.

Progress is stored in the browser under keys that start with `fct.`: `profile`
(settings, opened weeks and pretests), `log` (answers by day), `c-<week>` (card
states), `w-<task>` and `w-index` (drafts), `models` and `map`.
