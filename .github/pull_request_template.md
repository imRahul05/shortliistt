## Summary
<!-- Briefly describe what this PR changes and why. -->

## Changelog Highlights
<!--
These bullet points are automatically used to update CHANGELOG.md (and GitHub Release Notes / Wiki) when this PR is merged.
Write 1–5 clear, user-facing bullet points.
-->
- 

## Type of Change
- [ ] `feat:` New feature
- [ ] `fix:` Bug fix
- [ ] `perf:` Performance improvement
- [ ] `security:` Security or privacy hardening
- [ ] `refactor:` Code improvement (no behavior change)
- [ ] `docs:` Documentation update
- [ ] `chore:` CI, tooling, or maintenance

## Verification
- [ ] `node test/run.mjs` passes
- [ ] `node --check background.js content/extract.js content/widget.js sidepanel/sidepanel.js studio/studio.js lib/*.js` passes
- [ ] Manually verified in Chrome (`chrome://extensions` → Reload) on relevant pages (if applicable)

## Contributor Checklist
- [ ] Stays 100% local & privacy-first (no backend, no telemetry, no external API keys)
- [ ] Preserves zero-bundler architecture (no new runtime dependencies or bundler steps)
- [ ] Self-contained injected scripts (`lib/autofill.js`) and deterministic scoring (`lib/matcher.js`) preserved
- [ ] I have read [CONTRIBUTING.md](CONTRIBUTING.md) and agree to the contribution terms in [COMMERCIAL.md](COMMERCIAL.md)
