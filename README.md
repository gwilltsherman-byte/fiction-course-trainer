# Fiction Course Trainer

A study app for two companion courses: *Literary Fiction: Weeks 1 to 20 and the Map* and the *Vocabulary Kit: Weeks 1 to 20*. It turns both into recall cards on a spaced schedule, a reader for every week with covered answer columns, writing drills in a studio with feedback, and practice modes for telling similar choices apart.

The live version is a private Claude artifact: https://claude.ai/artifact/MPAzbhrvjmRS6GkPgoRh1V

## What is in it

| | |
|---|---|
| Weeks | 41 (20 fiction, 20 kit, the Map) |
| Recall cards | 2,747, built from 310 tables and the course text |
| Writing tasks | 192, each with lenses in the Studio |
| Models to take apart | 98 |

## Layout

```
index.html              page shell and all CSS
app.js                  the app: storage, FSRS-6 scheduler, cards, views
data/lit.json           fiction course: blocks, cards, drills, models
data/kit.json           vocabulary kit: blocks, cards, drills, families
tools/extract_blocks.py PDF -> typed text blocks (needs pdfplumber)
tools/segment_weeks.py  blocks of both PDFs -> weeks
tools/build_data.py     weeks -> data/*.json (standard library only)
tools/source/weeks.json the segmented text of both PDFs
tests/                  Playwright checks (smoke, platform mock, card types)
```

## Run it locally

```bash
python3 -m http.server 8765
```

Then open http://127.0.0.1:8765/. Outside Claude, progress saves in the browser and the Claude-only parts (feedback, fresh examples, read-aloud, saving to your account) stay hidden.

## Rebuild the data

From the segmented text:

```bash
python3 tools/build_data.py tools/source/weeks.json data
```

From the PDFs:

```bash
pip install pdfplumber
python3 tools/extract_blocks.py "Literary Fiction - Weeks 1-20 and Map.pdf" lit_blocks.json
python3 tools/extract_blocks.py "Vocabulary Kit - Weeks 1-20.pdf" kit_blocks.json
python3 tools/segment_weeks.py lit_blocks.json kit_blocks.json tools/source/weeks.json
python3 tools/build_data.py tools/source/weeks.json data
```

Card ids are hashes of each card's content, so a rebuild keeps the review history of every card whose text did not change.

## Test

With the local server running, and Node with Playwright installed:

```bash
node tests/smoke.js
node tests/platform.js
node tests/card-types.js
```

Screenshots go to your temp folder; set `OUT` to choose another, or `URL` to test another server.

## Storage

In Claude, each person's progress and writing are saved under their own private path, `data/users/<id>/`, which nobody else can read, the page's owner included. Documents: `profile` (settings, opened weeks, pretests), `log` (answers per day), `c-<week>` (card states), `w-<task>` (drafts), `w-index`, `models`, `map`.

## The method

- Retrieval practice: answers are typed from memory, not recognized (Roediger and Karpicke, 2006; Slamecka and Graf, 1978).
- Spacing: FSRS-6 with its default parameters schedules each card for 90% recall (Cepeda and others, 2006; https://github.com/open-spaced-repetition/fsrs-rs).
- Successive relearning: missed cards return in the same session until they hold (Rawson and Dunlosky, 2011).
- Interleaving: weeks, tables and card kinds are mixed (Kornell and Bjork, 2008; Brunmair and Richter, 2019).
- Pretesting: each week opens with six questions before the reading (Richland, Kornell and Kao, 2009).
- Deliberate practice and transfer: writing drills with lenses and feedback, and Franklin's rebuild exercise (Ericsson, Krampe and Tesch-Römer, 1993; Morris, Bransford and Franks, 1977).

The app's Method page gives the full references.
