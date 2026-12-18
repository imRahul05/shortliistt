# Shortlist — Local Job Match & Resume Tailor (Chrome extension)

Free, private job-application helper. No sign-in, no API keys, no servers. Everything runs in your browser.

## Install (2 minutes)
1. Download **[shortlist-extension.zip](https://github.com/imRahul05/shortliistt/releases/latest/download/shortlist-extension.zip)** (latest release) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the unzipped `shortlist` folder.
4. Pin Shortlist and click the icon (or press **Alt+J**). The side panel opens.
5. **Profile** tab: drop your resume (PDF / DOCX / TXT). Check the auto-filled profile fields.

## What it does
| Feature | How | AI needed? |
|---|---|---|
| Read the job | From the page's HTML (the DOM): schema.org `JobPosting` data first, then site-specific selectors (LinkedIn, Indeed, Greenhouse, Lever, Workday, Naukri, Glassdoor, Ashby, Dice, …), then a text-density heuristic. Text you select on the page overrides all of these. | No |
| Match score | About 250 skills with aliases. Detects **must-have / important / nice-to-have** from the job's sections. Adds years of experience (from your resume's date ranges), degree, title and ATS keyword coverage. Each missing must-have caps the score. | No |
| Suggestions | Missing and related skills, experience gaps, keywords, unquantified bullets, weak verbs, missing sections and contact info. | No |
| Floating score card | Appears on any detected job page — LinkedIn, Indeed, Naukri, Greenhouse/Lever/Workday/Ashby/Workable/iCIMS/Taleo/SuccessFactors and more, any page with a job-description block, and jobs embedded in iframes with the match %, must-haves, missing skills and an **AI insights** button that answers right in the card. Minimise to a pill, hide per page, or choose the corner in Settings. **Full report** opens the side panel. | No |
| Toolbar badge | Shows the match % on job pages automatically. | No |
| Resume Studio | Keeps your original formatting: bold/italic, **hyperlinks**, right-aligned dates and links, and a **LaTeX** style (bundled Computer Modern) for LaTeX resumes. **Fit to 1 page** or allow 2 pages (it asks when needed), Letter/A4, page-break guides. Live score. Export PDF, DOCX (with links) or TXT. | No |
| One-click tailoring | **Tailor automatically** adds skills you already have (from your profile or implied by your experience), orders skills and bullets for the job and writes a job-specific summary. A step list shows the points each fix is worth: tick missing skills you really have, add roles/projects from your LinkedIn and GitHub imports, add a role when the job asks for more years, work missing keywords into real bullets, and condense or trim to fit one page. Every change is reviewable and undoable (Ctrl+Z). | Keyword rewrites, summary and condensing use AI; everything else is rule-based |
| Job in brief | Click **Summarize this job** for the key points of a long job post in the Match tab, written by Chrome’s **Summarizer API** (falls back to the Prompt API). | Yes |
| Proofread | **Proofread** in the Studio checks spelling, grammar and punctuation in your resume bullets, summary and cover letter using Chrome’s **Proofreader API** (falls back to the Prompt API). Fixes are shown word by word; you pick which to apply. | Yes |
| Storage | Profile → **Storage** shows how much space Shortlist uses in your browser, per category, with one-click clearing (tailored resumes, letters, history, tracker, photo, saved logins). Settings → **Device requirements for AI** lists what Chrome needs for Gemini Nano and checks what it can on your device. | No |
| Light / dark | Follows your browser by default, or pick Light or Dark in Profile → Settings (also a toggle in the Studio). | No |
| Cover letter | Drafted automatically for every job from your profile, best-matching experience and a relevant project; **Generate with AI** for a fully written version. Same header as your resume; export PDF/DOCX. | Optional |
| Autofill | Detects **create-account**, **sign-in** and **application** forms (Workday, Greenhouse, Lever, iCIMS…). Fills name, email, phone, links, location, experience and attaches your resume. On sign-up it creates a **strong password** (saved per site, shown in Apply → Saved login) and reuses it on sign-in. The page's own buttons (*Create Account*, *Sign In*, *Next*) are mirrored in the card and side panel. Terms/consent boxes are never ticked for you. Preferred, middle and other-name fields stay empty unless you type them. When you correct a field it filled, it remembers your answer for that field next time (**Profile → Data & Privacy → Learned from your edits** shows and clears them). | No |
| Resume auto-detection | Experience timeline from date ranges (`Sep 2025 – Present`, `2025-09`, `Sep '25`, `Since …`), skills, title, company, location — editable in Profile. | No |
| Profile import | **GitHub** (opt-in, public API, no key): languages, topics and top projects become evidence-backed skills and a projects list. **LinkedIn data export** (ZIP/CSV, read locally): work history with exact dates, education, skills, certifications. You review everything before it's added; it improves matching (skills, years) and autofill (education, current role). | No |
| Application tracker | “Mark as applied” on the card or panel, or automatic when a site shows “Thank you for applying”. Statuses (Applied → Interviewing → Offer / Rejected / No response), a **Tracker** tab, CSV export, and a reminder (Chrome notification + panel) when there’s no reply after 7 days. | No |
| Photo | Optional profile photo, attached to “photo / headshot” upload fields by autofill. | No |
| AI layer | Chrome's **built-in Gemini Nano**: fills gaps in resume parsing (extra skills, years when no dates), gives a second-opinion read of job requirements, review, summary, bullet rewrites, cover letter, application answers. Never changes the deterministic score. | Optional |

