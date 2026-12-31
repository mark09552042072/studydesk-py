# StudyDesk

**A research workspace for students: search real papers and free-to-use images side by side, read with key sentences marked, cite in one click, and keep your work in projects you can open on any device. No AI-written content.**

Built for Cosmo Hacks 2026 (student life theme). Python (Flask) + SQL (PostgreSQL on Supabase), plain JavaScript front end.

> Division, team and demo video: see the Devpost page.

## The problem

*(Replace this with your own words and your own evidence, for example what you saw classmates struggle with. Keep it to one specific problem for one group of people, such as: students writing a research paper lose time hopping between a search engine, a PDF, an image site and a citation tool, and often cite images without the right credit.)*

## What it does

- **One search, four open sources.** Papers from OpenAlex, arXiv and Crossref (the same search code as Sturch), images from Pixabay, Openverse and the NASA Image and Video Library. The server merges duplicates and keeps working if one source is down (it says which one).
- **Three-pane workspace** (tabs on a phone): results and reader on the left, images / citation graph / pinned items top-right, notes and tools bottom-right.
- **Key-sentence highlighter** (fixed wording rules, no AI), **APA 7 / MLA 9 / Chicago / BibTeX** citations, and a **credit line** for every image with license filters and landscape/portrait filters.
- **Source check** for every paper: plain facts from the record (named authors, year, DOI, venue, free full text, citations, preprint warning). Signals, not a quality score.
- **Bibliography builder:** every pinned paper in one A to Z list in the style you pick, with Copy all.
- **Diagram search:** one-tap Diagram / Map / Chart / Anatomy chips that re-search images only.
- **Citation graph** from OpenAlex's referenced and related works. Click a circle to read that paper and see related images with credit lines, while the graph stays.
- **Study tools:** notes that add "(Author, Year)" on paste; flashcards with review boxes (cards you know come back later, missed ones come back today); a timer that stays in step across open tabs; unit converter; formula solver (speed, density, force, pressure, work, power, Ohm's law, kinetic energy, percent change, mean); grade calculator; study-hours splitter. Each tool can be hidden from the dock.
- **Accounts (optional).** Username and password only, no email. Projects, pins, notes and flashcards are saved in the database and open on any device. Without an account everything stays in the browser.
- **Share by link.** A read-only page of a project's pinned papers, images and flashcards. Notes only if the owner ticks the box. The owner's name is never shown.
- **Study pack (.zip).** `index.html` (summaries, images, flashcards, works cited) that opens offline, plus `works_cited.txt`, `references.bib`, `image_credits.txt`, `notes.txt` and the downloaded images.
- **Search history** (per account, can be deleted) and **news announcements** (posted by the admin).

## Where Python and SQL are used

| Part | What it does |
|---|---|
| `upstream.py` | Calls the four sources in parallel, cleans their data (strips HTML, merges duplicates), caches answers for an hour. |
| `db.py`, `schema.sql` | One SQL dialect that runs on PostgreSQL and SQLite. Tables: users, projects, pinned_papers, pinned_images, flashcards, search_history, search_cache, news, rate_events. |
| `auth.py` | Accounts, password hashing, CSRF token, login limits. |
| `api.py` | Search, graph, projects (partial saves), share, history, news. |
| `pack.py` | Builds the zip; downloads images only from two allowed hosts. |
| `cite.py`, `highlight.py` | Citation formatting and sentence picking (same rules as the browser code). |

## Relationship to earlier work (disclosure)

The author also made **Sturch**, an academic paper search site, which was submitted to a different hackathon. StudyDesk is a separate project that was started on 26 December 2026, inside the Cosmo Hacks building window. It is a new code base: no Sturch files were copied. The overlap is the idea of searching OpenAlex, arXiv and Crossref for papers. What is new here: image search with licenses and credit lines, the citation graph, the project workspace and tools, share links, the study pack, accounts and cloud-saved projects. The commit history shows this.

## Declaration of AI use

**In the product:** nothing is written or summarized by AI. Papers, abstracts, images and credits come from the sources above. The highlighter, citations and tools are fixed rules in the code.

**In building it:** AI assistants (including Claude by Anthropic) helped write and test the code and this README. The author chose what to build, runs and reviews the code and is responsible for it. *(Edit this paragraph so it says exactly what you used AI for and what you wrote or changed yourself.)*

## Run it on your computer

```bash
pip install -r requirements.txt
cp .env.example .env        # then edit; never commit .env
export STUDYDESK_DEBUG=1 FLASK_SECRET_KEY=anything-long-for-local-testing
python3 -m flask --app app run
```

With no `DATABASE_URL` it uses a local SQLite file (`studydesk.db`).

## Deploy (Render + Supabase)

1. **Supabase:** create a project. Click **Connect** and copy a **pooler** connection string (Session or Transaction pooler). Render may not reach Supabase's direct address because that one can be IPv6 only, so use the pooler string. Put your database password in it (if it has symbols, URL-encode them).
2. **Render:** New → Web Service → connect the GitHub repo.
   - Build command: `pip install -r requirements.txt`
   - Start command: `gunicorn app:app --workers 2 --threads 4 --timeout 60`
   - Environment variables: `DATABASE_URL` (the string above), `FLASK_SECRET_KEY` (a long random value), `ADMIN_USERNAME` (the username you will register to post news), optional `CONTACT_EMAIL` (identifies your traffic politely to OpenAlex, arXiv and Crossref; keep it out of the repo).
3. The tables are created automatically on first start. You can also run `python manage.py init-db`.
4. Open the site, create the admin account with the same username as `ADMIN_USERNAME`, and post a news item.

## Security notes

- Passwords are hashed (Werkzeug). Only a username is stored, no email.
- CSRF token on every change; login and sign-up are rate limited in the database; searches and zips are rate limited too.
- Strict Content-Security-Policy: no inline scripts or styles, images only from the two image hosts.
- All outside text is shown as text, never as HTML.
- Every project route checks the owner. Share links are random and can be turned off.
- The zip builder only fetches `https` images from `upload.wikimedia.org` and `images-assets.nasa.gov` and refuses redirects.
- Row level security is switched on for every table so Supabase's public API cannot read them.
- Delete account removes all of a user's data.

## Addresses and login switch
- `/` opens the home page (`/home`). The workspace is at `/workspace`.
- **Accounts are switched off by default.** The login code is still there. To turn login and sign-up back on, set `LOGIN_ENABLED=1` (in Render: Environment) and redeploy. While it is off, the server refuses register/login and all pages work as a guest (data stays in the browser).

## Home page (new)
The home page (design: warm paper, deep green; phone-width column; bottom bar with Home, Search, My Library, Settings): pick a tool, search with an Articles/Images tab, see recent searches and pins, and choose one of three color themes (Warm paper, Dark navy, Fresh light) in light or dark. `/search` is a placeholder that opens the workspace until the new search page is built.

## Tests

```bash
python3 -m pytest tests -q                 # 36 server tests, fake outside services
SQL_LOG=/tmp/sql.log python3 -m pytest tests -q && python3 tests/pg_check.py /tmp/sql.log "psql -h HOST -U USER"   # asks real PostgreSQL to parse every statement
node tests/e2e.js                          # 72 browser checks (needs Playwright); starts the app with fake outside services
node tests/e2e_home.js                     # 70 checks for the home page (themes, pins, phone layout)
node tests/e2e_nologin.js                  # 10 checks with login switched off (the default)
```

## Honest limits

- If you created the tables with an earlier copy of `schema.sql`, drop them and start again: the flashcards table gained two columns (`box`, `due`).
- The source check shows what the record says. A missing item may only mean the source did not list it.
- Related images in the graph are found by searching the paper's title words, so they can be loosely related.
- Needs internet. Results depend on OpenAlex, Crossref, Wikimedia and NASA. Some papers have no abstract.
- Scholarly records are not checked for peer review, so the app never says "peer-reviewed".
- Image licenses come from Wikimedia metadata and can be wrong. Always open the source page before you publish an image.
- Citations are built automatically from paper data. Check them against your style guide.
- No password reset (no email is stored). Free hosting sleeps when idle, so the first visit can be slow.
- Each request opens its own database connection. That is fine for a school project, not for thousands of users.
- Not yet verified here: the PostgreSQL driver path with Supabase, the Render deploy, and the live outside services. The tests use fake responses.

## Data sources

[OpenAlex](https://openalex.org), [Crossref](https://www.crossref.org), [Pixabay](https://pixabay.com), [Openverse](https://openverse.org), [arXiv](https://arxiv.org), [NASA Image and Video Library](https://images.nasa.gov). None of them is affiliated with this project.

## Author

*Your name, school, year.*

## Search page (new)
`/search?q=…&tab=articles|images`. Articles: date, sort, type and free-to-read chips; Advanced adds field of study, year range and search-inside-papers. Images: license, orientation, source and kind chips. All filters are listed at the top of `static/search.js` (`PAPER_FILTERS`, `IMAGE_FILTERS`). Previews show the abstract, a citation (APA/MLA/Chicago/BibTeX) and Pin. Checked with mocked services only (`tests/e2e_search.js`, 42 checks); the OpenAlex field and full-text filters have not been tried against the live service.

### Search engines (copied from Sturch and PicFinder)
- **Articles** use the same search code as Sturch (`sturch/`: `core.py` sources, `engine.py` filters and ranking, `searchhelp.py` synonyms and operators, `searchplus.py` match labels, `service.py` the search flow). OpenAlex + arXiv + Crossref, "exact phrase", `a OR b`, `-word`, `intitle:`, `author:`, Strong/Partial/Weak match labels. Smart search is left out. Like Sturch, abstracts are shown only when the source allows it (arXiv and openly licensed papers), so some papers show no abstract.
- **Pictures** use the same code as PicFinder (`pics.py`): Pixabay (needs `PIXABAY_API_KEY`), Openverse, plus NASA. Pixabay and Openverse pictures are downloaded once and served from this site (`/img/<id>/<size>`), kept 24 hours, never hot-linked. Wikimedia Commons is no longer used.
- Tests use fake services only (`tests/fixtures.py`). Nothing has been checked against the live services from the build machine.

## My Library (new)
`/library`: pinned papers (open, cite in 4 styles, remove), pinned images (credit line, remove) and projects kept in this browser (new, use, rename, delete). Checked by `tests/e2e_library.js` (27 checks). The bottom bar's My Library now opens this page; the full Workspace stays at `/workspace`.

### Fixes after first live check
- Crossref answered error 400 because the request asked for a field (`edition-number`) it does not have; removed. The test double now rejects unknown fields too.
- Pictures from this server retry twice quietly, then show "Could not load. Tap to retry"; at most 4 download at once.
- OpenAlex needs `OPENALEX_API_KEY` in Render's Environment tab (same variable Sturch uses) or it answers "busy".
