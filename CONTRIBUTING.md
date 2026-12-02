# Contributing to Shortlist

Thank you for your interest in improving **Shortlist**! We welcome clean, focused bug fixes, site-extraction/autofill improvements, documentation updates, and feature pull requests.

Before you start, please read the licensing terms and engineering guidelines below so your contribution fits smoothly into the repository.

---

## 1. Licensing & Contribution Terms

Shortlist is **source-available** under the [PolyForm Strict License 1.0.0](LICENSE.md) with additional permissions documented in [COMMERCIAL.md](COMMERCIAL.md):

- **No copying, cloning, or redistribution:** You may not redistribute Shortlist, publish modified versions, re-upload it to the Chrome Web Store or any other store, or build competing/commercial products from this codebase without written permission.
- **Permission to fork for Pull Requests:** As stated in [COMMERCIAL.md](COMMERCIAL.md), you **are permitted** to fork this repository on GitHub and make local modifications **solely for the purpose of preparing and submitting a Pull Request back to `imRahul05/shortliistt`**. This permission does not grant any right to distribute, publish, or ship your fork.
- **Contribution License Agreement:** By submitting a Pull Request, issue patch, or other contribution to this repository, you confirm that you have the right to submit it and agree that your contribution may be used, modified, and licensed by the licensor as part of Shortlist under any terms, including PolyForm Strict 1.0.0.

---

## 2. Keeping Shortlist Clean (Core Engineering Principles)

Shortlist is designed to stay fast, lightweight, private, and dependency-free. Every PR must preserve these invariants:

1. **100% Local & Privacy-First**
   - No backend servers, no analytics/telemetry, no tracking pixels, and no external API keys.
   - Do not introduce background network requests. The only optional network fetch is the user-initiated public GitHub profile import (`lib/importers.js`).
   - All user data stays in `chrome.storage.local`. Never commit personal resumes, emails, tokens, or test credentials.
2. **Zero Bundler / Native ES Modules**
   - Extension scripts (`background.js`, `sidepanel/`, `studio/`, `lib/`) run directly in Chrome without a build step. Do not introduce Webpack/Vite/Rollup or runtime npm dependencies into the extension.
   - Content scripts (`content/extract.js`, `content/widget.js`) are classic IIFEs (not ES modules).
3. **Self-Contained Autofill Scripts**
   - Functions in `lib/autofill.js` passed to `chrome.scripting.executeScript({ func })` (`scanForm`, `autofillPage`, `clickAction`, `scrollToField`) **must be completely self-contained** — they cannot reference outer module-scope variables or imports.
4. **Deterministic Scoring & Score Consistency**
   - `lib/matcher.js` must remain 100% deterministic (never call AI for ATS scoring).
   - Scores displayed in the floating widget (`background.js`), Side Panel (`sidepanel/sidepanel.js`), and Resume Studio (`studio/studio.js`) must stay consistent via `effectiveProfile(resume, profile, profileData)`.
5. **Clean Print / PDF Export**
   - `studio/studio.css` must keep `@page { margin: 0 }` during `@media print` so Chromium never injects browser headers/footers (timestamps, URLs, page counts).
6. **Job Board Blocklist**
   - `content/extract.js` must never report job boards or ATS platforms (LinkedIn, Indeed, Wellfound, Glassdoor, Greenhouse, Lever, Workday, Ashby, etc.) as the hiring company.
7. **Small, Focused PRs**
   - Keep each PR focused on one bug fix, feature, or improvement.
   - Avoid unrelated reformatting, whitespace churn, or touching `website/` in extension-only PRs (and vice versa).

---

## 3. Local Development Setup

### Load the Extension in Chrome
1. Fork `imRahul05/shortliistt` (solely for submitting a PR) and clone your fork:
   ```bash
   git clone https://github.com/<your-username>/shortliistt.git
   cd shortliistt
   ```
2. Open `chrome://extensions` in Chrome (Chrome 116+; Chrome 138+ for optional on-device Gemini Nano AI).
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the repository root folder.
5. After editing extension files, click the **Reload** (`↻`) button on the Shortlist card in `chrome://extensions` (and refresh any open job tab for content script changes).

### Landing Page (`website/` — optional)
Only needed if your PR touches the landing page:
```bash
cd website
npm install
npm run dev
```

---

## 4. Verification & Testing (Required Before Opening a PR)

Run both commands from the repository root and make sure they pass with zero errors:

```bash
# 1. Run the deterministic matcher, tailoring, and autofill test suite
node test/run.mjs

# 2. Check syntax of every extension JavaScript file
node --check background.js content/extract.js content/widget.js sidepanel/sidepanel.js studio/studio.js lib/*.js
```

If you changed UI, job extraction, or autofill behavior, also verify manually in Chrome on at least 1–2 real job/application pages and note what you tested in your PR description.

---

## 5. Branch, Commit & PR Conventions

Use a descriptive branch name:
- `feat/<short-description>` — new capability
- `fix/<short-description>` — bug fix
- `perf/<short-description>` — performance improvement
- `docs/<short-description>` — documentation updates
- `chore/<short-description>` — tooling, CI, or maintenance

### PR Titles & Automated Changelog
Every PR merged into `main` automatically updates [`CHANGELOG.md`](CHANGELOG.md) (and syncs to the GitHub Wiki & Release Notes when an extension release is published).

To ensure your change is categorized accurately in the changelog, prefix your PR title using Conventional Commits:
- `feat:` — New features (**Added**)
- `fix:` — Bug fixes (**Fixed**)
- `perf:` — Performance improvements (**Performance**)
- `security:` — Security or privacy hardening (**Security**)
- `refactor:` / `style:` — Internal improvements (**Changed**)
- `docs:` — Documentation changes (**Documentation**)
- `chore:` / `ci:` / `test:` — Tooling, CI, or tests (**Maintenance**)

Fill out the **Changelog Highlights** section in the Pull Request template with 1–5 clear, user-facing bullet points — the automation uses those bullets directly to generate detailed, readable changelog entries.

---

## 6. Reporting Bugs, Site Issues, or Security Vulnerabilities

- **Bugs or broken job sites:** Open an issue using the [Bug Report](https://github.com/imRahul05/shortliistt/issues/new?template=bug_report.yml) or [Job Site / Autofill Support](https://github.com/imRahul05/shortliistt/issues/new?template=site_support.yml) template.
- **Feature ideas:** Open a [Feature Request](https://github.com/imRahul05/shortliistt/issues/new?template=feature_request.yml) before writing large changes so we can align on the design.
- **Security vulnerabilities:** **Do not** open a public issue. Follow the responsible disclosure process in [SECURITY.md](SECURITY.md).

---

## 7. Code of Conduct

All contributors and community members are expected to follow our [Code of Conduct](CODE_OF_CONDUCT.md).
