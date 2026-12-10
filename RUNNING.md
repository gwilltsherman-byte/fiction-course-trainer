# Using Fiction Course Trainer

[Open Fiction Course Trainer](https://claude.ai/artifact/MPAzbhrvjmRS6GkPgoRh1V)
in a browser on your Mac or iPhone while signed in to Claude. The link opens the
full app; you do not need to install the source or run commands to use it.

It holds both books: 20 weeks of the fiction course, 20 weeks of the vocabulary
kit and the Map, turned into 2,747 recall cards and 192 writing tasks.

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

Through the Claude link, your progress and writing are saved privately to your
Claude account. Open the same link on another device signed in to that account
to carry on there. Reload the page when you switch devices: if it is open on two
at once, the one that saves last wins. If you share the link, each person keeps
their own progress, which nobody else can read.

In **Setup**, **Download a backup** saves your progress and writing in one file,
and **Download my writing** saves your drafts as a Markdown file. To restore,
choose a backup file below those buttons, then **Replace my progress with it**.
**Erase all progress and writing** starts over.

## Claude's feedback and reading aloud

Three parts work only through the Claude link: **Ask Claude for feedback** and
**Read it aloud** in the Studio, and **New examples from Claude** in Practice.
They use your own Claude usage, and nothing is sent until you press one of their
buttons. To hide the Claude buttons, turn off **Offer Claude's feedback and
fresh examples** in **Setup**.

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
There is no dependency installation or build step.

A local copy saves progress in that browser only, apart from the Claude link.
The three Claude parts are hidden there, and **Download a backup** copies the
backup to the clipboard instead of saving a file. Paste it into a file ending in
`.json` to keep it.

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

`app.js` holds the app, `index.html` its page and styles, and `data/` the
course. With the local copy running on port 8765, run the browser checks. They
need Node and Playwright.

```sh
node tests/smoke.js
node tests/platform.js
node tests/card-types.js
```

`tests/platform.js` stands in for Claude, so it also checks saving to an
account, feedback, reading aloud and downloads. Screenshots go to your temporary
folder; set `OUT` to choose another, or `URL` to test another address.

In Claude, each person's data is stored under `data/users/<id>/`: `profile`
(settings, opened weeks and pretests), `log` (answers by day), `c-<week>` (card
states), `w-<task>` and `w-index` (drafts), `models` and `map`.

The Claude link serves its own copy of these files, so pushing to `main` does
not change it. To publish a change, ask Claude to republish the artifact from
this repository.
