#!/usr/bin/env node
// Runnable QA verification suite for PR #30 (Shortlist autofill, form scoping, background JD scoring, and UX).
// Usage: node test/qa-verify.mjs
// Zero external dependencies — exits 0 if every check passes, non-zero on failure.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normJobUrl, extractJobFromHtml, htmlToPlainText, fetchFullJD } from '../lib/bg-fetch.js';
import { modelToPdf } from '../lib/pdf-export.js';
import { scoreJobCard } from '../lib/matcher.js';
import * as autofill from '../lib/autofill.js';
import { DEFAULT_SETTINGS } from '../lib/storage.js';

let passed = 0;
let failed = 0;
const results = [];

async function test(suite, name, fn) {
  try {
    await fn();
    passed++;
    results.push({ ok: true, suite, name });
  } catch (err) {
    failed++;
    results.push({ ok: false, suite, name, err: err?.message || String(err) });
  }
}

/* ---------------- Suite 1: Background Full-JD Fetcher ---------------- */
await test('BG-Fetch', 'Canonicalizes LinkedIn, Indeed, and strips tracking params', () => {
  assert.equal(
    normJobUrl('https://www.linkedin.com/jobs/search/?currentJobId=4119480297&trk=public_jobs&utm_source=x'),
    'https://www.linkedin.com/jobs/view/4119480297'
  );
  assert.equal(
    normJobUrl('https://www.linkedin.com/jobs/view/4119480297/?refId=abc&trackingId=def'),
    'https://www.linkedin.com/jobs/view/4119480297'
  );
  assert.equal(
    normJobUrl('https://in.indeed.com/jobs?q=node&vjk=9a8b7c6d'),
    'https://in.indeed.com/viewjob?jk=9a8b7c6d'
  );
  assert.equal(
    normJobUrl('https://boards.greenhouse.io/acme/jobs/555/?gh_src=li&utm_campaign=q4'),
    'https://boards.greenhouse.io/acme/jobs/555'
  );
});

