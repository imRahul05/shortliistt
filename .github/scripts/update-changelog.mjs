#!/usr/bin/env node
/**
 * Automated Changelog, Release Notes & GitHub Wiki updater for Shortlist.
 * Zero external dependencies — runs on Node 22 ESM.
 *
 * Modes:
 *   --mode pr       --pr-json <path> [--changelog CHANGELOG.md] [--summary-out <path>] [--repo owner/repo]
 *   --mode release  --version <1.0.16> [--changelog CHANGELOG.md] [--notes-out <path>] [--repo owner/repo]
 *   --mode wiki     --wiki-dir <dir> [--changelog CHANGELOG.md] [--repo owner/repo]
 */

import fs from 'node:fs';
import path from 'node:path';

const CATEGORY_ORDER = [
  'Added',
  'Changed',
  'Fixed',
  'Performance',
  'Security',
  'Documentation',
  'Maintenance',
];

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

function stripConventionalPrefix(title) {
  const cleaned = title
    .replace(/^(feat|feature|fix|bug|perf|security|sec|refactor|style|docs|doc|chore|ci|build|test)(\([^)]+\))?!?:\s*/i, '')
    .trim();
  return cleaned ? cleaned[0].toUpperCase() + cleaned.slice(1) : cleaned;
}

function classifyPr(pr) {
  const labels = (pr.labels || []).map(l => (typeof l === 'string' ? l : l.name || '').toLowerCase());
  const title = (pr.title || '').trim();
  const lower = title.toLowerCase();

  if (labels.some(l => l.includes('security')) || /^sec(urity)?(\(|:)/i.test(title)) return 'Security';
  if (labels.some(l => l === 'bug' || l === 'fix' || l === 'site-support') || /^(fix|bug)(\(|:)/i.test(title)) return 'Fixed';
  if (labels.some(l => l.includes('perf')) || /^perf(\(|:)/i.test(title)) return 'Performance';
  if (labels.some(l => l.includes('doc')) || /^docs?(\(|:)/i.test(title)) return 'Documentation';
  if (labels.some(l => l === 'enhancement' || l === 'feature') || /^feat(ure)?(\(|:)/i.test(title)) return 'Added';
  if (/^(refactor|style)(\(|:)/i.test(title)) return 'Changed';
  if (/^(chore|ci|build|test)(\(|:)/i.test(title)) return 'Maintenance';

  // Heuristic fallback on title keywords
  if (/\b(fix|fixed|bug|crash|prevent|resolve)\b/.test(lower)) return 'Fixed';
  if (/\b(doc|readme|changelog|license|contributing|security policy)\b/.test(lower)) return 'Documentation';
  if (/\b(add|added|support|new|introduce)\b/.test(lower)) return 'Added';
  return 'Changed';
}

function detectAreas(files = []) {
  const areas = new Set();
  for (const file of files) {
    const f = typeof file === 'string' ? file : (file.filename || file.path || '');
    if (f.startsWith('content/widget')) areas.add('Widget');
    else if (f.startsWith('content/extract')) areas.add('Extraction');
    else if (f.startsWith('lib/autofill')) areas.add('Autofill');
    else if (f.startsWith('studio/')) areas.add('Resume Studio');
    else if (f.startsWith('sidepanel/')) areas.add('Sidepanel');
    else if (f.startsWith('lib/ai')) areas.add('AI');
    else if (f.startsWith('lib/matcher') || f.startsWith('lib/skills')) areas.add('Matcher');
    else if (f.startsWith('website/')) areas.add('Website');
    else if (f.startsWith('.github/')) areas.add('CI');
    else if (f.startsWith('docs/') || /\.md$/i.test(f)) areas.add('Docs');
    else if (f === 'background.js' || f === 'manifest.json' || f.startsWith('lib/')) areas.add('Extension');
  }
  return [...areas].slice(0, 4);
}

function extractSectionBody(text, headingPatterns) {
  const lines = text.split(/\r?\n/);
  for (const re of headingPatterns) {
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i].trim())) {
        const bodyLines = [];
        for (let j = i + 1; j < lines.length; j++) {
          if (/^#{1,3}\s+/.test(lines[j].trim())) break;
          bodyLines.push(lines[j]);
        }
        const joined = bodyLines.join('\n').trim();
        if (joined) return joined;
      }
    }
  }
  return null;
}

function extractHighlights(body = '', commits = []) {
  const cleanBody = String(body || '').replace(/<!--[\s\S]*?-->/g, '').trim();
  const bullets = [];

  // Prioritize explicit Changelog Highlights / Highlights / What's New over generic Summary
  const sectionText = extractSectionBody(cleanBody, [
    /^#{1,3}\s+changelog\s+highlights?$/i,
    /^#{1,3}\s+(?:highlights?|what'?s\s+new)$/i,
    /^#{1,3}\s+(?:summary|changes)$/i,
  ]);
  const candidateText = sectionText || cleanBody;

  for (const rawLine of candidateText.split(/\r?\n/)) {
    const line = rawLine.trim();
    // Skip checklist items (- [ ] or - [x]) and empty bullets
    if (/^[-*]\s+\[[ xX]\]/.test(line)) continue;
    const m = line.match(/^[-*•]\s+(.+)$/);
    if (m) {
      const text = m[1].trim();
      if (text && text.length > 3 && !/^none$/i.test(text)) {
        bullets.push(text);
      }
    }
  }

  if (bullets.length > 0) return bullets.slice(0, 8);

  // Fallback to concise paragraph from matched section
  if (sectionText) {
    const para = sectionText
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l && !l.startsWith('#') && !/^[-*]\s+\[[ xX]\]/.test(l))
      .join(' ')
      .trim();
    if (para.length > 10) return [para.slice(0, 260)];
  }

  // Fallback to non-merge commit subjects
  const commitLines = [];
  for (const c of commits || []) {
    const msg = (typeof c === 'string' ? c : (c.commit?.message || c.message || '')).split('\n')[0].trim();
    if (!msg || /^merge (pull request|branch)/i.test(msg) || /\[skip ci\]/i.test(msg)) continue;
    commitLines.push(msg);
  }
  return commitLines.slice(0, 6);
}

function formatPrEntry(pr, repo) {
  const prNum = pr.number;
  const prUrl = pr.html_url || pr.url || `https://github.com/${repo}/pull/${prNum}`;
  const author = pr.user?.login || pr.author?.login || pr.author || 'contributor';
  const cleanTitle = stripConventionalPrefix(pr.title || `Pull request #${prNum}`);
  const areas = detectAreas(pr.files || []);
  const areaSuffix = areas.length ? ` (${areas.map(a => `\`${a}\``).join(', ')})` : '';
  const highlights = extractHighlights(pr.body, pr.commits);

  const lines = [`- **${cleanTitle}** ([#${prNum}](${prUrl})) — by @${author}${areaSuffix}`];
  for (const h of highlights) {
    // Avoid duplicating the PR title verbatim as the only sub-bullet
    if (highlights.length === 1 && h.toLowerCase() === cleanTitle.toLowerCase()) continue;
    lines.push(`  - ${h}`);
  }
  return lines.join('\n');
}

function parseUnreleasedSection(content) {
  const headerRe = /^## \[Unreleased\]\s*$/m;
  const headerMatch = headerRe.exec(content);
  if (!headerMatch) {
    throw new Error('Could not find "## [Unreleased]" header in CHANGELOG.md');
  }
  const sectionStart = headerMatch.index + headerMatch[0].length;
  const rest = content.slice(sectionStart);
  const nextSectionMatch = rest.match(/\n(?=---\s*\n## \[|## \[)/);
  const sectionEnd = nextSectionMatch ? sectionStart + nextSectionMatch.index : content.length;

  return {
    before: content.slice(0, sectionStart),
    body: content.slice(sectionStart, sectionEnd),
    after: content.slice(sectionEnd),
  };
}

function parseCategories(unreleasedBody) {
  const map = new Map();
  let current = null;
  for (const line of unreleasedBody.split(/\r?\n/)) {
    const h3 = line.match(/^###\s+(.+?)\s*$/);
    if (h3) {
      current = h3[1].trim();
      if (!map.has(current)) map.set(current, []);
      continue;
    }
    if (current) {
      map.get(current).push(line);
    }
  }
  // Trim leading/trailing blank lines in each category
  for (const [k, lines] of map.entries()) {
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (!lines.length) map.delete(k);
  }
  return map;
}

function renderCategories(catMap) {
  if (catMap.size === 0) {
    return '\n\n_No unreleased changes yet._\n';
  }
  const orderedKeys = [
    ...CATEGORY_ORDER.filter(k => catMap.has(k)),
    ...[...catMap.keys()].filter(k => !CATEGORY_ORDER.includes(k)),
  ];
  const blocks = orderedKeys.map(k => `### ${k}\n${catMap.get(k).join('\n')}`);
  return `\n\n${blocks.join('\n\n')}\n`;
}

function runPrMode(args) {
  const changelogPath = args.changelog || 'CHANGELOG.md';
  const repo = args.repo || 'imRahul05/shortliistt';
  const pr = JSON.parse(fs.readFileSync(args['pr-json'], 'utf8'));

  let content = fs.readFileSync(changelogPath, 'utf8');
  const { before, body, after } = parseUnreleasedSection(content);

  // Idempotency: skip if PR is already recorded in Unreleased
  const prMarker = `[#${pr.number}]`;
  if (body.includes(prMarker)) {
    console.log(`PR #${pr.number} is already listed under [Unreleased]; skipping.`);
    return;
  }

  const category = classifyPr(pr);
  const entry = formatPrEntry(pr, repo);
  const catMap = parseCategories(body);
  const existing = catMap.get(category) || [];
  catMap.set(category, [entry, ...existing]);

  const updated = `${before}${renderCategories(catMap)}${after}`;
  fs.writeFileSync(changelogPath, updated, 'utf8');
  console.log(`Added PR #${pr.number} under [Unreleased] -> ${category}`);

  if (args['summary-out']) {
    const summary = [
      `## Changelog Entry Added (${category})`,
      '',
      entry,
      '',
      `Updated [\`CHANGELOG.md\`](https://github.com/${repo}/blob/main/CHANGELOG.md).`,
    ].join('\n');
    fs.writeFileSync(args['summary-out'], summary + '\n', 'utf8');
  }
}

function runReleaseMode(args) {
  const changelogPath = args.changelog || 'CHANGELOG.md';
  const repo = args.repo || 'imRahul05/shortliistt';
  const version = String(args.version || '').replace(/^v/, '');
  if (!version) throw new Error('--version is required in release mode');
  const tag = `v${version}`;
  const today = new Date().toISOString().slice(0, 10);

  let content = fs.readFileSync(changelogPath, 'utf8');
  const { before, body, after } = parseUnreleasedSection(content);
  const catMap = parseCategories(body);

  // Find previous version tag for compare link
  const prevMatch = after.match(/^## \[(v[\d.]+)\]/m);
  const prevTag = prevMatch ? prevMatch[1] : null;

  let releaseSectionBody = '';
  if (catMap.size > 0) {
    releaseSectionBody = renderCategories(catMap).trim();

    // Stamp [Unreleased] -> [vX.Y.Z] - YYYY-MM-DD
    const stampedSection = `\n\n_No unreleased changes yet._\n\n---\n\n## [${tag}] - ${today}\n\n${releaseSectionBody}\n`;
    const cleanAfter = after.replace(/^\n*---\s*\n/, '\n');
    content = `${before.trimEnd()}${stampedSection}${cleanAfter}`;

    // Update bottom reference links
    const unreleasedLinkRe = /^\[Unreleased\]: .*$/m;
    const newLinks = prevTag
      ? `[Unreleased]: https://github.com/${repo}/compare/${tag}...HEAD\n[${tag}]: https://github.com/${repo}/compare/${prevTag}...${tag}`
      : `[Unreleased]: https://github.com/${repo}/compare/${tag}...HEAD\n[${tag}]: https://github.com/${repo}/releases/tag/${tag}`;

    if (unreleasedLinkRe.test(content)) {
      content = content.replace(unreleasedLinkRe, newLinks);
    } else {
      content = `${content.trimEnd()}\n\n${newLinks}\n`;
    }

    fs.writeFileSync(changelogPath, content, 'utf8');
    console.log(`Stamped CHANGELOG.md for ${tag} (${today})`);
  } else {
    console.log(`No [Unreleased] entries found for ${tag}; keeping CHANGELOG.md unchanged.`);
  }

  if (args['notes-out']) {
    const compareLine = prevTag
      ? `**Full Changelog**: https://github.com/${repo}/compare/${prevTag}...${tag}`
      : `**Release Tag**: https://github.com/${repo}/releases/tag/${tag}`;

    const notes = [
      `## What's New in Shortlist ${tag}`,
      '',
      releaseSectionBody || '_Maintenance & packaging release. See full commit diff below._',
      '',
      '### Install / Update',
      `1. Download \`shortlist-extension.zip\` (or \`shortlist-extension-${tag}.zip\`) from the assets below and unzip it.`,
      '2. Open `chrome://extensions` → enable **Developer mode** → click **Load unpacked** (or click **Reload** `↻` on your existing Shortlist folder to keep your data).',
      '',
      compareLine,
    ].join('\n');
    fs.writeFileSync(args['notes-out'], notes + '\n', 'utf8');
  }
}

function runWikiMode(args) {
  const changelogPath = args.changelog || 'CHANGELOG.md';
  const wikiDir = args['wiki-dir'];
  const repo = args.repo || 'imRahul05/shortliistt';
  if (!wikiDir) throw new Error('--wiki-dir is required in wiki mode');

  const changelog = fs.readFileSync(changelogPath, 'utf8');
  fs.mkdirSync(wikiDir, { recursive: true });

  // 1. Sync full Changelog.md page
  const wikiChangelog = [
    '> This page is automatically synced from [`CHANGELOG.md`](https://github.com/' + repo + '/blob/main/CHANGELOG.md) whenever a Pull Request is merged into `main` or a new release is published.',
    '',
    changelog,
  ].join('\n');
  fs.writeFileSync(path.join(wikiDir, 'Changelog.md'), wikiChangelog, 'utf8');

  // 2. Sync Home.md with latest release & unreleased highlights
  const latestSectionMatch = changelog.match(/## \[(v[\d.]+)\] - ([\d-]+)[\s\S]*?(?=\n## \[|\n\[Unreleased\]:|$)/);
  const latestReleaseBlock = latestSectionMatch ? latestSectionMatch[0].trim() : '';

  const homeContent = [
    '# Shortlist Wiki',
    '',
    'Welcome to the **Shortlist** documentation & release hub — a 100% local, zero-backend Chrome extension for job matching, live resume tailoring, cover letters, application Q&A, and autofill.',
    '',
    '## Quick Links',
    `- **[Full Changelog](Changelog)** — detailed history of every merged PR and release`,
    `- **[Latest Release Download](https://github.com/${repo}/releases/latest)** — download \`shortlist-extension.zip\``,
    `- **[Contributing Guidelines](https://github.com/${repo}/blob/main/CONTRIBUTING.md)** — how to contribute cleanly`,
    `- **[Security Policy](https://github.com/${repo}/blob/main/SECURITY.md)** — private vulnerability reporting`,
    `- **[License & Permissions](https://github.com/${repo}/blob/main/COMMERCIAL.md)** — PolyForm Strict 1.0.0 & job-seeker permissions`,
    '',
    '---',
    '',
    '## Latest Release',
    '',
    latestReleaseBlock || '_See the [Changelog](Changelog) page for updates._',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(wikiDir, 'Home.md'), homeContent, 'utf8');
  console.log(`Synced Wiki pages (Home.md, Changelog.md) in ${wikiDir}`);
}

const args = parseArgs(process.argv.slice(2));
if (args.mode === 'pr') runPrMode(args);
else if (args.mode === 'release') runReleaseMode(args);
else if (args.mode === 'wiki') runWikiMode(args);
else {
  console.error('Usage: update-changelog.mjs --mode <pr|release|wiki> ...');
  process.exit(1);
}
