# Changelog

All notable changes to **Shortlist** are documented in this file.

This changelog follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and is automatically updated whenever a Pull Request is merged into `main` (and stamped on every extension release).

## [Unreleased]


### Added
- **Local MLX (Gemma 4 12B) AI Provider & Smart Fill Step-Through** ([#25](https://github.com/imRahul05/shortliistt/pull/25)) — by @imRahul05 (`Extension`, `Extraction`, `Widget`, `AI`)
  - Connects directly to **Apple MLX** (`http://127.0.0.1:8080/v1`), **LM Studio** (`1234`), and **Ollama** (`11434`) with 1-click auto-discovery.
  - Automatically sends `chat_template_kwargs: { enable_thinking: false }` for **Gemma 4 12B** (`mlx-community/gemma-4-12B-it-4bit`) so responses arrive fast and strictly formatted in `message.content`.
  - Routes all Shortlist AI features (Insights, Resume Studio tailoring, Cover Letters, Job Summary, Proofreader, Inline ✨ Draft, and Smart Form Mapping) to your local model when running, with automatic fallback to Chrome built-in Gemini Nano.
  - Added `aiMapFormFields()` to map unseen screening questions and custom dropdowns to exact resume/profile answers in strict JSON (while guarding private fields like CTC/SSN/password).
  - Added **`✨ Smart Fill & Next`** in the Apply tab: fills standard + Gemma-mapped fields and safely advances `Next` / `Continue` buttons while **always pausing before final Submit** for your 1-click review.
  - Top AI pill displays your active local model (e.g. **`Gemma 4 12B`**).
  - Added **AI engine** selector (`Auto`, `Local LLM`, `Chrome Nano`), server URL, model picker, and **Detect** button in Settings.

---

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

[Unreleased]: https://github.com/imRahul05/shortliistt/compare/v1.0.15...HEAD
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