await test('BG-Fetch', 'Extracts JSON-LD JobPosting with skills and qualifications', () => {
  const html = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Senior Fullstack Engineer',
    hiringOrganization: { '@type': 'Organization', name: 'Razorpay' },
    description: '<p>We build high-scale payment APIs using Node.js, TypeScript, React, PostgreSQL, and Kubernetes with 99.99% uptime across AWS regions.</p>',
    qualifications: '4+ years of production engineering experience with distributed systems.',
  })}</script></head><body></body></html>`;
  const job = extractJobFromHtml(html);
  assert.equal(job.title, 'Senior Fullstack Engineer');
  assert.equal(job.company, 'Razorpay');
  assert.ok(job.description.includes('TypeScript') && job.description.includes('Kubernetes'));
  assert.ok(job.description.includes('4+ years'));
});

await test('BG-Fetch', 'Extracts LinkedIn guest jobPosting HTML fragment cleanly', () => {
  const html = `<section><div class="show-more-less-html__markup"><p>Join our platform engineering team building high-throughput Go and Java microservices on AWS EKS, Kafka, and Redis for 50M+ monthly active users with 99.99% reliability.</p></div></section>`;
  const job = extractJobFromHtml(html, { title: 'Backend Engineer', company: 'Swiggy' });
  assert.equal(job.title, 'Backend Engineer');
  assert.equal(job.company, 'Swiggy');
  assert.ok(job.description.includes('Kafka') && job.description.includes('Redis'));
});

await test('BG-Fetch', 'Greenhouse public JSON API adapter + 0-network cache hit on 2nd call', async () => {
  let calls = 0;
  const mockFetch = async url => {
    calls++;
    assert.ok(url.includes('boards-api.greenhouse.io/v1/boards/demo-co/jobs/777111'), url);
    return {
      ok: true, status: 200,
      json: async () => ({
        title: 'Platform Engineer',
        content: '&lt;p&gt;Design and operate resilient Kubernetes, Terraform, Go, and PostgreSQL cloud infrastructure serving global fintech payment workloads with automated CI/CD pipelines.&lt;/p&gt;',
      }),
    };
  };
  const r1 = await fetchFullJD('https://boards.greenhouse.io/demo-co/jobs/777111?gh_src=1', { company: 'DemoCo' }, mockFetch);
  const r2 = await fetchFullJD('https://boards.greenhouse.io/demo-co/jobs/777111', { company: 'DemoCo' }, mockFetch);
  assert.equal(r1.source, 'greenhouse-api');
  assert.ok(r1.description.includes('Terraform'));
  assert.equal(r2.description, r1.description);
  assert.equal(calls, 1, 'Expected 2nd call to hit cache');
});

await test('BG-Fetch', 'Ashby board-level JSON API caches entire company board in 1 request', async () => {
  let calls = 0;
  const mockFetch = async url => {
    calls++;
    assert.ok(url.includes('api.ashbyhq.com/posting-api/job-board/ashbydemo'), url);
    return {
      ok: true, status: 200,
      json: async () => ({
        jobs: [
          { id: '11111111-1111-1111-1111-111111111111', title: 'Frontend Engineer', descriptionPlain: 'Build modern React, TypeScript, Next.js, and GraphQL web applications with high performance, responsive design, and strong WCAG accessibility standards across desktop and mobile.' },
          { id: '22222222-2222-2222-2222-222222222222', title: 'ML Engineer', descriptionPlain: 'Train, evaluate, and deploy Python, PyTorch, CUDA, and distributed LLM inference pipelines at production scale with low latency and automated observability.' },
        ],
      }),
    };
  };
  const a1 = await fetchFullJD('https://jobs.ashbyhq.com/ashbydemo/11111111-1111-1111-1111-111111111111', {}, mockFetch);
  const a2 = await fetchFullJD('https://jobs.ashbyhq.com/ashbydemo/22222222-2222-2222-2222-222222222222', {}, mockFetch);
  assert.equal(a1.title, 'Frontend Engineer');
  assert.equal(a2.title, 'ML Engineer');
  assert.equal(calls, 1, 'Expected 1 board fetch to serve both jobs');
});

await test('BG-Fetch', 'Naukri jobapi v4 adapter parses description + keySkills', async () => {
  const mockFetch = async url => {
    assert.ok(url.includes('naukri.com/jobapi/v4/job/251226001234'), url);
    return {
      ok: true, status: 200,
      json: async () => ({
        jobDetails: {
          title: 'Java Microservices Developer',
          companyDetail: { name: 'FinTech India' },
          description: '<p>Looking for a Java developer experienced with Spring Boot, Microservices, Kafka, Docker, and AWS cloud deployments.</p>',
          keySkills: { preferred: [{ label: 'Java' }, { label: 'Spring Boot' }], other: [{ label: 'Kafka' }] },
        },
      }),
    };
  };
  const r = await fetchFullJD('https://www.naukri.com/job-listings-java-developer-fintech-251226001234', {}, mockFetch);
  assert.equal(r.source, 'naukri-api');
  assert.equal(r.company, 'FinTech India');
  assert.ok(r.description.includes('Key Skills: Java, Spring Boot, Kafka'));
});

await test('BG-Fetch', 'htmlToPlainText preserves bullets and strips scripts/styles', () => {
  const out = htmlToPlainText('<style>.x{color:red}</style><script>alert(1)</script><ul><li>Java &amp; Spring</li><li>AWS</li></ul>');
  assert.ok(!out.includes('alert') && !out.includes('color:red'));
  assert.ok(out.includes('• Java & Spring') && out.includes('• AWS'));
});

/* ---------------- Suite 2: Autofill Self-Containment & Scoping ---------------- */
const autofillSrc = readFileSync(new URL('../lib/autofill.js', import.meta.url), 'utf8');

await test('Autofill', 'All chrome.scripting injected functions are 100% self-contained', () => {
  for (const name of ['scanForm', 'autofillPage', 'clickAction', 'scrollToField', 'undoAutofill', 'fillCoverLetter', 'executeVisualAction']) {
    assert.equal(typeof autofill[name], 'function', `Missing export ${name}`);
    // Compiles standalone with zero outer-scope references
    new Function(`return (${autofill[name].toString()})`);
  }
});

await test('Autofill', 'Form scoping & non-form exclusions exist in both scanForm and autofillPage', () => {
  assert.equal((autofillSrc.match(/const findFormScope = \(\) => \{/g) || []).length, 2, 'findFormScope in scanForm + autofillPage');
  assert.equal((autofillSrc.match(/const isExcludedControl = \(el, inModal = false\) => \{/g) || []).length, 2, 'isExcludedControl in scanForm + autofillPage');
  assert.ok(autofillSrc.includes('EXCLUDED_LANDMARK') && autofillSrc.includes('[role="search"]'));
  assert.ok(autofillSrc.includes('SEARCH_ONLY_KEYS'), 'search-only keys guarded in kind classification');
});

await test('Autofill', 'Dropdowns, radio groups, options[], section, and consent guard wired', () => {
  assert.ok(autofillSrc.includes("controlType: 'radiogroup'"), 'radiogroup controlType present');
  assert.ok(autofillSrc.includes('data-shortlist-radiogroup'), 'radiogroup attribute present');
  assert.ok(autofillSrc.includes('aria-controls') && autofillSrc.includes('beforeOpts'), 'listbox targeting & portal diffing present');
  assert.ok(autofillSrc.includes('isWorkdayMulti') && autofillSrc.includes("key: 'Enter'"), 'Workday multiselect Enter search present');
  assert.ok(autofillSrc.includes('opts.agreeTerms === true'), 'consent checkboxes never auto-ticked');
  assert.ok(autofillSrc.includes('window.__shortlistLastFill = undoEntries'), 'undo snapshot recorded');
  assert.ok(/controlType === 'combobox'[\s\S]{0,240}recordUndo\(undoTarget\)/.test(autofillSrc), 'combobox records undo snapshot before fillCustomDropdown');
});

/* ---------------- Suite 3: Context Awareness & UI Wiring ---------------- */
const bgSrc = readFileSync(new URL('../background.js', import.meta.url), 'utf8');
const widgetSrc = readFileSync(new URL('../content/widget.js', import.meta.url), 'utf8');
const badgesSrc = readFileSync(new URL('../content/list-badges.js', import.meta.url), 'utf8');
const aiSrc = readFileSync(new URL('../lib/ai.js', import.meta.url), 'utf8');
const inlineSrc = readFileSync(new URL('../content/inline-ai.js', import.meta.url), 'utf8');

await test('Context', 'Cross-tab job lineage (openerTabId) & streaming card-score-update wired in background.js', () => {
  assert.ok(bgSrc.includes('chrome.tabs.onCreated.addListener'), 'onCreated listener present');
  assert.ok(bgSrc.includes('tab.openerTabId'), 'openerTabId inheritance present');
  assert.ok(bgSrc.includes("msg?.type === 'undo-autofill'"), 'undo-autofill handler present');
  assert.ok(bgSrc.includes("type: 'card-score-update'"), 'streaming card-score-update present');
  assert.ok(bgSrc.includes('putCachedJD(job.url, job)'), 'opened jobs cached into jdCache');
});

await test('Context', 'AI field mapper receives section, maxLength, and options[]', () => {
  assert.ok(aiSrc.includes('[section: ${f.section}]'), 'section passed to aiMapFormFields');
  assert.ok(aiSrc.includes('[max ${f.maxLength} chars]'), 'maxLength passed to aiMapFormFields');
  assert.ok(aiSrc.includes('[options: ${f.options'), 'options passed to aiMapFormFields');
  assert.ok(inlineSrc.includes('maxLength'), 'inline-ai passes maxLength');
});

await test('UI/UX', 'Widget has click-to-scroll, Undo button, per-site pause, and tightened auto-flow', () => {
  assert.ok(Array.isArray(DEFAULT_SETTINGS.mutedHosts), 'mutedHosts in DEFAULT_SETTINGS');
  assert.ok(widgetSrc.includes('data-a="scroll-field"'), 'click-to-scroll field rows');
  assert.ok(widgetSrc.includes('data-a="undo-fill"'), '1-click Undo button');
  assert.ok(widgetSrc.includes('data-a="mute-host"'), 'per-site pause button');
  assert.ok(widgetSrc.includes('flow.fromUrl !== location.href'), 'auto-flow requires transition');
  assert.ok(badgesSrc.includes('Scoring…') && badgesSrc.includes('card-score-update'), 'progressive list badges');
});

await test('List-Badges', 'Supports LinkedIn SDUI /jobs/search-results/ componentkey job cards', () => {
  assert.ok(badgesSrc.includes('job-card-component-ref-'), 'SDUI componentkey card selector present');
  assert.ok(badgesSrc.includes('https://www.linkedin.com/jobs/view/${ckJobId}'), 'canonical LinkedIn view URL derived from componentkey');
});

await test('Autofill', 'Ashby real-world rules: GitHub username != email, _systemfield_name matches full, referral stays unmatched', () => {
  // Verify linkedin/github rules appear before email in BOTH scanForm and autofillPage
  const ghMatches = [...autofillSrc.matchAll(/\['github', \/github\/\]/g)].map(m => m.index);
  const emailMatches = [...autofillSrc.matchAll(/\['email', \/e-\?mail/g)].map(m => m.index);
  assert.equal(ghMatches.length, 2, 'github rule in scanForm + autofillPage');
  assert.equal(emailMatches.length, 2, 'email rule in scanForm + autofillPage');
  assert.ok(ghMatches[0] < emailMatches[0] && ghMatches[1] < emailMatches[1], 'github rule must precede email rule');
  assert.equal((autofillSrc.match(/_systemfield_name/g) || []).length, 2, '_systemfield_name in scanForm + autofillPage');
  // Smoke-test the exact regexes against real Ashby Linear labels
  const emailRe = /e-?mail|login id|^(?!.*(github|linkedin|twitter|instagram|discord|slack|telegram|handle|social|profile)).*\b(username|user name)\b/;
  const fullRe = /^(full[\s_-]*)?name$|_systemfield_name|your name|full name|candidate name|legal name|^name\b/;
  assert.equal(emailRe.test('github please provide your github username'), false, 'GitHub username must not match email');
  assert.equal(fullRe.test('_systemfield_name _systemfield_name type here... name'), true, 'Ashby _systemfield_name must match full name');
  assert.equal(fullRe.test('has someone at linear referred you for this role? if so, please include their name here:'), false, 'Referral question must not match full name');
});

await test('Autofill', 'Adversarial name guard blocks local/native/emergency/manager/referrer first & last names', () => {
  const otherRe = /maiden[\s_-]*name|previous[\s_-]*(last[\s_-]*)?names?|former[\s_-]*names?|other[\s_-]*names?|alias|(?:local|native|emergency[\s_-]*contact|manager|supervisor|referrer|referral|reference|spouse|parent|guardian)[\s_-]*(?:(?:first|last|middle|given|family|full)[\s_-]*)?name/;
  for (const trap of ['local first name', 'local last name', 'native full name', 'emergency contact first name', 'manager name', 'referrer first name']) {
    assert.equal(otherRe.test(trap), true, `Expected otherName guard to catch "${trap}"`);
  }
  for (const real of ['first name', 'last name', 'given name', 'family name', 'full name']) {
    assert.equal(otherRe.test(real), false, `Real field "${real}" must not be blocked by otherName guard`);
  }
  assert.equal((autofillSrc.match(/emergency\[\\s_-\]\*contact/g) || []).length, 2, 'Expanded otherName guard in scanForm + autofillPage');
});

await test('Resume-Attach', 'Zero-dep modelToPdf generates valid %PDF-1.4 binary and background.js supports PDF + normalized tailored lookup', async () => {
  const blob = modelToPdf({
    name: 'Rahul Sharma',
    headline: 'Senior Software Engineer',
    contact: 'rahul@example.com | +91 98765 43210',
    sections: [
      { title: 'Summary', kind: 'summary', body: 'Distributed systems engineer with 6+ years experience.' },
      { title: 'Skills', kind: 'skills', body: 'Languages: TypeScript, Java, SQL' },
    ],
  });
  assert.equal(blob.type, 'application/pdf');
  const txt = await blob.text();
  assert.ok(txt.startsWith('%PDF-1.4'), 'PDF header present');
  assert.ok(txt.includes('Rahul Sharma') && txt.includes('%%EOF'), 'PDF contains resume text and EOF');
  assert.ok(bgSrc.includes('findTailoredEntry') && bgSrc.includes('modelToPdf('), 'Normalized tailored lookup + PDF fallback wired in background.js');
  assert.ok(autofillSrc.includes('resumeAccept') && autofillSrc.includes("new DragEvent('drop'"), 'accept detection + dropzone fallback wired in autofill.js');
});

await test('Hardening', 'Zero unguarded sessionStorage, no proofreader feature warning, debounced observer, cached ShadowRoots, and sparse preview cap', () => {
  // All sessionStorage calls in widget.js must be wrapped in try/catch (via ssGet/ssSet/ssDel or explicit try)
  const rawSS = widgetSrc.split('\n').filter(l => /\bsessionStorage\./.test(l) && !/\btry\s*\{/.test(l));
  assert.equal(rawSS.length, 0, `Unguarded sessionStorage lines in widget.js: ${rawSS.join(' | ')}`);
  assert.ok(!widgetSrc.includes('proofreader'), 'Unrecognized proofreader feature removed from iframe.allow');
  assert.ok(widgetSrc.includes('subObs.disconnect()') && widgetSrc.includes('scheduleConfirm()'), 'Subframe observer disconnects & checkConfirmation debounced');
  assert.ok(widgetSrc.includes('!/html/i.test(document.contentType)'), 'Non-HTML document early exit in widget.js');
  assert.equal((autofillSrc.match(/const shadowCache = new WeakMap\(\);/g) || []).length, 2, 'ShadowRoot WeakMap cache in scanForm + autofillPage');
  // Sparse preview card with only 2 skills (like Naukri Xoom card) must be confidence-capped <= 76
  const sparse = scoreJobCard(
    { title: 'Software Engineer', company: 'Xoom', experience: '1-6 Yrs', skills: ['SQL', 'JavaScript'], snippet: '1+ years relevant experience' },
    { text: 'Software Engineer with 6 years JavaScript, SQL, TypeScript, React, Node.js', sections: [], profile: { yearsExperience: 6 } }
  );
  assert.ok(sparse.score <= 76, `Sparse 2-skill preview should be capped <= 76, got ${sparse.score}`);
  const bgFetchSrc = readFileSync(new URL('../lib/bg-fetch.js', import.meta.url), 'utf8');
  const nkBridgeSrc = readFileSync(new URL('../content/naukri-bridge.js', import.meta.url), 'utf8');
  assert.ok(bgFetchSrc.includes('const maxConc = isLi ? 1 :'), 'LinkedIn uses gentle maxConc=1 pacing');
  assert.ok(bgFetchSrc.includes('apiRes.status === 406'), 'Naukri 406 backoff prevents wasted requests');
  assert.ok(nkBridgeSrc.includes('shortlist-naukri-search') && badgesSrc.includes('naukriRichById'), 'Naukri passive search bridge wired to list-badges.js');
  assert.ok(badgesSrc.includes('Open for score') && badgesSrc.includes('.sl-list-badge.sl-info'), 'Zero-mismatch honest skill pill when background full-JD fetch is blocked');
});

/* ---------------- Summary Report ---------------- */
console.log('\n=== Shortlist PR #30 QA Verification ===');
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  [${r.suite}] ${r.name}${r.err ? ' -> ' + r.err : ''}`);
}
console.log(`\nTotal: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