### About the AI
* Uses `LanguageModel` (Chrome's Prompt API, available to extensions since Chrome 138). It is free and local, with no key.
* Needs desktop Chrome on Windows / macOS / Linux / ChromeOS, about 22 GB free disk, and a GPU with more than 4 GB VRAM or 16 GB RAM. Click **“Enable AI”** in the panel header once to download the model.
* If it isn't available, Shortlist falls back to rule-based tools and templates. Matching never uses AI, so scores are deterministic and explainable.
* Prompts tell the model never to invent employers, dates, metrics or skills. AI bullet rewrites are shown as a diff you accept or reject line by line.

## AI: FAQ (devices, download, space)

**Do I need AI?** No. Job detection, the match score, Resume Studio, one-click tailoring, autofill and the tracker are rule-based and work on any computer. AI adds insights, job summaries, cover letters, rewrites, keyword weaving, condensing, form answers and proofreading.

**Where does it run?** On your computer, through Chrome's built-in **Gemini Nano** (Prompt, Summarizer and Proofreader APIs). Shortlist sends nothing to any AI service.

**Does installing Shortlist download a big model?** No. The extension is about 1.5 MB (about 3 MB installed). On open, Shortlist asks Chrome whether its AI is available:

| Chrome says | What you see |
|---|---|
| `available` (model already on this computer) | AI features turn on automatically |
| `downloadable` | An **Enable AI** button. Chrome downloads the model only after you click it and confirm (a dialog states the size) |
| `unavailable` / not supported | AI buttons stay hidden; everything else works |

Shortlist checks again every time you open it, so if Chrome later gets the model, AI appears on its own.

**How much space?**

| Item | Size | Stored by |
|---|---|---|
| Shortlist extension | ~1.5 MB zip, ~3 MB installed (mostly the PDF reader and fonts) | Shortlist |
| Your data | Usually 50 KB to a few MB (the resume file is the largest item) | Shortlist (Profile → **Storage** shows it and lets you clear each part) |
| Gemini Nano | **~4 GB**, downloaded once and shared by every site and extension that uses Chrome's built-in AI; weaker machines may get a smaller version | Chrome (`chrome://on-device-internals` shows the exact size) |

Chrome asks for **22 GB free** before downloading (headroom, not usage) and removes the model if free space drops below 10 GB.

**Which computers support it?** Desktop Chrome 138+ on Windows 10/11, macOS 13+, Linux or ChromeOS on a Chromebook Plus (not Android or iOS); a GPU with more than 4 GB of video memory, *or* 16 GB of RAM and 4+ CPU cores; an unmetered connection for the download. Profile → Settings → **Device requirements for AI** shows what your browser reports.

## Privacy
Full policy: **[shortliistt.vercel.app/privacy](https://shortliistt.vercel.app/privacy)**.

In short: your resume, profile, history, drafts and any site logins Shortlist creates are stored in `chrome.storage.local` on your device (not synced, not encrypted at rest — treat it like a browser profile). There is no Shortlist server, the extension makes no network requests of its own (except an optional, user-initiated GitHub import of your public profile; **Share mistakes with the developer** only opens a GitHub issue page that you review and post yourself, with field labels and job-board domains but none of your answers), and AI runs on-device via Chrome's built-in Gemini Nano (which Chrome downloads separately). Data only leaves your browser when you submit an application to a job site. **Profile → Delete all my data** (or uninstalling) removes everything.

## Architecture

Everything runs inside the browser. There is no backend: the only network traffic is the job page itself and, optionally, Chrome's one-time download of its built-in model.

Diagrams live in [`docs/diagrams`](docs/diagrams/README.md):

- [Architecture](docs/diagrams/architecture.md)
- [What happens when you open a job](docs/diagrams/job-flow.md)
- [How the match score is calculated](docs/diagrams/scoring.md)
- [Release pipeline](docs/diagrams/release-pipeline.md)

## Project layout
```
manifest.json            MV3 manifest (side panel, scripting, storage, alarms, notifications) with a fixed `key` so the extension ID never changes
background.js            scores detected jobs, toolbar badge, opens side panel, autofill, tracker reminders
content/extract.js       DOM → job {title, company, description}
content/widget.js        floating score card on job pages (runs in all frames)
lib/skills.js            skill taxonomy, aliases, families, implications
lib/matcher.js           deterministic scoring, date parsing, suggestions
lib/resume-parser.js     PDF (pdf.js) / DOCX → rich text with bold, italic and links
lib/resume-model.js      rich text ↔ editable model, HTML render, tailoring helpers
lib/docx.js              dependency-free DOCX writer (hyperlinks included)
lib/letter.js            cover letter drafting from resume + job
lib/ai.js                optional Chrome built-in AI (Gemini Nano)
lib/ai-guide.js          shared AI writing guide + candidate facts; strips [placeholders]
lib/tracker.js           application tracker and follow-up rules
lib/autofill.js          form autofill (injected into all frames)
lib/fonts/               Geist, Geist Mono, CMU Serif (OFL)
lib/pdfjs/               Mozilla pdf.js 4.10 (Apache-2.0), bundled locally
sidepanel/               Match · Apply · Profile UI
studio/                  Resume Studio + cover letter
website/                 landing page (Next.js), deployed on Vercel
docs/diagrams/           architecture, job flow, scoring and release diagrams (Mermaid)
test/                    `node test/run.mjs` — matcher smoke test
.github/workflows/       release.yml — versioned zip + GitHub Release
```

## Updating (keeps your data)
The manifest has a fixed `key`, so Shortlist always has the same extension ID (`ebnbceibcenofkeppnencmjbkknmkchm`) and keeps its data across versions.

1. Download the latest zip and **unzip it over your existing Shortlist folder** (replace the files).
2. Open `chrome://extensions` and click **reload** ↻ on Shortlist.

Loading a *second* folder with **Load unpacked** creates a separate copy, so avoid that. Publishing on the Chrome Web Store later would make updates automatic.

**One-time move from v1.0.9 or earlier** (before the fixed ID and the Export button):
1. In the *old* copy, open the Shortlist side panel, right-click it → **Inspect** → **Console**, and run:
   ```js
   chrome.storage.local.get(null, d => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'shortlist', exportedAt: new Date().toISOString(), data: d })])); a.download = 'shortlist-backup.json'; a.click(); });
   ```
2. Remove the old copy, load the new version, then **Profile → Privacy → Import data** and pick `shortlist-backup.json`.

## Releases
Every push to `main` that changes extension files (anything outside `website/`, `docs/`, `test/`, `.github/` and `*.md`) runs `.github/workflows/release.yml`: it tests the matcher, sets the version to `<major>.<minor>.<build number>` (from `manifest.json`), zips the extension and publishes a GitHub Release. The link above always points to the newest one. Bump `major.minor` in `manifest.json` for bigger releases.

## Website
The landing page lives in `website/` (Next.js + Tailwind + Geist). Deploy on Vercel: **New Project → import this repo → set Root Directory to `website`** → Deploy. Local dev: `cd website && npm install && npm run dev`.

## Tips
* Wrong or empty job text? Select the description on the page and click **Analyze**, or use **Edit job text**.
* Click a red (missing) skill in the Match tab if you really have it. It's added to your profile skills and the score updates.
* Set **Years of experience** in Profile if the value computed from your resume dates is off.

## Contributing, Changelog & Security
- **Contributing:** Pull requests are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a PR to keep the codebase clean, local-first, and dependency-free.
- **Changelog:** See [CHANGELOG.md](CHANGELOG.md) for a detailed history of every merged PR and release (updated automatically on merge).
- **Security:** Report vulnerabilities privately via [SECURITY.md](SECURITY.md) — please do not open public issues for security bugs.
- **Code of Conduct:** All contributors follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## License
Copyright © 2026 Rahul Kumar. Shortlist is **source-available** under the [PolyForm Strict License 1.0.0](LICENSE.md):

- ✅ Read the code, install the released extension and use it for non-commercial purposes, including your own job search (see [additional permission](COMMERCIAL.md)).
- ✅ Fork and make local edits solely to submit a Pull Request back to this repository (see [COMMERCIAL.md](COMMERCIAL.md) and [CONTRIBUTING.md](CONTRIBUTING.md)).
- ❌ No copying, modifying, building on, redistributing or re-publishing it, including public forks/clones and store uploads, without written permission.

Commercial licensing or other permissions: see [COMMERCIAL.md](COMMERCIAL.md). Bundled third-party components keep their own licenses: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

