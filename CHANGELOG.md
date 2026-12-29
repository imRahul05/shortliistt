# Changelog

All notable changes to **Shortlist** are documented in this file.

This changelog follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and is automatically updated whenever a Pull Request is merged into `main` (and stamped on every extension release).

## [Unreleased]


### Added
- **Background full-JD list scoring, scoped autofill, upgraded dropdowns/radios, and undo** ([#30](https://github.com/imRahul05/shortliistt/pull/30)) — by @imRahul05 (`Extension`, `Widget`, `AI`, `Autofill`)
  - Added `findFormScope()` and `isExcludedControl()` in both `scanForm` and `autofillPage`: isolates active modals/dialogs (`[aria-modal="true"]`, `[role="dialog"]`, `.jobs-easy-apply-modal`) from background inputs, and skips `<header>`, `<nav>`, `<footer>`, `input[type="search"]`, `[role="searchbox"]`, filter bars, and newsletter boxes.
  - Tightened `kind === 'application'` classification so search/filter bars never false-trigger autofill.
  - Tightened `shortlist-auto-flow` to require a real URL/step change within 15s.
  - Added self-contained `undoAutofill()` + 1-click **Undo** link in the widget after filling.
  - New `lib/bg-fetch.js` silently fetches full job descriptions in the MV3 service worker (no visible tabs opened) using:
  - **Tier 1 public JSON APIs**: Greenhouse, Lever, Ashby (board-level cache), Workday CXS.
  - **Tier 2 job-board & HTML adapters**: LinkedIn (`jobs-guest/jobs/api/jobPosting/{id}`), Naukri (`jobapi/v4/job/{id}` + JSON-LD), Indeed, and generic JSON-LD `JobPosting`.
  - Per-host concurrency limiting (`2` for LinkedIn/Indeed/Naukri, `4` for ATS JSON APIs), jittered pacing, automatic `429`/`999` backoff, and a 48-hour persistent `jdCache` (also populated when opening a job).

### Changed
- **Job reading on any site:** New `content/job-meta.js` cleans title, company and location from site selectors, structured data, headings and the page title (LinkedIn, Indeed, Greenhouse, Lever, Workday, Naukri, Glassdoor and unknown career pages). Removes "Job Application for…", "| Careers", "(m/w/d)", "· 2 weeks ago · applicants" and similar noise, and never takes a job board's name as the company.
- **Gemini Nano refinement, grounded:** When a field is weak, on-device AI (or a local model) suggests title, company and location, and a value is kept only if its words appear on the page. The side panel and the on-page card now share the same refined result. Works the same with AI turned off.
- **Autofill writes plain text:** Markdown from AI answers (bold, bullets, links, headings) is turned into plain text and fitted to each field (single line for inputs, maxlength, numbers for number fields). Cover letters and Q&A answers are plain text too.
- **Consent boxes are left to you:** Terms and consent checkboxes are no longer ticked by the side panel, the on-page card or Smart Fill (as the README says). Smart Fill stops before Next when one is on the page, and the computer-use agent pauses instead of clicking it.
- **Name fields:** Autofill no longer puts your first or full name into preferred-name, middle-name, nickname or maiden-name fields (including Workday's preferred-name section). They stay empty unless your profile has that value, and AI answers never fill them.
- **Learns from your edits:** When you change or clear a field Shortlist filled, or type into one it skipped, it remembers your answer for that field and uses it next time, with or without AI. Everything stays in this browser; passwords, ID and card numbers are never kept. See, forget or turn it off in **Profile → Data & Privacy → Learned from your edits**.
- **Share field mistakes (optional):** One button builds a GitHub issue with the field labels and job-board domains Shortlist got wrong, never your answers. You see the text first and post it yourself.
- **Resume writing rules:** Summaries and bullets follow plain, specific rules (summary 2–3 sentences, bullets lead with an action verb and keep numbers). Phrases like "known for", "proven track record", "results-driven" and "passionate" are banned and scrubbed. AI-rewritten bullets that add numbers or skills the original lacked are dropped in favour of the original. The template summary no longer says "Known for…" or "Excited to bring…".

---

## [v1.0.16] - 2026-12-08

### Added
- **Local AI Engines & Autonomous Computer-Use Agent** ([#25](https://github.com/imRahul05/shortliistt/pull/25)) — by @imRahul05 (`AI`, `Agent`, `Sidepanel`, `Extension`)
  - **Local OpenAI-Compatible AI Provider:** Connect to **Apple MLX** (`mlx_vlm.server` / `mlx_lm.server`), **LM Studio**, or **Ollama** on `http://127.0.0.1:8080/v1` with one-click **Detect**, model picker, and automatic fallback to Chrome’s built-in Gemini Nano (100% private, zero API keys, zero impact if no local AI is running).
  - **Hybrid Nano + Vision Mode:** Run Chrome Gemini Nano for fast local text/writing while routing visual browser automation to a local vision model like **Microsoft Fara1.5-9B** (`Fara1.5-9B-8bit`).
  - **Dedicated `Agent` Tab (Computer-Use):** Type any natural-language browser task (e.g. searching LinkedIn jobs, filling applications, finding recruiters), pick a step budget, and watch live step-by-step execution with **Run**, **Pause/Resume**, and **Stop** controls. Automatically pauses before final **Submit**, **Send invite**, logins, or CAPTCHAs.
  - **Visual Step & Smart Fill:** On-demand **✨ Smart Fill & Next** and **👁️ Visual Step** inside the Apply tab for complex multi-step forms, custom widgets, and SPAs.
  - **Optional AI Extraction Normalizer:** When a custom/unknown company career page has messy HTML, local AI can cleanly normalize `{ title, company, location }` while LinkedIn, Indeed, Naukri, and major ATS boards stay 100% instant and deterministic.
- **Apply Queue, Guided Autopilot & Scheduled Routine** ([#24](https://github.com/imRahul05/shortliistt/pull/24)) — by @imRahul05 (`Apply`, `Widget`, `Sidepanel`, `Extension`)
  - **Apply Queue & Guided Runner:** Batch-queue jobs directly from LinkedIn/Indeed/Naukri search cards (**`+ Queue`** in the badge popover or one-click **`+ Queue 75%+`**), then step through them in **Apply → Queue** with live progress, Skip/Remove controls, and automatic status syncing.
  - **Weekly / Daily Apply Routine:** Configure preferred days and reminder time under **Profile → Settings** (`chrome.alarms` + Chrome notifications + **Test notification** button).
  - **Service-Worker AI Proxy:** Routes Chrome built-in AI calls cleanly from the in-page slide-over drawer iframe through `background.js` so AI features never show as unavailable inside cross-origin frames.
- **Inline Job-List Badges, Multi-Resume Library & In-Page UX Overhaul** ([#23](https://github.com/imRahul05/shortliistt/pull/23)) — by @imRahul05 (`Widget`, `Sidepanel`, `Resume Studio`, `Extension`)
  - **Inline ATS Match `%` Badges:** Automatically scores job cards right inside LinkedIn, Indeed, and Naukri search results with color-coded pills, hover breakdown popovers, and matched-resume labels.
  - **Multi-Resume Library (up to 12 variants):** Upload multiple role-tailored resumes (e.g. *Backend*, *Full Stack*, *AI/ML*); Shortlist automatically picks your highest-scoring resume for every job and attaches it during autofill.
  - **In-Page Slide-Over Drawer & Resume Studio Modal:** Click the toolbar icon or on-page dock to open Shortlist and Resume Studio directly on the current page—no tab switching required—with an option to dock to Chrome’s native Side Panel.
  - **Magnetic Right-Edge Dock & Inline ✨ Draft:** Sleek draggable right-edge score dock, animated radial score rings, click-to-add missing skill chips, and an inline **✨ Draft** copilot inside application textareas.
- **Redesigned Profile Tab** ([#25](https://github.com/imRahul05/shortliistt/pull/25)) — by @imRahul05 (`Sidepanel`)
  - Replaced the long vertical Profile page with a compact **Candidate Hero Summary Card** (photo/initials avatar, name, role/location, and live Resumes/Years/Skills pills) and a **4-tab segmented switcher** (**Resumes · Details · Settings · Data**), grouped form sections, and collapsed-by-default GitHub/LinkedIn import.

### Fixed
- **LinkedIn Trusted Types CSP & Same-Page Drawer:** Replaced `innerHTML` initialization in `content/widget.js` with pure DOM builders + a Trusted-Types-safe HTML renderer, and updated `background.js` to inject `widget.js` on-demand so clicking the extension icon always opens the in-page drawer instead of a new tab ([#25](https://github.com/imRahul05/shortliistt/pull/25)).
- **Indeed Extraction & Card Selectors:** Hardened Indeed job detail and search-list DOM selectors for smoother title, company, location, and JD extraction without AI ([#23](https://github.com/imRahul05/shortliistt/pull/23), [#25](https://github.com/imRahul05/shortliistt/pull/25)).
- **PDF Parsing & Clean Print Filenames:** Stripped stray icon font glyphs during PDF resume parsing, deduplicated repeated lines, and synced `document.title` across the in-page Studio modal so **Save as PDF** uses your configured resume filename instead of the job site’s tab title ([#23](https://github.com/imRahul05/shortliistt/pull/23)).
- **Fara1.5-9B Visual Action Protocol:** Aligned prompts and `0..1000` coordinate space with Microsoft’s official `Fara1.5-9B` schema and added resilient JSON key-quote repair for quantized local models ([#25](https://github.com/imRahul05/shortliistt/pull/25)).

### Documentation
- **Governance, Contributing Guidelines & Automated Changelog/Wiki** ([#22](https://github.com/imRahul05/shortliistt/pull/22)) — by @imRahul05 (`Docs`, `CI`)

## [v1.0.15] - 2026-12-02

### Added
- **Smart widget auto-minimize, clean PDF export, 90+ tailoring, Q&A company fix & autofill upgrades** ([#21](https://github.com/imRahul05/shortliistt/pull/21)) — by @imRahul05 (`Widget`, `Autofill`, `Resume Studio`, `Sidepanel`)
  - **Draggable On-Page Copilot:** Drag the floating score/autofill card anywhere on screen; auto-minimizes when the side panel opens and restores cleanly when closed.
  - **Guided Multi-Step Autofill:** Live progress bar across all visible form fields, green checkmark checklist, direct **Apply Now & Autofill ▶** and dynamic **Continue / Next / Submit ▶** buttons, Shadow DOM + custom dropdown support, and automatic next-step filling.
  - **Background Resume Tailor & Swap:** Auto-attach your resume or click **Tailor & swap** right on the application form to generate and swap in a job-matched `.docx` with clean configurable filenames (`Name_Role`, `Name_Company`, `Name_JobID`, `Name`).
  - **Auto-Answered Screening Questions & Auto-Learn:** Automatically answers technical screening questions (Frontend, Backend, Databases, Cloud, etc.) from your tailored resume + JD (with optional on-device Gemini Nano AI fallback), and saves manual inputs (Notice period, Current/Expected CTC, links) to your local Profile.
  - **On-Page Cover Letters:** Detects text and file cover-letter fields (including optional ones), writes or rewrites with your custom prompt, and attaches a `.docx` in one click.
  - **Smart Form Detection + Manual Override:** Strict ≥4-signal hiring-form detection on Google Forms, Typeform, Tally, Airtable, and Notion Forms (stays quiet on ChatGPT, Gmail, GitHub, and portfolios), plus a right-click **Shortlist: Scan & autofill this page** and side-panel **Scan form** override.
  - **Resume Studio Reliability:** Strict monotonic score guards on one-click **Tailor to 90+**, clean `@page { margin: 0 }` PDF exports (zero browser timestamps/URLs), AI Stop button + timeouts, and unified ATS scoring across Widget, Sidepanel, and Studio.
  - **Job Extraction & Q&A Accuracy:** Job-board company blocklist (never names Wellfound, LinkedIn, Indeed, Greenhouse, etc. as the hiring company) and richer company context for Q&A, cover letters, and insights.

## [v1.0.14] - 2026-11-27

### Added
- **Storage panel, AI device requirements, brief on click, download confirmation & FAQ** ([#20](https://github.com/imRahul05/shortliistt/pull/20)) — by @imRahul05 (`Sidepanel`, `Docs`)
  - Added per-category browser storage usage breakdown and one-click clearing under **Profile → Storage**.
  - Added **Settings → Device requirements for AI** hardware check and explicit download confirmation dialog for Gemini Nano.
  - Made **Job in brief** run on demand and documented AI device/storage FAQ in `README.md`.

## [v1.0.13] - 2026-11-27

### Added
- **Chrome Summarizer (job in brief) & Proofreader (Studio proofread)** ([#19](https://github.com/imRahul05/shortliistt/pull/19)) — by @imRahul05 (`Sidepanel`, `Resume Studio`, `AI`)
  - Integrated Chrome's built-in **Summarizer API** for concise job briefs in the Match tab (with Prompt API fallback).
  - Integrated Chrome's built-in **Proofreader API** in Resume Studio for word-by-word spelling, grammar, and punctuation checks.
- **Landing page AI overview row** ([#18](https://github.com/imRahul05/shortliistt/pull/18)) — by @imRahul05 (`Website`)

## [v1.0.12] - 2026-11-27

### Added
- **Studio one-click tailoring, keyword weaving, fit-to-page tools & light/dark switch** ([#17](https://github.com/imRahul05/shortliistt/pull/17)) — by @imRahul05 (`Resume Studio`, `Sidepanel`)
  - Added one-click **Tailor automatically**, point-scored improvement checklist, keyword weaving into real bullets, and fit-to-1-page / 2-page layout controls.
  - Added Light / Dark / System theme support across Side Panel and Resume Studio.

## [v1.0.11] - 2026-11-27

### Added
- **Application tracker, follow-up reminders, persistent extension ID & photo autofill** ([#15](https://github.com/imRahul05/shortliistt/pull/15)) — by @imRahul05 (`Sidepanel`, `Autofill`, `Extension`)
  - Added **Tracker** tab with statuses, CSV export, automatic "Thank you for applying" detection, and 7-day follow-up Chrome notifications.
  - Added fixed manifest `key` so updates preserve local data, plus optional profile photo autofill and placeholder-free AI prompts.

### Fixed
- **Release workflow manifest asset verification** ([#16](https://github.com/imRahul05/shortliistt/pull/16)) — by @imRahul05 (`CI`)

## [v1.0.9] - 2026-11-27

### Fixed
- **Prevented score card from appearing on LinkedIn feed/profiles and non-job pages** ([#14](https://github.com/imRahul05/shortliistt/pull/14)) — by @imRahul05 (`Widget`, `Extension`)

### Documentation
- **Adopted PolyForm Strict License 1.0.0** ([#13](https://github.com/imRahul05/shortliistt/pull/13)) — by @imRahul05 (`Docs`)

## [v1.0.8] - 2026-11-27

### Added
- **Structured Profile Import from GitHub & LinkedIn** ([#12](https://github.com/imRahul05/shortliistt/pull/12)) — by @imRahul05 (`Sidepanel`, `Extension`)
  - Added opt-in public GitHub profile import (languages, topics, top projects) and local LinkedIn ZIP/CSV data export importer.

## [v1.0.7] - 2026-11-27

### Fixed
- **Prevented score card on portfolio/resume pages & fixed PDF parser crash** ([#11](https://github.com/imRahul05/shortliistt/pull/11)) — by @imRahul05 (`Widget`, `Extension`)

## [v1.0.6] - 2026-11-26

### Added
- **Privacy policy & landing page polish** ([#6](https://github.com/imRahul05/shortliistt/pull/6), [#7](https://github.com/imRahul05/shortliistt/pull/7), [#8](https://github.com/imRahul05/shortliistt/pull/8), [#9](https://github.com/imRahul05/shortliistt/pull/9), [#10](https://github.com/imRahul05/shortliistt/pull/10)) — by @imRahul05 (`Website`, `Extension`, `Docs`)

## [v1.0.5] - 2026-11-26

### Added
- **Account creation autofill, saved logins & mirrored page buttons** ([#5](https://github.com/imRahul05/shortliistt/pull/5)) — by @imRahul05 (`Autofill`, `Widget`)

## [v1.0.4] - 2026-11-26

### Added
- **Landing page sticky header, live version & architecture diagrams** ([#3](https://github.com/imRahul05/shortliistt/pull/3), [#4](https://github.com/imRahul05/shortliistt/pull/4)) — by @imRahul05 (`Website`, `Docs`)

## [v1.0.3] - 2026-11-26

### Added
- **Faithful 1-page resume export (hyperlinks, LaTeX style), cover letters & on-card AI** ([#2](https://github.com/imRahul05/shortliistt/pull/2)) — by @imRahul05 (`Resume Studio`, `Widget`)

## [v1.0.2] - 2026-11-26

### Added
- **Floating score card, LinkedIn detection, resume auto-detection & UI redesign** ([#1](https://github.com/imRahul05/shortliistt/pull/1)) — by @imRahul05 (`Widget`, `Sidepanel`, `Extension`)

## [v1.0.1] - 2026-11-26

### Added
- **Initial release of Shortlist** — Local ATS job matcher, deterministic skill taxonomy, Resume Studio, and automated GitHub Release zip pipeline.

[Unreleased]: https://github.com/imRahul05/shortliistt/compare/v1.0.16...HEAD
[v1.0.16]: https://github.com/imRahul05/shortliistt/compare/v1.0.15...v1.0.16
[v1.0.15]: https://github.com/imRahul05/shortliistt/compare/v1.0.14...v1.0.15
[v1.0.14]: https://github.com/imRahul05/shortliistt/compare/v1.0.13...v1.0.14
[v1.0.13]: https://github.com/imRahul05/shortliistt/compare/v1.0.12...v1.0.13
[v1.0.12]: https://github.com/imRahul05/shortliistt/compare/v1.0.11...v1.0.12
[v1.0.11]: https://github.com/imRahul05/shortliistt/compare/v1.0.9...v1.0.11
[v1.0.9]: https://github.com/imRahul05/shortliistt/compare/v1.0.8...v1.0.9
[v1.0.8]: https://github.com/imRahul05/shortliistt/compare/v1.0.7...v1.0.8
[v1.0.7]: https://github.com/imRahul05/shortliistt/compare/v1.0.6...v1.0.7
[v1.0.6]: https://github.com/imRahul05/shortliistt/compare/v1.0.5...v1.0.6
[v1.0.5]: https://github.com/imRahul05/shortliistt/compare/v1.0.4...v1.0.5
[v1.0.4]: https://github.com/imRahul05/shortliistt/compare/v1.0.3...v1.0.4
[v1.0.3]: https://github.com/imRahul05/shortliistt/compare/v1.0.2...v1.0.3
[v1.0.2]: https://github.com/imRahul05/shortliistt/compare/v1.0.1...v1.0.2
[v1.0.1]: https://github.com/imRahul05/shortliistt/releases/tag/v1.0.1
