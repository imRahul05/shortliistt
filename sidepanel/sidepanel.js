import { getState, save, addHistory, fileToDataURL, DEFAULT_LOCAL_AI } from '../lib/storage.js';
import { analyzeJob, matchJob, pickBestResume, allResumes, effectiveProfile, isOwnContent, findSkills, experienceRanges, experienceIntervals, workText, candidateYears } from '../lib/matcher.js';
import { SKILLS, SKILL_BY_NAME } from '../lib/skills.js';
import { extractResumeFile, cleanResumeText, stripRich } from '../lib/resume-parser.js';
import { templateLetter, defaultLetterMeta, relevantEntries } from '../lib/letter.js';
import { STATUSES, STATUS_LABEL, appKey, getApps, upsertApp, removeApp, dueFollowUps, agoText, toCSV } from '../lib/tracker.js';
import { importGitHub, importLinkedIn, githubUsername, mergeList, KEYS, yearsFromWork, fmtYM, parseMonth } from '../lib/importers.js';
import { parseResumeModel, modelToText, modelSections } from '../lib/resume-model.js';
import { getActiveAIEngine, AI_LABEL, aiInsights, aiAnswer, aiCoverLetter, downloadModel, aiParseResume, aiJobRequirements, summarizeJob } from '../lib/ai.js';
import { $, $$, toast, md, download, busy, scoreClass, scoreColor, ICON, MARK, fmtMonths, fmtMonth } from '../lib/ui.js';
import { escapeHtml as esc, debounce, toPlainText } from '../lib/text.js';
import { queueStats, formatScheduleLabel, DEFAULT_SCHEDULE, normQueueUrl } from '../lib/queue.js';
import { REPO_URL, SNOOZE_MS, DEFAULT_FEEDBACK_STATE, shouldShowFeedbackPrompt, buildGitHubFeedbackUrl } from '../lib/feedback.js';
import { forgetEntry, buildFieldReport } from '../lib/field-memory.js';

let S = await getState();
let job = null, jobA = null, match = null, aiState = 'unsupported', aiEngine = null, currentTabId = null;
const aiReqCache = new Map();

const isDrawer = new URLSearchParams(location.search).get('drawer') === '1';
if (isDrawer) {
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
      try { window.parent.postMessage({ type: 'shortlist-close-drawer' }, '*'); } catch {}
    }
  });
}

/* ---------------- Side panel open/close presence port ---------------- */
(async () => {
  try {
    // Only report native side-panel presence when actually inside Chrome's side panel (not a tab or in-page drawer).
    if (isDrawer) return;
    const asTab = await chrome.tabs.getCurrent().catch(() => null);
    if (asTab) return;
    const win = await chrome.windows.getCurrent().catch(() => null);
    if (win?.id == null) return;
    const [tab] = await chrome.tabs.query({ active: true, windowId: win.id }).catch(() => []);
    if (tab?.id == null) return;
    let panelPort = null;
    const connectPanel = () => {
      try {
        panelPort = chrome.runtime.connect({ name: `sidepanel:${win.id}:${tab.id}` });
        panelPort.onDisconnect.addListener(() => {
          panelPort = null;
          // Reconnect if Chrome restarted the MV3 service worker while the panel remained open.
          if (document.visibilityState !== 'hidden') setTimeout(connectPanel, 300);
        });
      } catch {}
    };
    connectPanel();
    window.addEventListener('pagehide', () => { try { panelPort?.disconnect(); } catch {} });
  } catch {}
})();

/* ---------------- Icons ---------------- */
$('#brandMark').outerHTML = MARK;
$$('[data-icon]').forEach(el => (el.innerHTML = ICON[el.dataset.icon] || ''));
$$('[data-icon-l]').forEach(el => el.insertAdjacentHTML('afterbegin', ICON[el.dataset.iconL] || ''));

/* ---------------- Collapsible cards ---------------- */
const DEFAULT_COLLAPSED = new Set(['cBrief', 'aiReqCard', 'cFacts', 'cKw', 'cFix', 'importCard']);
let collapsed = {};
try { collapsed = JSON.parse(localStorage.getItem('sl-collapsed') || '{}'); } catch {}
$$('.card.collapsible').forEach(card => {
  const h = card.querySelector(':scope > h3');
  h.insertAdjacentHTML('beforeend', `<span class="chev">${ICON.chevron}</span>`);
  const isCollapsed = card.id in collapsed ? !!collapsed[card.id] : DEFAULT_COLLAPSED.has(card.id);
  if (isCollapsed) card.classList.add('collapsed');
  h.addEventListener('click', e => {
    if (e.target.closest('button')) return;
    card.classList.toggle('collapsed');
    collapsed[card.id] = card.classList.contains('collapsed');
    try { localStorage.setItem('sl-collapsed', JSON.stringify(collapsed)); } catch {}
  });
});

/* ---------------- Tabs & Profile sub-nav ---------------- */
function showProfileView(name) {
  const valid = ['resumes', 'details', 'settings', 'data'].includes(name) ? name : 'resumes';
  $$('.prof-subnav button[data-pview]').forEach(b => {
    const active = b.dataset.pview === valid;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
  $$('[data-pview-panel]').forEach(p => (p.hidden = p.dataset.pviewPanel !== valid));
  try { sessionStorage.setItem('sl-pview', valid); } catch {}
  if (valid === 'data' && typeof renderStorage === 'function') renderStorage();
}
$$('.prof-subnav button[data-pview]').forEach(b => b.addEventListener('click', () => showProfileView(b.dataset.pview)));
try {
  const savedPv = sessionStorage.getItem('sl-pview');
  if (savedPv) showProfileView(savedPv);
} catch {}

function showTab(name) {
  $$('.seg button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $$('main > section').forEach(s => (s.hidden = s.id !== `tab-${name}`));
  if (name === 'apply') { autoLetter(); refreshForm(); refreshQueue(); }
  if (name === 'agent') refreshAgent();
  if (name === 'tracker') renderTracker();
  if (name === 'profile') {
    if (!S.resume?.text) showProfileView('resumes');
    renderProfileHero();
  }
}
$$('.seg button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
document.addEventListener('click', e => {
  const g = e.target.closest('[data-goto]');
  if (g) {
    showTab(g.dataset.goto);
    if (g.dataset.goto === 'profile' && g.dataset.pview) showProfileView(g.dataset.pview);
  }
  const c = e.target.closest('[data-copy]'); if (c) navigator.clipboard.writeText($('#' + c.dataset.copy).value).then(() => toast('Copied'));
});

const prof = () => effectiveProfile(S.resume, S.profile, S.profileData);
const tone = s => (s >= 75 ? ['var(--good)', 'var(--good-soft)'] : s >= 55 ? ['var(--warn)', 'var(--warn-soft)'] : ['var(--bad)', 'var(--bad-soft)']);
const aiOn = () => aiState === 'available';

/* ---------------- AI status ---------------- */
async function refreshAI() {
  if (S.settings.useAI) {
    aiEngine = await getActiveAIEngine();
    aiState = aiEngine?.state || 'unsupported';
  } else {
    aiEngine = null;
    aiState = 'unsupported';
  }
  const pill = $('#aiPill');
  const isLocal = aiEngine?.provider === 'local' && aiOn();
  const hasCua = !!aiEngine?.cua?.available;
  if (hasCua && aiEngine.provider === 'chrome' && aiOn()) {
    pill.className = 'pill on';
    $('.t', pill).textContent = `Nano + ${aiEngine.cua.label || 'Vision'}`;
    pill.title = `Chrome Gemini Nano (text) + ${aiEngine.cua.model} (Visual Computer-Use at ${aiEngine.cua.baseUrl})`;
  } else if (hasCua && aiEngine.provider !== 'local' && !aiOn()) {
    pill.className = 'pill on';
    $('.t', pill).textContent = aiEngine.cua.label || 'Vision';
    pill.title = `Local Visual Computer-Use ready: ${aiEngine.cua.model} (${aiEngine.cua.baseUrl})`;
  } else {
    pill.className = 'pill' + (aiOn() ? ' on' : aiState === 'downloadable' ? ' dl' : '');
    $('.t', pill).textContent = !S.settings.useAI ? 'AI off' : isLocal ? (aiEngine.label || 'Local AI') : aiOn() ? 'AI ready' : aiState === 'downloadable' ? 'Enable AI' : aiState === 'downloading' ? 'Downloading AI…' : 'No AI';
    pill.title = isLocal ? `Local AI ready: ${aiEngine.model} (${aiEngine.baseUrl})` : (AI_LABEL[aiState] || '');
  }
  $('#aiSetup').textContent = aiSetupHelp();
  const canAI = aiOn() || aiState === 'downloadable';
  $('#aiRow').hidden = !canAI;
  $('#aiInsightsBtn').lastChild.textContent = aiOn() ? ' Generate AI insights' : ' Enable AI to get insights';
  $('#clAiBtn').hidden = $('#qBtn').hidden = !aiOn();
  updateSmartStepBtn();
  updateAgentModelStatus();
  if (match) runBrief().finally(runAIRequirements);
}
function aiSetupHelp() {
  if (!S.settings.useAI) return 'Off. Matching is rule-based and works fully without AI.';
  if (aiEngine?.provider === 'local' && aiOn()) {
    return `Local AI active: ${aiEngine.model} at ${aiEngine.baseUrl}. 100% private on your machine — powers tailoring, insights, cover letters, inline drafts, and Smart Fill & Next.`;
  }
  if (aiOn()) {
    if (aiEngine?.cua?.available) {
      return `Chrome Gemini Nano handles text & writing; ${aiEngine.cua.model} at ${aiEngine.cua.baseUrl} powers Visual Step Computer-Use.`;
    }
    return 'Chrome’s built-in AI (Gemini Nano) is ready: insights, resume parsing, job summaries, rewrites, proofreading and cover letters. It runs on this device and is free.';
  }
  if (aiEngine?.cua?.available) {
    const cuaNote = `Local Visual Computer-Use active: ${aiEngine.cua.model} at ${aiEngine.cua.baseUrl} powers Visual Step.`;
    if (aiState === 'downloadable' || aiState === 'downloading') {
      return `${cuaNote} Click “Enable AI” at the top to also download Chrome’s built-in Gemini Nano for text & writing.`;
    }
    return `${cuaNote} Matching, tailoring and autofill also work without Chrome’s built-in AI.`;
  }
  if (aiState === 'downloadable' || aiState === 'downloading') return 'Click “Enable AI” at the top to let Chrome download its built-in model (Gemini Nano, about 4 GB, once; needs 22 GB free disk). Nothing downloads until you confirm.';
  return 'Chrome’s built-in AI isn’t available here (desktop Chrome 138+ with enough memory). Everything else works without it.';
}
/** Ask before Chrome downloads Gemini Nano (about 4 GB, once, shared by every site and extension). */
async function confirmDownload() {
  const dlg = $('#aiDlDlg');
  dlg.showModal();
  return new Promise(r => dlg.addEventListener('close', () => r(dlg.returnValue === 'yes'), { once: true }));
}
async function enableAI() {
  if (aiState !== 'downloadable') return false;
  if (!(await confirmDownload())) return false;
  const t = $('#aiPill .t');
  try { await downloadModel(p => (t.textContent = `Downloading ${Math.round(p * 100)}%`)); toast('AI is ready'); }
  catch (e) { toast('Download failed: ' + e.message, 4000); }
  await refreshAI();
  return aiOn();
}
$('#aiPill').addEventListener('click', enableAI);

/* ---------------- Scanning ---------------- */
async function activeTab() { const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return t; }

// Automatic scans are as strict as the on-page card; pressing Re-scan also accepts weaker matches.
async function scan(manual = false) {
  const t = await activeTab();
  currentTabId = t?.id;
  if (!S.resume?.text) { showState('needResume'); }
  if (!t || !/^https?:/.test(t.url || '')) return setNoJob();
  const btns = [$('#scanBtn'), $('#scanBtn2')];
  btns.forEach(b => b.disabled = true);
  $('#tab-match')?.classList.add('scanning');
  try {
    // Same frames the on-page card looks at: the page itself, then embedded job boards (confident only).
    const frames = await chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['content/job-meta.js', 'content/extract.js'] });
    const top = frames.find(f => f.frameId === 0)?.result;
    const result = top?.ok && (top.confident || manual) ? top : frames.map(f => f.result).find(r => r?.ok && r.confident);
    if (!result?.ok) return setNoJob();
    const own = isOwnContent(result, S.resume?.text, S.profile);
    if (own) return setNoJob(own === 'portfolio' ? 'This is your own portfolio, so there is no job to score here.' : own === 'profile' ? 'This is your own profile page, so there is no job to score here.' : 'This page looks like your own resume, so there is no job to score here.');
    setJob(result);
    // Same AI refinement the on-page card gets (weak title / company / location only), so both show the same job.
    chrome.runtime.sendMessage({ type: 'refine-job', job: result }).then(r => {
      const j = r?.job;
      if (!j || job !== result) return; // a newer scan replaced this job
      if (j.title !== result.title || j.company !== result.company || j.location !== result.location) setJob(j);
    }).catch(() => {});
  } catch (e) { setNoJob(`This page can’t be read (${e.message}).`); }
  finally {
    $('#tab-match')?.classList.remove('scanning');
    btns.forEach(b => b.disabled = false);
  }
}

function showState(which) {
  $('#needResume').hidden = which !== 'needResume';
  $('#noJob').hidden = which !== 'noJob';
  $('#jobHead').hidden = !(which === 'job' || which === 'needResume') || !job;
  $('#result').hidden = which !== 'job';
}

const NO_JOB_MSG = $('#noJobMsg').textContent;
function setNoJob(msg) {
  job = jobA = match = null;
  $('#noJobMsg').textContent = msg || NO_JOB_MSG;
  showState(S.resume?.text ? 'noJob' : 'needResume');
}

function setJob(j) {
  job = j;
  jobA = analyzeJob(j);
  $('#aiCard').hidden = true; $('#aiInsights').innerHTML = '';
  $('#aiFollowup').hidden = true; $('#aiCustomPrompt').value = '';
  if (aiOn()) $('#aiInsightsBtn').lastChild.textContent = ' Generate AI insights';
  $('#jobTitle').textContent = j.title || 'Untitled role';
  $('#jobMeta').textContent = [j.company, j.location].filter(Boolean).join(' · ') || new URL(j.url, 'https://x').hostname;
  $('#jobSrc').textContent = `via ${j.source || 'page'}`;
  save({ currentJob: j });
  rescore();
}

let matchedResumeLabel = '';
function rescore() {
  if (!jobA) return;
  const pool = allResumes(S.resume, S.resumes);
  if (!pool.length) { showState('needResume'); return; }
  const savedTailored = job?.url ? S.tailored?.[job.url] : null;
  matchedResumeLabel = '';
  if (savedTailored) {
    const resumeDoc = { text: modelToText(savedTailored), sections: modelSections(savedTailored), profile: prof() };
    match = matchJob(jobA, resumeDoc);
  } else {
    const picked = pickBestResume(jobA, S.resume, S.resumes, S.profile, S.profileData, false);
    match = picked.result;
    if (pool.length > 1) matchedResumeLabel = picked.best.label;
  }
  showState('job');
  renderMatch();
  renderTrackRow();
  addHistory({ url: job.url, title: job.title, company: job.company, score: match.score, resumeLabel: matchedResumeLabel }).then(() => { renderHistory(); maybeShowFeedbackPrompt(); });
  runBrief().finally(runAIRequirements);
  if (!$('#tab-apply').hidden) autoLetter();
  maybePending();
}

/* ---------------- Rendering ---------------- */
const pct = v => (v == null ? '–' : Math.round(v * 100));
const STATUS = { matched: 'check', implied: 'implied', related: 'partial', missing: 'x' };

const RING_C = 2 * Math.PI * 28;
const ringColor = s => (s >= 75 ? '#10b981' : s >= 55 ? '#f59e0b' : '#f43f5e');

function renderMatch() {
  const m = match;
  const [fg, bg] = tone(m.score);
  $('#scoreNum').textContent = m.score;
  const v = $('#verdict'); v.textContent = m.verdict; v.style.color = fg; v.style.background = bg;
  const must = m.skills.filter(s => s.importance === 'must' && !s.generic);
  const mustHave = must.filter(s => s.status === 'matched' || s.status === 'implied').length;
  const y = m.years;
  $('#scoreSub').textContent = [matchedResumeLabel ? `Resume: ${matchedResumeLabel}` : '', must.length ? `${mustHave} of ${must.length} must-haves` : '', y.required != null ? `${y.candidate} of ${y.required}+ yrs` : ''].filter(Boolean).join(' · ') || 'Based on skills and keywords';

  const ring = $('#scoreRing');
  if (ring) {
    ring.style.stroke = ringColor(m.score);
    ring.style.strokeDasharray = RING_C.toFixed(2);
    ring.style.strokeDashoffset = RING_C.toFixed(2);
    const targetOffset = RING_C * (1 - Math.max(0, Math.min(100, m.score)) / 100);
    requestAnimationFrame(() => requestAnimationFrame(() => (ring.style.strokeDashoffset = targetOffset.toFixed(2))));
  }

  const gaps = m.skills
    .filter(s => s.status === 'missing' && (s.importance === 'must' || s.importance === 'important') && !s.generic)
    .sort((a, b) => (a.importance === 'must' ? 0 : 1) - (b.importance === 'must' ? 0 : 1))
    .slice(0, 5);
  const qg = $('#quickGaps');
  if (qg) {
    qg.hidden = !gaps.length;
    qg.innerHTML = gaps.length
      ? `<span class="qg-lbl">Top gaps</span>${gaps.map(s => `<button type="button" class="qg-chip ${s.importance === 'important' ? 'imp' : ''}" data-skill="${esc(s.name)}" title="Jump to ${esc(s.name)} in Requirements">${esc(s.name)}</button>`).join('')}`
      : '';
  }

  $('#bars').innerHTML = [['Skills', m.parts.skills], ['Experience', m.parts.experience], ['Keywords', m.parts.keywords], ['Title', m.parts.title], ['Education', m.parts.education]]
    .map(([k, val]) => `<div class="bar ${val == null ? 'na' : ''}"><span>${k}</span><div class="track"><div class="fill" style="width:${val == null ? 0 : pct(val)}%"></div></div><b>${pct(val)}</b></div>`).join('');

  const groups = [['must', 'Must-have'], ['important', 'Important'], ['nice', 'Nice to have']];
  const technical = m.skills.filter(s => !s.generic || s.importance === 'must');
  const have = technical.filter(s => s.status === 'matched' || s.status === 'implied').length;
  $('#reqCount').textContent = technical.length ? `${have}/${technical.length}` : '';
  $('#skillGroups').innerHTML = groups.map(([imp, label]) => {
    const rows = technical.filter(s => s.importance === imp);
    if (!rows.length) return '';
    const n = rows.filter(r => r.status === 'matched' || r.status === 'implied').length;
    const limit = imp === 'nice' ? 5 : 10;
    return `<div class="group"><div class="group-title"><span>${label}</span><span>${n}/${rows.length}</span></div>${rows.map((r, i) => reqRow(r, i >= limit)).join('')}${rows.length > limit ? `<button class="more" data-more>Show ${rows.length - limit} more</button>` : ''}</div>`;
  }).join('') || '<p class="muted small" style="margin:0">No technical skills recognised in this posting — the score leans on keywords and title.</p>';

  const e = m.education, facts = [];
  if (y.required != null) {
    const cls = y.candidate >= y.required ? 'ok' : y.candidate >= y.required * 0.7 ? 'meh' : 'no';
    facts.push(fact(`Experience${y.inferred ? ' <span class="faint">· from title</span>' : ''}`, `${y.required}+ yrs asked · <span class="${cls}">you ${y.candidate}</span>`));
  } else facts.push(fact('Experience', `not stated · you ${y.candidate || 0} yrs`));
  facts.push(fact('Your years from', esc(y.source)));
  if (e.required) facts.push(fact('Degree', `${esc(e.required)}${e.flexible ? ' or equiv.' : ''} · <span class="${e.candidate ? 'ok' : 'no'}">${esc(e.candidate || 'not found')}</span>`));
  if (m.seniority) facts.push(fact('Seniority', esc(m.seniority)));
  $('#facts').innerHTML = facts.join('');

  const found = m.keywords.filter(k => k.found).length;
  $('#kwCount').textContent = m.keywords.length ? `${found}/${m.keywords.length}` : '';
  $('#keywords').innerHTML = m.keywords.length ? m.keywords.map(k => `<span class="chip ${k.found ? 'kw-found' : 'kw-missing'}" title="${k.n}× in the job">${esc(k.word)}</span>`).join('') : '<span class="muted small">No repeated keywords.</span>';
  $('#sugs').innerHTML = m.suggestions.map(s => `<li class="${s.level}">${esc(s.text)}</li>`).join('') || '<li class="tip">Nothing major to fix.</li>';
  updateMatchQueueBtn();
}
const fact = (k, v) => `<div class="fact"><span class="k">${k}</span><span class="v">${v}</span></div>`;

function reqRow(r, hidden) {
  const note = r.status === 'implied' ? `via ${r.via}` : r.status === 'related' ? `you have ${r.via}` : r.status === 'missing' ? 'not in resume' : r.count > 1 ? `${r.count}× in job` : '';
  return `<div class="req ${r.status}" ${hidden ? 'hidden data-extra' : ''} data-skill="${esc(r.name)}">
    <span class="ic">${ICON[STATUS[r.status]]}</span><span class="nm">${esc(r.name)}</span><span class="note">${esc(note)}</span>
    ${r.status === 'missing' ? '<button class="btn ghost small have" title="Add to your skills">I have this</button>' : ''}</div>`;
}

$('#quickGaps')?.addEventListener('click', e => {
  const chip = e.target.closest('.qg-chip[data-skill]'); if (!chip) return;
  const reqCard = $('#cReq');
  if (reqCard?.classList.contains('collapsed')) {
    reqCard.classList.remove('collapsed');
    collapsed.cReq = false;
    try { localStorage.setItem('sl-collapsed', JSON.stringify(collapsed)); } catch {}
  }
  const row = $$('#skillGroups .req').find(el => el.dataset.skill === chip.dataset.skill);
  if (row) {
    if (row.hidden) {
      const g = row.closest('.group');
      $$('[data-extra]', g).forEach(x => (x.hidden = false));
      $('[data-more]', g)?.remove();
    }
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
});

$('#skillGroups').addEventListener('click', async e => {
  if (e.target.closest('[data-more]')) {
    const g = e.target.closest('.group'); $$('[data-extra]', g).forEach(x => (x.hidden = false)); e.target.remove(); return;
  }
  const b = e.target.closest('.have'); if (!b) return;
  addSkill(b.closest('.req').dataset.skill);
  toast(`Added ${b.closest('.req').dataset.skill} — add it to your resume too`);
});

/* AI layer: independent read of the job's requirements, checked against the resume text. */
const briefCache = new Map();
/** Key points of the job (Chrome Summarizer API, or the Prompt API as a fallback). Cached per job. */
/** Key points of the job, on click (Chrome Summarizer API, or the Prompt API as a fallback). Cached per job. */
async function runBrief(force = false) {
  const card = $('#cBrief'), btn = $('#briefBtn'), out = $('#brief');
  if (!aiOn() || !job || !jobA) { card.hidden = true; return; }
  const key = job.url + '|' + jobA.text.length;
  card.hidden = false;
  let r = briefCache.get(key);
  if (!r && !force) { out.innerHTML = '<p class="muted" style="margin:0 0 8px">Key points of this posting: the role, must-haves, level and location.</p>'; btn.hidden = false; $('#briefSrc').textContent = ''; return; }
  btn.hidden = true;
  if (!r) {
    out.innerHTML = '<span class="row muted"><span class="spinner"></span> Summarizing the job…</span>'; $('#briefSrc').textContent = '';
    const t0 = performance.now();
    try { r = await summarizeJob(jobA, { onChunk: t => { if (job?.url + '|' + jobA?.text.length === key) out.innerHTML = md(t); } }); r.ms = Math.round(performance.now() - t0); briefCache.set(key, r); }
    catch (e) { out.innerHTML = `<p class="muted">Couldn’t summarize this job: ${esc(e.message)}</p>`; btn.hidden = false; return; }
    if (job?.url + '|' + jobA?.text.length !== key) return;
  }
  out.innerHTML = md(r.text);
  $('#briefSrc').textContent = `${r.engine === 'summarizer' ? 'Summarizer' : 'AI'} · ${(r.ms / 1000).toFixed(1)}s`;
  $('#briefSrc').title = r.engine === 'summarizer' ? 'Written by Chrome’s built-in Summarizer API' : 'Written by Chrome’s built-in Prompt API';
}
$('#briefBtn').addEventListener('click', () => runBrief(true));

async function runAIRequirements() {
  const card = $('#aiReqCard');
  if (!aiOn() || !job || !jobA || !S.resume?.text) { card.hidden = true; return; }
  card.hidden = false;
  const key = job.url + '|' + jobA.text.length;
  const out = $('#aiReq');
  let data = aiReqCache.get(key);
  if (!data) {
    out.innerHTML = '<span class="row"><span class="spinner"></span> Reading the requirements…</span>';
    $('#aiReqCount').textContent = '';
    try { data = await aiJobRequirements(jobA); aiReqCache.set(key, data); }
    catch (e) { out.textContent = 'AI could not read this job: ' + e.message; return; }
    if (job?.url + '|' + jobA?.text.length !== key) return;
  }
  const text = (S.resume.text + ' ' + (S.profile.extraSkills || '') + ' ' + (S.resume.detected?.aiSkills || []).join(' ')).toLowerCase();
  const inResume = phrase => {
    const sk = findSkills(phrase);
    if (sk.size) return [...sk.keys()].every(n => findSkills(text).has(n) || text.includes(n.toLowerCase()));
    const words = phrase.toLowerCase().split(/[^a-z0-9+#.]+/).filter(w => w.length > 2 && !/^(experience|knowledge|with|and|the|strong|skills?|years?)$/.test(w));
    return words.length > 0 && words.every(w => text.includes(w.replace(/s$/, '')));
  };
  const rows = [...(data.mustHave || []).map(p => ({ p, imp: 'Must-have' })), ...(data.niceToHave || []).map(p => ({ p, imp: 'Nice to have' }))].slice(0, 20);
  const ok = rows.filter(r => inResume(r.p)).length;
  $('#aiReqCount').textContent = rows.length ? `${ok}/${rows.length}` : '';
  out.classList.remove('muted', 'small');
  out.innerHTML = rows.map(r => { const has = inResume(r.p); return `<div class="req ${has ? 'matched' : 'missing'}"><span class="ic">${ICON[has ? 'check' : 'x']}</span><span class="nm">${esc(r.p)}</span><span class="note">${r.imp}</span></div>`; }).join('')
    + `<p class="muted small" style="margin:8px 0 0">${data.minYears ? `AI reads a minimum of ${data.minYears} years. ` : ''}A second opinion from AI — it does not change the score.</p>`;
}

/* ---------------- Job editor ---------------- */
const openEditor = () => {
  $('#jobEditor').hidden = false;
  $('#jeTitle').value = job?.title || ''; $('#jeCompany').value = job?.company || ''; $('#jeDesc').value = job?.description || '';
  $('#jeDesc').focus();
};
$('#editJobBtn').addEventListener('click', openEditor);
$('#pasteBtn').addEventListener('click', openEditor);
$('#jeCancel').addEventListener('click', () => ($('#jobEditor').hidden = true));
$('#jeApply').addEventListener('click', async () => {
  if ($('#jeDesc').value.trim().length < 80) return toast('Paste the full job description');
  const t = await activeTab();
  setJob({ ok: true, url: job?.url || t?.url || 'manual', title: $('#jeTitle').value.trim(), company: $('#jeCompany').value.trim(), description: $('#jeDesc').value, source: 'pasted', location: job?.location || '' });
  $('#jobEditor').hidden = true;
});
$('#scanBtn').addEventListener('click', () => scan(true));
$('#scanBtn2').addEventListener('click', () => scan(true));
async function forceScanPageForm() {
  const t = await activeTab();
  if (!t || !/^https?:/.test(t.url || '')) return toast('Open a webpage first');
  chrome.runtime.sendMessage({ type: 'force-scan-form', tabId: t.id }).catch(() => {});
  await refreshForm();
  toast(formScan?.fields?.length ? `Found ${formScan.fields.length} field${formScan.fields.length === 1 ? '' : 's'} on this page` : 'Scanned this page');
}
$('#forceFormBtn')?.addEventListener('click', () => { showTab('apply'); forceScanPageForm(); });
$('#rescanFormBtn')?.addEventListener('click', () => forceScanPageForm());

let insightsRunning = false;
async function runInsights(customPrompt = '') {
  if (!match || insightsRunning) return;
  if (!aiOn() && !(await enableAI())) return;
  insightsRunning = true;
  const btn = $('#aiInsightsBtn'), rerunBtn = $('#aiRerunBtn'), out = $('#aiInsights');
  busy(btn, true, 'Thinking…');
  if (rerunBtn) busy(rerunBtn, true, 'Thinking…');
  $('#aiCard').hidden = false;
  out.innerHTML = '<span class="muted">Reading the job and your resume…</span>';
  try {
    const savedTailored = job?.url ? S.tailored?.[job.url] : null;
    const resumeText = savedTailored ? modelToText(savedTailored) : S.resume.text;
    await aiInsights({ jobA, resumeText, match, profile: S.profile, userPrompt: customPrompt }, { onChunk: t => (out.innerHTML = md(t)) });
    $('#aiFollowup').hidden = false;
  } catch (e) {
    out.innerHTML = `<p class="muted">AI error: ${esc(e.message)}</p>`;
  } finally {
    busy(btn, false);
    if (rerunBtn) busy(rerunBtn, false);
    if (!$('#aiFollowup').hidden) btn.lastChild.textContent = ' Regenerate insights';
    insightsRunning = false;
  }
}
$('#aiInsightsBtn').addEventListener('click', () => runInsights($('#aiCustomPrompt').value.trim()));
$('#aiRerunBtn').addEventListener('click', () => runInsights($('#aiCustomPrompt').value.trim()));
$('#aiCustomPrompt').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); runInsights($('#aiCustomPrompt').value.trim()); } });

async function openStudio(hash = '') {
  const t = await activeTab();
  chrome.runtime.sendMessage({ type: 'open-studio', tabId: t?.id, hash }).catch(() => {
    chrome.tabs.create({ url: chrome.runtime.getURL('studio/studio.html' + hash) });
  });
}

$('#tailorBtn').addEventListener('click', async () => {
  await save({ currentJob: job });
  openStudio('');
});

/* ---------------- Apply tab ---------------- */
/* ---------------- Apply Queue & Guided Autopilot ---------------- */
let queueRunner = null;
const QUEUE_STATUS_LABEL = { queued: 'Queued', in_progress: 'Active', done: 'Applied', skipped: 'Skipped' };

function updateMatchQueueBtn() {
  const btn = $('#trackQueueBtn');
  if (btn) {
    const id = job?.url ? normQueueUrl(job.url) : '';
    const item = id ? (S.applyQueue || []).find(x => x.id === id) : null;
    const queued = !!item && item.status !== 'skipped';
    btn.textContent = item?.status === 'done' ? '✓ Applied' : queued ? '✓ Queued' : '+ Queue';
    btn.classList.toggle('is-queued', queued);
    btn.disabled = !job?.url;
  }
  const addCur = $('#qAddCurBtn');
  if (addCur) addCur.disabled = !job?.url;
}

async function refreshQueue() {
  const r = await chrome.runtime.sendMessage({ type: 'queue-get' }).catch(() => null);
  if (r && (Array.isArray(r.queue) || r.runner !== undefined)) {
    if (Array.isArray(r.queue)) S.applyQueue = r.queue;
    queueRunner = r.runner || null;
  } else {
    const [{ applyQueue = [] }, { queueRunner: sr = null }] = await Promise.all([
      chrome.storage.local.get('applyQueue').catch(() => ({})),
      chrome.storage.session.get('queueRunner').catch(() => ({})),
    ]);
    S.applyQueue = Array.isArray(applyQueue) ? applyQueue : [];
    queueRunner = sr || null;
  }
  renderQueue();
  updateMatchQueueBtn();
}

function renderQueue() {
  const list = Array.isArray(S.applyQueue) ? S.applyQueue : [];
  const st = queueStats(list);
  const countEl = $('#queueCount');
  if (countEl) countEl.textContent = st.total ? (st.remaining ? `${st.remaining} left` : `${st.done} done`) : '';

  const isRunning = !!queueRunner?.active;
  const runBox = $('#queueRunnerBox');
  if (runBox) {
    runBox.hidden = !isRunning;
    if (isRunning) {
      const curItem = list.find(x => x.id === queueRunner.currentId) || list.find(x => x.status === 'in_progress');
      const total = Math.max(1, queueRunner.total || st.total || 1);
      const finished = st.done + st.skipped;
      const stepNum = Math.min(total, finished + 1);
      const pctVal = Math.round((finished / total) * 100);
      $('#qRunLabel').textContent = `Autopilot · ${stepNum} of ${total}`;
      $('#qRunPct').textContent = `${pctVal}%`;
      $('#qRunBarFill').style.width = `${pctVal}%`;
      $('#qRunJob').textContent = curItem
        ? [curItem.title, curItem.company].filter(Boolean).join(' · ')
        : (queueRunner.currentTitle || 'Opening next job…');
    }
  }

  const startBtn = $('#qStartBtn');
  if (startBtn) {
    startBtn.hidden = isRunning;
    startBtn.disabled = st.remaining === 0;
  }
  const addCur = $('#qAddCurBtn');
  if (addCur) addCur.disabled = !job?.url;
  const clearBtn = $('#qClearDoneBtn');
  if (clearBtn) clearBtn.hidden = (st.done + st.skipped) === 0;

  const listEl = $('#queueList');
  if (!listEl) return;
  if (!list.length) {
    listEl.innerHTML = '<div class="queue-empty muted small">Queue jobs from LinkedIn, Indeed, or Naukri search lists, then run them one-by-one with Guided Autopilot.</div>';
    return;
  }
  listEl.innerHTML = list.map(item => {
    const isAct = item.status === 'in_progress' || (isRunning && item.id === queueRunner?.currentId);
    const scCls = item.score != null ? scoreClass(item.score) : '';
    const status = item.status || 'queued';
    return `<div class="queue-item ${esc(status)}${isAct ? ' active' : ''}" data-qid="${esc(item.id)}">
      <span class="q-sc ${scCls}">${item.score != null ? item.score : '–'}</span>
      <button type="button" class="q-main" data-qopen="${esc(item.url)}" title="Open job in active tab">
        <span class="q-title">${esc(item.title || item.url)}</span>
        ${item.company ? `<span class="q-sub">${esc(item.company)}</span>` : ''}
      </button>
      <span class="q-st ${esc(status)}">${QUEUE_STATUS_LABEL[status] || 'Queued'}</span>
      <button type="button" class="q-del" data-qdel="${esc(item.id)}" title="Remove from queue">×</button>
    </div>`;
  }).join('');
}

async function addCurrentJobToQueue() {
  if (!job?.url) return toast('Open a job posting first');
  const r = await chrome.runtime.sendMessage({
    type: 'queue-add',
    items: [{ url: job.url, title: job.title, company: job.company, score: match?.score ?? null }],
  }).catch(() => null);
  if (r?.queue) S.applyQueue = r.queue;
  else await refreshQueue();
  renderQueue();
  updateMatchQueueBtn();
  toast(r?.added ? 'Added to Apply Queue' : 'Already in Apply Queue');
}

$('#trackQueueBtn')?.addEventListener('click', addCurrentJobToQueue);
$('#qAddCurBtn')?.addEventListener('click', addCurrentJobToQueue);

$('#queueBulkBtn')?.addEventListener('click', async () => {
  const t = await activeTab();
  if (!t || !/^https?:/.test(t.url || '')) return toast('Open a job search page first');
  const btn = $('#queueBulkBtn');
  busy(btn, true, 'Scanning…');
  try {
    const r = await chrome.runtime.sendMessage({ type: 'queue-bulk-from-tab', tabId: t.id, minScore: 75 });
    if (r?.queue) S.applyQueue = r.queue;
    else await refreshQueue();
    renderQueue();
    updateMatchQueueBtn();
    if (r?.added > 0) toast(`Added ${r.added} matching job${r.added === 1 ? '' : 's'} to Apply Queue`);
    else if (r?.error) toast(r.error, 3500);
    else toast('No new 75%+ matching jobs found on this page');
  } catch (e) {
    toast(e.message || 'Could not scan this page', 3500);
  } finally {
    busy(btn, false);
  }
});

$('#qStartBtn')?.addEventListener('click', async () => {
  const t = await activeTab();
  const btn = $('#qStartBtn');
  busy(btn, true, 'Starting…');
  try {
    const r = await chrome.runtime.sendMessage({ type: 'queue-start', tabId: t?.id });
    if (r?.queue) S.applyQueue = r.queue;
    if (r?.runner !== undefined) queueRunner = r.runner;
    await refreshQueue();
    if (r?.ok === false && r?.error) toast(r.error, 3500);
    else if (r?.done) toast('All queued jobs are already done');
    else toast('Autopilot started — opening first job');
  } catch (e) {
    toast(e.message || 'Could not start queue', 3500);
  } finally {
    busy(btn, false);
  }
});

$('#qClearDoneBtn')?.addEventListener('click', async () => {
  const r = await chrome.runtime.sendMessage({ type: 'queue-update', action: 'clear-done' }).catch(() => null);
  if (r?.queue) S.applyQueue = r.queue;
  else await refreshQueue();
  renderQueue();
  updateMatchQueueBtn();
  toast('Cleared finished jobs');
});

async function advanceQueue(outcome) {
  const t = await activeTab();
  const btn = outcome === 'done' ? $('#qNextDone') : $('#qNextSkip');
  busy(btn, true, outcome === 'done' ? 'Advancing…' : 'Skipping…');
  try {
    const r = await chrome.runtime.sendMessage({ type: 'queue-next', skip: outcome === 'skipped', tabId: t?.id });
    if (r?.queue) S.applyQueue = r.queue;
    if (r?.runner !== undefined) queueRunner = r.runner;
    await refreshQueue();
    if (r?.finished) toast(outcome === 'done' ? 'Apply Queue complete! Great work.' : 'Reached the end of your Apply Queue');
  } catch (e) {
    toast(e.message || 'Could not advance queue', 3500);
  } finally {
    busy(btn, false);
  }
}
$('#qNextDone')?.addEventListener('click', () => advanceQueue('done'));
$('#qNextSkip')?.addEventListener('click', () => advanceQueue('skipped'));

$('#qStopBtn')?.addEventListener('click', async () => {
  const r = await chrome.runtime.sendMessage({ type: 'queue-stop' }).catch(() => null);
  if (r?.queue) S.applyQueue = r.queue;
  queueRunner = null;
  await refreshQueue();
  toast('Autopilot paused');
});

$('#queueList')?.addEventListener('click', async e => {
  const del = e.target.closest('[data-qdel]');
  if (del) {
    const r = await chrome.runtime.sendMessage({ type: 'queue-update', action: 'remove', id: del.dataset.qdel }).catch(() => null);
    if (r?.queue) S.applyQueue = r.queue;
    else await refreshQueue();
    renderQueue();
    updateMatchQueueBtn();
    return;
  }
  const open = e.target.closest('[data-qopen]');
  if (!open) return;
  const url = open.dataset.qopen;
  if (!url) return;
  const t = await activeTab();
  if (t?.id != null) await chrome.tabs.update(t.id, { url }).catch(() => chrome.tabs.create({ url }));
  else await chrome.tabs.create({ url });
});

/* ---------------- Apply: form detection, autofill (incl. account creation), page buttons ---------------- */
let formScan = null, afAutoActive = false, lastAutoFillSig = '';
const afSelected = new Map(); // fieldId -> boolean
const afStatus = new Map();   // fieldId -> 'ready' | 'filled' | 'review'
const KIND = {
  signup: ['Create-account form', 'Fills your name and email and creates a strong password, saved here so you can sign in later.', 'Autofill & create password'],
  signin: ['Sign-in form', '', 'Fill saved login'],
  application: ['Application form', 'Review detected fields below, then fill in one click.', 'Autofill selected fields'],
  none: ['No form on this page', 'Open a job application, sign-up or sign-in page (Workday, Greenhouse, Lever…).', 'Autofill this page'],
};
const CTRL_LABEL = { select: 'Dropdown', combobox: 'Dropdown', file: 'File', password: 'Password', checkbox: 'Check', textarea: 'Text', text: '' };

async function refreshForm() {
  if ($('#tab-apply').hidden) return;
  const t = await activeTab();
  if (!t || !/^https?:/.test(t.url || '')) { formScan = { kind: 'none', actions: [], fields: [], steps: [] }; return renderForm(); }
  formScan = await chrome.runtime.sendMessage({ type: 'form-scan', tabId: t.id }).catch(() => ({ kind: 'none', actions: [], fields: [], steps: [] }));
  formScan.tabId = t.id;
  for (const fld of (formScan.fields || [])) {
    if (!afSelected.has(fld.id)) afSelected.set(fld.id, !!fld.checked);
    if (!afStatus.has(fld.id)) afStatus.set(fld.id, fld.status || 'ready');
  }
  renderForm(); renderVault();
  // Auto-fill next page seamlessly when an active autofill session advances to a new step/page!
  const fillableReady = (formScan.fields || []).filter(fld => fld.status === 'ready');
  const stepSig = `${t.url}|${formScan.stepName}|${fillableReady.map(f => f.id).join(',')}`;
  if (afAutoActive && $('#afAutoNext')?.checked && formScan.kind !== 'none' && fillableReady.length > 0 && stepSig !== lastAutoFillSig) {
    lastAutoFillSig = stepSig;
    runPanelAutofill(true);
  }
}

function renderFieldChecklist() {
  const f = formScan || { fields: [], steps: [] };
  const fields = f.fields || [];
  const wrap = $('#afFieldsWrap');
  const bar = $('#afBar');
  const head = $('#jrHead');
  const tl = $('#jrTimeline');
  const nextBtn = $('#jrNextBtn');
  if (f.kind === 'none' && !fields.length) {
    wrap.hidden = true; bar.hidden = true; head.hidden = true; tl.hidden = true; nextBtn.hidden = true;
    return;
  }
  const fillableFields = fields.filter(fld => fld.status !== 'missing');
  const checkedCount = fillableFields.filter(fld => afSelected.get(fld.id) ?? fld.checked).length;
  const filledCount = fields.filter(fld => (afStatus.get(fld.id) || fld.status) === 'filled').length;
  const pctDone = fields.length ? Math.round((filledCount / fields.length) * 100) : (f.kind !== 'none' ? 100 : 0);

  // Jobright-style top progress header + emerald bar
  head.hidden = false;
  bar.hidden = false;
  $('#jrState').textContent = pctDone >= 100 && filledCount > 0 ? 'Completed' : filledCount > 0 ? 'In progress' : 'Ready';
  $('#jrPct').textContent = `${pctDone}%`;
  $('#afBarFill').style.width = `${pctDone}%`;

  // Jobright-style visual step timeline (prior completed steps + current step with emerald left guide)
  const prevSteps = (f.steps || []).filter(s => s.label && s.label.toLowerCase() !== (f.stepName || '').toLowerCase());
  const curStepDone = fields.length > 0 && filledCount === fields.length;
  const stepHtml = prevSteps.map(s => `<div class="jr-step"><span class="jr-tick done">✓</span><span>${esc(s.label)}</span></div>`).join('')
    + (f.stepName ? `<div class="jr-step"><span class="jr-tick ${curStepDone ? 'done' : 'pend'}">${curStepDone ? '✓' : '•'}</span><span>${esc(f.stepName)}</span></div>` : '')
    + (fields.length ? `<div class="jr-sub">${fields.map(fld => {
      const done = (afStatus.get(fld.id) || fld.status) === 'filled';
      const badge = done ? '<span class="mini-ok">✓</span>' : fld.status === 'missing' ? '<span class="muted" style="font-size:10px">Manual</span>' : '';
      return `<div class="jr-sub-item ${done ? 'done' : 'pend'}" data-fid="${esc(fld.id)}" data-frame="${fld.frameId ?? 0}"><span>${esc(fld.label)}</span>${badge}</div>`;
    }).join('')}</div>` : '');
  tl.hidden = !stepHtml;
  tl.innerHTML = stepHtml;

  // Big emerald next-step CTA (e.g. "Create Account ▶" / "Next ▶" / "Apply Now & Autofill ▶")
  const prim = (f.actions || []).find(a => a.primary);
  const applyStart = f.kind === 'none' && prim && /apply|start/i.test(prim.label);
  if (prim && (filledCount > 0 || pctDone >= 100 || applyStart)) {
    nextBtn.hidden = false;
    nextBtn.textContent = applyStart ? `${prim.label} & Autofill ▶` : `${prim.label} ▶`;
    nextBtn.dataset.key = prim.key;
    nextBtn.dataset.frame = String(prim.frameId ?? 0);
    nextBtn.dataset.label = applyStart ? `Click ${prim.label}` : prim.label;
  } else {
    nextBtn.hidden = true;
  }
  $('#autofillBtn').hidden = !!applyStart;

  if (!fields.length) { wrap.hidden = true; return; }
  wrap.hidden = false;
  $('#afCount').textContent = fillableFields.length
    ? `${checkedCount}/${fillableFields.length} ready${fields.length > fillableFields.length ? ` · ${fields.length - fillableFields.length} manual` : ''}`
    : `${fields.length} field${fields.length === 1 ? '' : 's'} detected`;
  $('#afAll').checked = fillableFields.length > 0 && checkedCount === fillableFields.length;
  $('#afAll').indeterminate = checkedCount > 0 && checkedCount < fillableFields.length;

  $('#afFields').innerHTML = fields.map(fld => {
    const isMissing = fld.status === 'missing';
    const on = !isMissing && (afSelected.get(fld.id) ?? fld.checked);
    const st = afStatus.get(fld.id) || fld.status || 'ready';
    const badge = st === 'filled' ? '✓ Filled' : st === 'review' ? '⚠ Review' : st === 'missing' ? 'Manual' : 'Ready';
    const typeTag = CTRL_LABEL[fld.controlType] || '';
    const sub = fld.proposedValue || fld.currentValue || (isMissing ? 'Fill on page or add in Profile' : '');
    return `<div class="af-row" data-fid="${esc(fld.id)}" data-frame="${fld.frameId ?? 0}">
      <input type="checkbox" class="af-box" ${on ? 'checked' : ''} ${isMissing ? 'disabled' : ''} aria-label="Fill ${esc(fld.label)}">
      <div class="af-info" title="Click to highlight this field on the page">
        <div class="af-top"><span class="af-lbl">${esc(fld.label)}</span>${typeTag ? `<span class="af-type">${typeTag}</span>` : ''}</div>
        <div class="af-val">${esc(sub)}</div>
      </div>
      <span class="af-st ${st === 'missing' ? 'ready' : st}">${badge}</span>
    </div>`;
  }).join('');
}

$('#jrTimeline').addEventListener('click', e => {
  const item = e.target.closest('.jr-sub-item[data-fid]'); if (!item || !formScan?.tabId) return;
  chrome.runtime.sendMessage({ type: 'scroll-to-field', tabId: formScan.tabId, id: item.dataset.fid, frameId: +item.dataset.frame }).catch(() => {});
});

$('#jrNextBtn').addEventListener('click', async () => {
  const b = $('#jrNextBtn');
  if (!formScan?.tabId || !b.dataset.key) return;
  afAutoActive = !!$('#afAutoNext')?.checked;
  busy(b, true, `${b.dataset.label || 'Continuing'}…`);
  const r = await chrome.runtime.sendMessage({ type: 'page-action', tabId: formScan.tabId, key: b.dataset.key, frameId: +b.dataset.frame, label: b.dataset.label || '' });
  busy(b, false);
  if (!r?.ok) toast('That button is no longer on the page');
  setTimeout(refreshForm, 1200);
});

function updateSmartStepBtn() {
  const btn = $('#smartStepBtn');
  if (btn) {
    const show = !!(formScan && formScan.kind !== 'none' && aiOn());
    btn.hidden = !show;
    if (!btn.dataset.busy) {
      const label = (aiEngine?.provider === 'local' && aiEngine.label)
        ? `Smart Fill & Next (${aiEngine.label})`
        : 'Smart Fill & Next (AI)';
      if (btn.lastChild && btn.lastChild.nodeType === Node.TEXT_NODE) {
        btn.lastChild.textContent = ' ' + label;
      } else {
        btn.textContent = label;
      }
    }
  }
  const vbtn = $('#visualStepBtn');
  if (vbtn) {
    vbtn.hidden = !aiEngine?.cua?.available;
    if (!vbtn.dataset.busy) {
      const vLabel = `Visual Step (${aiEngine?.cua?.label || 'Vision'})`;
      if (vbtn.lastChild && vbtn.lastChild.nodeType === Node.TEXT_NODE) {
        vbtn.lastChild.textContent = ' ' + vLabel;
      } else {
        vbtn.textContent = vLabel;
      }
    }
  }
}

function renderForm() {
  const f = formScan || { kind: 'none', actions: [], fields: [] };
  const [title, hint, btn] = KIND[f.kind] || KIND.none;
  const offerSignup = f.kind === 'signin' && !f.account && !!f.signupAction;
  $('#formKind').className = 'form-kind ' + (offerSignup ? 'signup' : f.kind);
  $('#formKindText').textContent = offerSignup
    ? 'No saved account yet'
    : title + (f.kind === 'application' && f.empty ? ` · ${f.empty} empty field${f.empty === 1 ? '' : 's'}` : '');
  $('#formHost').textContent = f.host || '';
  $('#formHint').textContent = offerSignup
    ? `No login saved for this site — click below to open “${f.signupAction.label}” and autofill your details + a strong password.`
    : f.kind === 'signin'
      ? (f.account ? `Uses your saved login (${f.account.email || 'email'}).` : 'No saved login for this site yet — fills your email only.')
      : hint;
  renderFieldChecklist();
  const showTailorPrompt = f.kind === 'application' && f.files > 0 && !f.tailoredResume && !!f.canQuickTailor;
  $('#afTailorPrompt').hidden = !showTailorPrompt && !f._justTailored;
  if (showTailorPrompt) {
    $('#afTailorText').textContent = `Customize your resume for ${f.tailorJobTitle || 'this role'} right here for a higher match, or attach your original?`;
    $('#afQuickTailorBtn').hidden = false;
    $('#afPreviewResumeBtn').hidden = true;
  }
  const b = $('#autofillBtn');
  const fields = f.fields || [];
  const selCount = fields.filter(fld => afSelected.get(fld.id) ?? fld.checked).length;
  b.lastChild.textContent = ' ' + (offerSignup ? 'Create account & autofill' : f.kind === 'application' && fields.length ? `Autofill ${selCount} field${selCount === 1 ? '' : 's'}` : btn);
  b.disabled = !offerSignup && (f.kind === 'none' || (fields.length > 0 && selCount === 0));
  updateSmartStepBtn();
  const acts = f.actions || [];
  $('#pageActionsWrap').hidden = !acts.length;
  $('#pageActions').innerHTML = acts.slice(0, 6).map((a, i) => `<button class="btn small ${a.primary && i === acts.findIndex(x => x.primary) ? 'primary' : ''}" data-key="${esc(a.key)}" data-frame="${a.frameId}">${esc(a.label)}</button>`).join('');
}

$('#afQuickTailorBtn').addEventListener('click', async () => {
  const t = await activeTab();
  if (!t) return;
  const btn = $('#afQuickTailorBtn');
  busy(btn, true, 'Tailoring…');
  try {
    const r = await chrome.runtime.sendMessage({ type: 'quick-tailor', tabId: t.id });
    if (!r?.ok) throw new Error(r?.error || 'Could not tailor resume');
    $('#afTailorText').textContent = `Tailored ${r.before}% → ${r.after}% (${r.fileName}). Ready to auto-attach!`;
    btn.hidden = true;
    $('#afPreviewResumeBtn').hidden = false;
    if (formScan) formScan._justTailored = true;
    await refreshForm();
    $('#afTailorPrompt').hidden = false;
    toast(`Tailored ${r.before}% → ${r.after}% · ready to attach`, 3200);
  } catch (e) {
    toast(e.message || 'Could not tailor resume', 3200);
  } finally {
    busy(btn, false);
  }
});
$('#afPreviewResumeBtn').addEventListener('click', () => {
  openStudio('');
});

$('#afAll').addEventListener('change', e => {
  const on = e.target.checked;
  for (const fld of (formScan?.fields || [])) afSelected.set(fld.id, on);
  renderForm();
});
$('#afOverwrite').addEventListener('change', () => {
  if ($('#afOverwrite').checked) {
    for (const fld of (formScan?.fields || [])) afSelected.set(fld.id, true);
    renderForm();
  }
});
$('#afFields').addEventListener('change', e => {
  const row = e.target.closest('.af-row'); if (!row || !e.target.classList.contains('af-box')) return;
  afSelected.set(row.dataset.fid, e.target.checked);
  renderForm();
});
$('#afFields').addEventListener('click', e => {
  const info = e.target.closest('.af-info'); if (!info || !formScan?.tabId) return;
  const row = info.closest('.af-row');
  chrome.runtime.sendMessage({ type: 'scroll-to-field', tabId: formScan.tabId, id: row.dataset.fid, frameId: +row.dataset.frame }).catch(() => {});
});

let afFilling = false;
async function runPanelAutofill(isAuto = false) {
  if (afFilling) return;
  const t = await activeTab();
  if (!t || !/^https?:/.test(t.url || '')) return isAuto ? null : toast('Open an application form first');
  if (!isAuto && !S.profile.email) toast('Tip: add your email in Profile so it can be filled', 3000);
  afFilling = true;
  if (!isAuto) afAutoActive = !!$('#afAutoNext')?.checked;
  const btn = $('#autofillBtn');
  const note = $('#autofillStatus');
  const offerSignup = !isAuto && formScan?.kind === 'signin' && !formScan?.account && !!formScan?.signupAction;

  if (offerSignup) {
    busy(btn, true, `Opening ${formScan.signupAction.label}…`);
    try {
      await chrome.runtime.sendMessage({ type: 'page-action', tabId: t.id, key: formScan.signupAction.key, frameId: formScan.signupAction.frameId ?? 0, label: formScan.signupAction.label });
      // Wait for the sign-up form to appear (SPA or page redirect) and auto-fill it automatically.
      let ready = false;
      for (let i = 0; i < 12; i++) {
        await new Promise(r => setTimeout(r, 500));
        const sc = await chrome.runtime.sendMessage({ type: 'form-scan', tabId: t.id }).catch(() => null);
        if (sc?.kind === 'signup') { formScan = { ...sc, tabId: t.id }; ready = true; break; }
      }
      if (!ready) {
        note.textContent = `Clicked “${formScan.signupAction.label}”. Once the sign-up form loads, click Autofill.`;
        note.hidden = false;
        busy(btn, false);
        afFilling = false;
        return refreshForm();
      }
      busy(btn, true, 'Filling sign-up form…');
    } catch (e) {
      note.textContent = e.message || 'Could not open sign-up form';
      note.hidden = false;
      busy(btn, false);
      afFilling = false;
      return refreshForm();
    }
  } else {
    busy(btn, true, isAuto ? 'Auto-filling next step…' : 'Filling…');
  }

  const fields = formScan?.fields || [];
  const selectedIds = !offerSignup && !isAuto && fields.length
    ? fields.filter(fld => fld.status !== 'missing' && (afSelected.get(fld.id) ?? fld.checked)).map(fld => fld.id)
    : null;
  const overwrite = !isAuto && $('#afOverwrite').checked;
  try {
    const r = await chrome.runtime.sendMessage({ type: 'autofill', tabId: t.id, selectedIds, overwrite });
    if (r?.error) throw new Error(r.error);
    for (const rf of (r.fields || [])) {
      if (rf.id) afStatus.set(rf.id, rf.status || 'filled');
    }
    const reviewCount = (r.fields || []).filter(rf => rf.status === 'review').length;
    const bits = [];
    if (r.filled) bits.push(`${r.filled} field${r.filled === 1 ? '' : 's'} filled`);
    if (r.passwordFilled) bits.push(r.generated ? 'strong password created and saved below' : 'saved password filled');
    if (r.attached) bits.push(r.tailoredAttached ? `attached ${r.resumeName}` : 'resume attached');
    if (r.photo) bits.push('photo attached');
    if (reviewCount) bits.push(`${reviewCount} dropdown${reviewCount === 1 ? '' : 's'} need review`);
    let html = esc(bits.length ? bits.join(' · ') : 'Nothing new to fill — the fields already have values') + '.';
    if (r.terms) html += ' <b>Tick the terms/consent checkbox on the page yourself.</b>';
    const prim = r.actions?.find(a => a.primary);
    if (prim && (r.filled || r.passwordFilled)) html += ` Ready — press <b style="color:inherit">${esc(prim.label)} ▶</b> below.`;
    note.innerHTML = html; note.hidden = false;
  } catch (e) { note.textContent = e.message || 'Can’t access this page'; note.hidden = false; }
  busy(btn, false);
  afFilling = false;
  renderFieldChecklist();
  refreshForm();
}
$('#autofillBtn').addEventListener('click', () => runPanelAutofill(false));
$('#smartStepBtn')?.addEventListener('click', async () => {
  if (afFilling) return;
  const t = await activeTab();
  if (!t || !/^https?:/.test(t.url || '')) return toast('Open an application form first');
  afFilling = true;
  const btn = $('#smartStepBtn');
  const note = $('#autofillStatus');
  busy(btn, true, 'Smart filling…');
  let didAdvance = false;
  try {
    const r = await chrome.runtime.sendMessage({ type: 'smart-step', tabId: t.id });
    if (!r || r.ok === false || r.error) throw new Error(r?.error || 'Smart Fill failed');
    const filledCount = r.filled ?? r.fill?.filled ?? 0;
    const aiMappedCount = r.aiMapped ?? r.aiFilled ?? r.aiCount ?? 0;
    const attached = r.attached ?? r.fill?.attached ?? 0;
    const fieldsList = r.fields || r.fill?.fields || [];
    for (const rf of fieldsList) {
      if (rf.id) afStatus.set(rf.id, rf.status || 'filled');
    }
    const bits = [];
    if (filledCount) bits.push(`${filledCount} field${filledCount === 1 ? '' : 's'} filled`);
    if (aiMappedCount) bits.push(`${aiMappedCount} AI-mapped`);
    if (attached) bits.push('resume attached');
    let html = esc(bits.length ? bits.join(' · ') : (r.message || 'Checked page fields')) + '.';
    if (r.advanced) {
      didAdvance = true;
      const actLabel = r.clickedLabel || r.nextAction?.label || r.actionLabel || 'Next';
      html += ` Advanced via <b style="color:inherit">${esc(actLabel)}</b>.`;
    } else if (r.readyToSubmit || r.pausedAtSubmit || r.isSubmit || r.submitAction) {
      const subLabel = r.submitLabel || r.submitAction?.label || 'Submit';
      html += ` <b>Paused at final ${esc(subLabel)} — review and submit when ready.</b>`;
    } else if (r.terms) {
      html += ' <b>Tick the terms/consent checkbox on the page yourself.</b>';
    }
    note.innerHTML = html;
    note.hidden = false;
  } catch (e) {
    note.textContent = e.message || 'Smart Fill failed';
    note.hidden = false;
  } finally {
    busy(btn, false);
    afFilling = false;
    updateSmartStepBtn();
    renderFieldChecklist();
    if (didAdvance) setTimeout(refreshForm, 1200);
    else refreshForm();
  }
});
let visualHistory = [], visualHistoryUrl = '';
$('#visualStepBtn')?.addEventListener('click', async () => {
  if (afFilling) return;
  const t = await activeTab();
  if (!t || !/^https?:/.test(t.url || '')) return toast('Open a job portal page first');
  if (t.url !== visualHistoryUrl) {
    visualHistory = [];
    visualHistoryUrl = t.url || '';
  }
  afFilling = true;
  const btn = $('#visualStepBtn');
  const note = $('#autofillStatus');
  busy(btn, true, 'Looking at page…');
  try {
    const r = await chrome.runtime.sendMessage({ type: 'visual-step', tabId: t.id, history: visualHistory.slice(-6) });
    if (!r || r.ok === false || r.error) throw new Error(r?.error || 'Visual Step failed');
    note.hidden = false;
    if (r.pausedForSubmit || r.action === 'pause_for_user') {
      note.textContent = `⏸ ${r.reason || 'Paused for your review.'}`;
    } else if (r.action === 'done') {
      note.textContent = `✓ ${r.reason || 'Visual step completed.'}`;
    } else {
      note.textContent = `👁 ${r.action}${r.target ? ` “${r.target}”` : ''}${r.thought ? ` — ${r.thought.slice(0, 110)}` : ''}`;
      const summary = `${r.action}${r.target ? ` "${r.target}"` : ''}${r.value ? ` = "${String(r.value).slice(0, 40)}"` : ''}`;
      visualHistory.push(summary);
      if (visualHistory.length > 12) visualHistory = visualHistory.slice(-12);
      setTimeout(() => refreshForm(), 700);
    }
  } catch (e) {
    note.textContent = e.message || 'Visual Step failed';
    note.hidden = false;
  } finally {
    busy(btn, false);
    afFilling = false;
    updateSmartStepBtn();
  }
});
$('#pageActions').addEventListener('click', async e => {
  const b = e.target.closest('button[data-key]'); if (!b || !formScan?.tabId) return;
  afAutoActive = !!$('#afAutoNext')?.checked;
  const r = await chrome.runtime.sendMessage({ type: 'page-action', tabId: formScan.tabId, key: b.dataset.key, frameId: +b.dataset.frame, label: b.textContent.trim() });
  if (!r?.ok) toast('That button is no longer on the page'); else toast(`Clicked “${b.textContent}”`);
  setTimeout(refreshForm, 1200);
});

/* Saved logins created by Shortlist (per site) */
async function renderVault() {
  const host = formScan?.host;
  const { accounts = {} } = await chrome.storage.local.get('accounts');
  const acc = host && accounts[host];
  $('#vaultCard').hidden = !acc;
  if (!acc) return;
  $('#vaultHost').textContent = host;
  $('#vEmail').textContent = acc.email || '—';
  $('#vPass').textContent = '••••••••••••'; $('#vShow').textContent = 'Show';
  $('#vWhen').textContent = acc.at ? 'on ' + new Date(acc.at).toLocaleDateString() : '';
  $('#vaultCard').dataset.host = host;
}
async function vaultAcc() { const { accounts = {} } = await chrome.storage.local.get('accounts'); return accounts[$('#vaultCard').dataset.host]; }
$('#vShow').addEventListener('click', async () => {
  const a = await vaultAcc(); if (!a) return;
  const showing = $('#vShow').textContent === 'Hide';
  $('#vPass').textContent = showing ? '••••••••••••' : a.password; $('#vShow').textContent = showing ? 'Show' : 'Hide';
});
$('#vaultCard').addEventListener('click', async e => {
  const c = e.target.closest('[data-copyv]'); if (!c) return;
  const a = await vaultAcc(); if (!a) return;
  await navigator.clipboard.writeText(a[c.dataset.copyv] || ''); toast('Copied');
});
$('#vForget').addEventListener('click', async () => {
  const host = $('#vaultCard').dataset.host;
  if (!confirm(`Forget the saved login for ${host}? Make sure you have saved the password elsewhere.`)) return;
  const { accounts = {} } = await chrome.storage.local.get('accounts'); delete accounts[host];
  await save({ accounts }); renderVault();
});

$('#qBtn').addEventListener('click', async () => {
  const q = $('#qText').value.trim(); if (!q) return toast('Type the question first');
  if (!S.resume?.text) return toast('Upload your resume first');
  const btn = $('#qBtn'), out = $('#qOut');
  if (!aiOn()) { out.value = `Situation:\nWhat I did:\nResult (numbers):\nWhy it matters for ${jobA?.company || 'this role'}:`; toast('AI unavailable — here is a structure to fill'); return; }
  busy(btn, true, 'Drafting…');
  try { await aiAnswer({ jobA, resumeText: S.resume.text, question: q, profile: S.profile, match }, { onChunk: t => (out.value = toPlainText(t)) }); }
  catch (e) { out.value = 'AI error: ' + e.message; }
  busy(btn, false);
});

/* Cover letter: drafted automatically from the resume for the current job; AI version on demand. */
let letterFor = null, letterEdited = false;
const resumeModel = () => parseResumeModel(S.resume?.rich || S.resume?.text || '', { serif: S.resume?.serif });
function letterFromResume() {
  if (!match) return;
  $('#clOut').value = templateLetter({ profile: S.profile, match, jobA, model: resumeModel() });
  letterFor = job.url; letterEdited = false; saveLetter();
}
function autoLetter() {
  $('#clFor').textContent = job ? [job.title, job.company].filter(Boolean).join(' · ') : '';
  if (match && (letterFor !== job.url) && !letterEdited) letterFromResume();
}
async function saveLetter() {
  if (!job) return;
  const { letters = {} } = await chrome.storage.local.get('letters');
  letters[job.url] = { ...(letters[job.url] || defaultLetterMeta(jobA)), body: $('#clOut').value };
  await save({ letters });
}
$('#clOut').addEventListener('input', debounce(() => { letterEdited = true; saveLetter(); }, 500));
$('#clBtn').addEventListener('click', () => { if (!match) return toast('Open a job first'); letterFromResume(); });
$('#clAiBtn').addEventListener('click', async () => {
  if (!match) return toast('Open a job first');
  const btn = $('#clAiBtn'), out = $('#clOut');
  busy(btn, true, 'Writing…');
  const highlights = relevantEntries(resumeModel(), jobA, ['experience', 'projects']).flatMap(e => e.bullets.slice(0, 2).map(b => (e.company || e.head ? `${e.company || e.head}: ` : '') + b.text)).slice(0, 5);
  try { await aiCoverLetter({ jobA, resumeText: S.resume.text, profile: S.profile, match, highlights }, { onChunk: t => (out.value = t.trim()) }); letterFor = job.url; saveLetter(); }
  catch { letterFromResume(); toast('AI failed — drafted from your resume'); }
  busy(btn, false);
});
$('#clStudio').addEventListener('click', async () => {
  if (!job) return toast('Open a job first');
  await saveLetter(); await save({ currentJob: job });
  openStudio('#letter');
});

async function renderHistory() {
  const { history = [] } = await chrome.storage.local.get('history');
  $('#history').innerHTML = history.slice(0, 20).map(h => `<li><span class="sc ${scoreClass(h.score)}">${h.score}</span><div class="meta"><a href="${esc(h.url)}" target="_blank">${esc(h.title || h.url)}</a><div class="muted small">${esc(h.company || '')}${h.company ? ' · ' : ''}${new Date(h.at).toLocaleDateString()}</div></div></li>`).join('') || '<li class="muted small">Jobs you open appear here.</li>';
}

/* ---------------- Computer-Use Agent tab ---------------- */
function updateAgentModelStatus() {
  const badge = $('#agentModelBadge');
  const hint = $('#agentHint');
  if (!badge || !hint) return;
  const cua = aiEngine?.cua;
  if (cua?.available) {
    const name = cua.label || cua.model || 'Vision ready';
    badge.textContent = name;
    hint.textContent = `Connected to ${name} at ${cua.baseUrl || 'http://127.0.0.1:8080/v1'}. Describe a task below and the agent will navigate, click, and type locally.`;
  } else {
    badge.textContent = 'Offline';
    hint.textContent = 'No local vision server detected. Start mlx_vlm.server on 127.0.0.1:8080 (e.g. Fara1.5-9B) to run local browser tasks.';
  }
}

function agentPresetPrompt(kind) {
  const role = (S.profile?.targetTitle || job?.title || 'Senior Software Engineer').trim();
  const loc = (S.profile?.location || '').trim();
  const company = (job?.company || '').trim();
  if (kind === 'search') {
    return `Go to LinkedIn Jobs, search for "${role}"${loc ? ` in ${loc}` : ''}, and open the best matching job with Easy Apply.`;
  }
  if (kind === 'fill') {
    const roleBit = job?.title ? ` for ${job.title}${company ? ` at ${company}` : ''}` : '';
    return `Fill out this job application form${roleBit} using my profile details and click Next/Continue through each step. Pause before final Submit.`;
  }
  if (kind === 'recruiters') {
    return company
      ? `Go to LinkedIn and find technical recruiters or hiring managers at ${company} hiring for ${role} roles. Open their profiles and pause before sending any invite.`
      : `Go to LinkedIn and search for technical recruiters hiring for ${role} roles. Open their profiles and pause before sending any invite.`;
  }
  return '';
}

$$('.agent-chip[data-agent-preset]').forEach(chip => {
  chip.addEventListener('click', () => {
    const ta = $('#agentPrompt');
    if (!ta || ta.disabled) return;
    ta.value = agentPresetPrompt(chip.dataset.agentPreset);
    ta.focus();
  });
});

function formatAgentTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

function renderAgent(st) {
  const status = st?.status || (st?.running ? 'running' : 'idle');
  const isRunning = status === 'running';
  const isPaused = status === 'paused' || status === 'stopped';
  const isDone = status === 'done' || status === 'completed';
  const isError = status === 'error';
  const steps = Array.isArray(st?.steps) ? st.steps : (Array.isArray(st?.log) ? st.log : []);

  const dot = $('#agentDot');
  if (dot) {
    dot.hidden = !isRunning;
    dot.classList.toggle('pulsing', isRunning);
  }

  const runBtn = $('#agentRunBtn');
  const resumeBtn = $('#agentResumeBtn');
  const stopBtn = $('#agentStopBtn');
  const promptEl = $('#agentPrompt');
  const maxEl = $('#agentMaxSteps');
  if (runBtn) { runBtn.hidden = isRunning; runBtn.disabled = isRunning; }
  if (stopBtn) stopBtn.hidden = !isRunning;
  if (resumeBtn) resumeBtn.hidden = !isPaused;
  if (promptEl) {
    promptEl.disabled = isRunning;
    if (st?.goal && !promptEl.value.trim() && document.activeElement !== promptEl) {
      promptEl.value = st.goal;
    }
  }
  if (maxEl) maxEl.disabled = isRunning;
  $$('.agent-chip').forEach(c => (c.disabled = isRunning));

  const logCard = $('#agentLogCard');
  if (logCard) logCard.hidden = !steps.length && !isRunning && !isPaused && !isDone && !isError;

  const stepCountEl = $('#agentStepCount');
  if (stepCountEl) {
    const cur = st?.step ?? steps.length;
    const max = st?.maxSteps;
    stepCountEl.textContent = max ? `${cur}/${max}` : (steps.length ? `${steps.length} step${steps.length === 1 ? '' : 's'}` : '');
  }

  const banner = $('#agentStatusBanner');
  if (banner) {
    if (isRunning) {
      banner.hidden = false;
      banner.className = 'agent-banner running';
      const label = st?.statusText || st?.reason || 'Looking at the page…';
      banner.innerHTML = `<span class="spinner"></span><span class="ab-txt"><b>Running</b>${st?.model ? ` · ${esc(st.model)}` : ''} — ${esc(label)}</span>`;
    } else if (isPaused) {
      banner.hidden = false;
      banner.className = 'agent-banner paused';
      const msg = st?.reason || 'Paused for your review. Complete any sensitive step on the page, then click Resume.';
      banner.innerHTML = `<span class="ab-ico">⏸</span><span class="ab-txt">${esc(msg)}</span>`;
    } else if (isDone) {
      banner.hidden = false;
      banner.className = 'agent-banner done';
      const msg = st?.reason || 'Goal completed.';
      banner.innerHTML = `<span class="ab-ico">✓</span><span class="ab-txt">${esc(msg)}</span>`;
    } else if (isError) {
      banner.hidden = false;
      banner.className = 'agent-banner error';
      const msg = st?.error || st?.reason || 'Agent stopped with an error.';
      banner.innerHTML = `<span class="ab-ico">✕</span><span class="ab-txt">${esc(msg)}</span>`;
    } else {
      banner.hidden = true;
      banner.className = 'agent-banner';
      banner.innerHTML = '';
    }
  }

  const logEl = $('#agentLog');
  if (logEl) {
    logEl.innerHTML = steps.map((s, idx) => {
      const act = String(s?.action || (s?.error ? 'error' : 'step')).trim();
      const actCls = act.toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const num = s?.step ?? (idx + 1);
      const detail = [
        s?.target ? `“${s.target}”` : '',
        (s?.text || s?.value) ? `= “${String(s.text || s.value).slice(0, 60)}”` : '',
        s?.url ? s.url : '',
      ].filter(Boolean).join(' ');
      const note = s?.error || s?.reason || s?.thought || '';
      const tm = formatAgentTime(s?.at);
      return `<div class="agent-step">
        <div class="agent-step-head">
          <span class="agent-step-num">#${esc(String(num))}</span>
          <span class="agent-act ${esc(actCls)}">${esc(act)}</span>
          ${detail ? `<span class="agent-step-target" title="${esc(detail)}">${esc(detail)}</span>` : ''}
          ${tm ? `<span class="agent-step-time">${esc(tm)}</span>` : ''}
        </div>
        ${note ? `<div class="agent-step-thought">${esc(note)}</div>` : ''}
      </div>`;
    }).join('');
    logEl.scrollTop = logEl.scrollHeight;
  }
}

async function refreshAgent() {
  let st = null;
  const r = await chrome.runtime.sendMessage({ type: 'agent-status' }).catch(() => null);
  if (r && (r.state || r.status || Array.isArray(r.steps))) {
    st = r.state || r;
  } else {
    const res = await chrome.storage.session.get('visualAgent').catch(() => ({}));
    st = res?.visualAgent || null;
  }
  renderAgent(st);
}

async function startAgent() {
  const goal = ($('#agentPrompt')?.value || '').trim();
  if (!goal) {
    toast('Describe what you want the agent to do first');
    $('#agentPrompt')?.focus();
    return;
  }
  const maxSteps = Number($('#agentMaxSteps')?.value) || 15;
  const t = await activeTab();
  const btn = $('#agentRunBtn');
  busy(btn, true, 'Starting…');
  try {
    const r = await chrome.runtime.sendMessage({ type: 'agent-start', tabId: t?.id, goal, maxSteps });
    if (r?.ok === false || r?.error) {
      toast(r.error || 'Could not start agent', 4000);
      if (r?.state) renderAgent(r.state);
    } else if (r?.state) {
      renderAgent(r.state);
    } else {
      await refreshAgent();
    }
  } catch (e) {
    toast(e.message || 'Could not start agent', 4000);
  } finally {
    busy(btn, false);
  }
}

$('#agentRunBtn')?.addEventListener('click', startAgent);
$('#agentPrompt')?.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault();
    startAgent();
  }
});

$('#agentResumeBtn')?.addEventListener('click', async () => {
  const t = await activeTab();
  const btn = $('#agentResumeBtn');
  busy(btn, true, 'Resuming…');
  try {
    const r = await chrome.runtime.sendMessage({ type: 'agent-resume', tabId: t?.id, extraSteps: 10 });
    if (r?.ok === false || r?.error) toast(r.error || 'Could not resume agent', 3500);
    if (r?.state) renderAgent(r.state);
    else await refreshAgent();
  } catch (e) {
    toast(e.message || 'Could not resume agent', 3500);
  } finally {
    busy(btn, false);
  }
});

$('#agentStopBtn')?.addEventListener('click', async () => {
  const btn = $('#agentStopBtn');
  busy(btn, true, 'Stopping…');
  try {
    const r = await chrome.runtime.sendMessage({ type: 'agent-stop' });
    if (r?.state) renderAgent(r.state);
    else await refreshAgent();
    toast('Agent stopped');
  } catch (e) {
    toast(e.message || 'Could not stop agent', 3000);
  } finally {
    busy(btn, false);
  }
});

/* ---------------- Profile: resume (single + multi-resume library up to 12) ---------------- */
const MAX_RESUMES = 12;
const drop = $('#drop');
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) handleFile(f, false); });
$('#fileIn').addEventListener('change', e => { const f = e.target.files[0]; if (f) handleFile(f, false); e.target.value = ''; });
$('#addResumeIn')?.addEventListener('change', async e => {
  const files = [...(e.target.files || [])];
  e.target.value = '';
  for (const f of files) {
    if (allResumes(S.resume, S.resumes).length >= MAX_RESUMES) { toast(`Up to ${MAX_RESUMES} resumes supported`); break; }
    await handleFile(f, true);
  }
});

const setStatus = html => ($('#parseStatus').innerHTML = html);
function suggestResumeLabel(model, fileName) {
  const head = stripRich(model?.headline || '').split(/[|•·,]/)[0].trim();
  if (head && head.length >= 3 && head.length <= 36) return head;
  return String(fileName || 'Resume').replace(/\.\w+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 36) || 'Resume';
}

async function handleFile(file, addNew = false) {
  setStatus('<span class="spinner"></span> Reading your resume…');
  try {
    const r = await extractResumeFile(file);
    if (r.text.length < 100) throw new Error('Almost no text found. If this is a scanned PDF, export a text-based PDF or paste the text below.');
    const fileData = file.size < 6e6 ? await fileToDataURL(file) : null;
    await storeResume(r.rich, { fileName: file.name, fileType: file.type, fileData, detected: {}, pages: r.pages, pageSize: r.pageSize, serif: r.serif }, { addNew });
    prefillProfile(r.rich);
    setStatus('');
    toast(addNew ? `Added "${S.resume.label}" (${S.resumes.length}/${MAX_RESUMES})` : 'Resume updated');
    rescore();
    enhanceWithAI();
  } catch (e) {
    setStatus(esc(e.message));
    $('#resumeTextBox').open = true;
  }
}

async function storeResume(rich, extra = {}, { addNew = false } = {}) {
  const text = stripRich(rich);
  const model = parseResumeModel(rich);
  const pool = allResumes(S.resume, S.resumes).slice();
  const id = (!addNew && S.resume?.id) ? S.resume.id : ('r_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));
  const label = extra.label || (!addNew && S.resume?.label) || suggestResumeLabel(model, extra.fileName || S.resume?.fileName);
  const entry = { ...(addNew ? {} : (S.resume || {})), ...extra, id, label, rich, text, sections: modelSections(model), updatedAt: Date.now() };
  const idx = pool.findIndex(x => x.id === id);
  if (idx >= 0) pool[idx] = entry;
  else pool.push(entry);
  S.resumes = pool.slice(0, MAX_RESUMES);
  S.resume = entry;
  await save({ resume: S.resume, resumes: S.resumes, tailored: {} });
  renderResume();
}

/** AI layer: fill what the rule-based parser could not (years when no dates, extra skills, title). */
async function enhanceWithAI() {
  if (!aiOn() || !S.resume?.text) return;
  setStatus('<span class="spinner"></span> AI is reading your resume…');
  try {
    const r = await aiParseResume(S.resume.text);
    const known = new Set([...findSkills(S.resume.text).keys()].map(n => n.toLowerCase()));
    const aiSkills = [...new Set((r.skills || []).map(s => String(s).trim()).filter(s => s && s.length < 40))]
      .map(s => { const hit = [...findSkills(s).keys()][0]; return hit || s; })
      .filter(s => !known.has(s.toLowerCase())).slice(0, 25);
    S.resume.detected = { aiSkills, aiYears: +r.totalYears || 0, aiTitle: r.currentTitle || '', aiRoles: r.roles || [] };
    await save({ resume: S.resume });
    if (!S.profile.targetTitle && r.currentTitle) { S.profile.targetTitle = r.currentTitle; await save({ profile: S.profile }); fillProfileForm(); }
    setStatus(`<span class="ok">Enhanced with AI</span> · ${aiSkills.length} more skill${aiSkills.length === 1 ? '' : 's'} found`);
    renderResume(); rescore();
  } catch (e) { setStatus(''); }
}

function prefillProfile(rich) {
  const text = stripRich(rich);
  const p = S.profile, model = parseResumeModel(rich);
  p.name ||= model.name;
  p.email ||= text.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0] || '';
  p.phone ||= text.match(/\+?\d[\d\s().-]{8,}\d/)?.[0]?.trim() || '';
  p.linkedin ||= text.match(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[\w\-%]+/i)?.[0] || '';
  p.github ||= text.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[\w\-]+/i)?.[0] || '';
  // Location: only from the header (before the first section), e.g. "Pune, India" — never from skills lists.
  const header = model.contact + ' ' + stripRich(model.headline || '');
  const loc = header.split(/\s*\|\s*/).map(x => x.trim()).find(x => /^[A-Z][a-zA-Z]+(?:\s[A-Z][a-zA-Z]+)?,\s*[A-Z][a-zA-Z]+(?:\s[A-Z][a-zA-Z]+)?$/.test(x) && !findSkills(x).size);
  if (loc) p.location ||= loc;
  // Title and company from the most recent experience entry ("Software Engineer" / "Nuvi Technology").
  const latest = relevantEntries(model, undefined, ['experience'])[0];
  if (!p.targetTitle) p.targetTitle = stripRich(model.headline || '').split(/[|•·,]/)[0].trim().slice(0, 80) || latest?.role || '';
  if (!p.currentCompany && latest?.company) p.currentCompany = latest.company;
  // Portfolio / personal site: any other link or bare domain in the header (e.g. "imrahul.me").
  if (!p.portfolio) {
    const head = rich.split('\n').slice(0, 6).join(' ');
    const urls = [...head.matchAll(/\]\((https?:[^)\s]+)\)/g)].map(m => m[1])
      .concat([...stripRich(head).matchAll(/(?<![@\w.])((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:me|dev|io|com|in|app|net|org|co|xyz|site|tech|page|ai|design|portfolio)(?:\/[\w\-./]*)?)(?![\w@])/gi)].map(m => m[1]));
    const site = urls.find(u => !/linkedin\.com|github\.com|gitlab\.com|mailto:|gmail\.com|outlook\.com|yahoo\.com|leetcode|hackerrank|medium\.com\/@?$/i.test(u));
    if (site) p.portfolio = site.replace(/\/$/, '');
  }
  for (const k of ['linkedin', 'github', 'portfolio']) if (p[k] && !/^https?:/.test(p[k])) p[k] = 'https://' + p[k];
  save({ profile: p });
  fillProfileForm();
}

function renderResume() {
  const pool = allResumes(S.resume, S.resumes);
  const r = S.resume || pool[0] || null;
  $('#drop').hidden = !!r?.text;
  $('#fileRow').hidden = !r?.text;
  $('#detectCard').hidden = $('#skillsCard').hidden = !r?.text;
  $('#resumeCount').textContent = pool.length ? `${pool.length}/${MAX_RESUMES}` : '';
  const addBtn = $('#addResumeBtn');
  if (addBtn) addBtn.hidden = pool.length >= MAX_RESUMES;
  const listEl = $('#resumeList');
  const hintEl = $('#resumeMultiHint');
  if (listEl) {
    listEl.hidden = pool.length <= 1;
    if (hintEl) hintEl.hidden = pool.length === 0;
    if (pool.length > 1) {
      listEl.innerHTML = pool.map(item => {
        const active = item.id === r?.id;
        const words = (item.text || '').split(/\s+/).filter(Boolean).length;
        return `<div class="res-item ${active ? 'active' : ''}" data-rid="${esc(item.id)}">
          <div class="res-main">
            <input type="text" class="res-lbl-in" value="${esc(item.label || item.fileName || 'Resume')}" aria-label="Resume category label" title="Click to rename category">
            <div class="res-sub">${esc(item.fileName || 'Resume')} · ${words} words</div>
          </div>
          ${active ? '<span class="res-pill">Default</span>' : ''}
          <button type="button" class="res-del" data-rdel="${esc(item.id)}" title="Remove this resume">×</button>
        </div>`;
      }).join('');
    }
  }
  if (!r?.text) { renderProfileHero(); return; }
  $('#fileName').textContent = r.fileName || 'Pasted resume';
  const kinds = (r.sections || []).map(s => s.title);
  $('#fileSub').textContent = `${r.text.split(/\s+/).length} words · ${kinds.length ? kinds.join(', ') : 'no sections found'}`;
  if (document.activeElement !== $('#resumeText')) $('#resumeText').value = r.rich || r.text;

  // Experience
  const wt = workText(r.text, r.sections);
  const ranges = experienceRanges(wt).sort((a, b) => b.end - a.end || b.start - a.start);
  const nowM = new Date().getFullYear() * 12 + new Date().getMonth();
  const total = experienceIntervals(wt).reduce((a, [s, e]) => a + (e - s), 0);
  const cy = candidateYears(r.text, r.sections, S.profile.yearsExperience, r.detected?.aiYears, S.profileData?.years);
  $('#yearsTotal').textContent = S.profile.yearsExperience ? `${S.profile.yearsExperience} yrs (override)` : cy.source === 'LinkedIn' ? `${cy.years} yrs · LinkedIn` : total ? fmtMonths(total) : cy.years ? `${cy.years} yrs · ${cy.source}` : '';
  $('#roles').innerHTML = ranges.length ? ranges.slice(0, 8).map(x => `<li><span class="rl" title="${esc(x.label)}">${esc(cleanLabel(x.label) || 'Role')}</span><span class="rd">${fmtMonth(x.start)} – ${x.end >= nowM ? 'Present' : fmtMonth(x.end - 1)} · ${fmtMonths(x.end - x.start)}</span></li>`).join('')
    : `<li class="empty-roles">No date ranges found in your work history.${cy.source === 'LinkedIn' ? ` Using ${cy.years} years from your LinkedIn work history.` : cy.source === 'AI' ? ` AI estimates ${cy.years} years.` : ' Set your years below.'}</li>`;
  $('#yearsOverride').placeholder = total ? `${Math.round(total / 1.2) / 10} detected` : 'e.g. 3';
  $('#yearsOverride').value = S.profile.yearsExperience ?? '';
  renderSkills();
  renderProfileHero();
}
$('#resumeList')?.addEventListener('click', async e => {
  const del = e.target.closest('[data-rdel]');
  if (del) {
    e.stopPropagation();
    const id = del.dataset.rdel;
    S.resumes = allResumes(S.resume, S.resumes).filter(x => x.id !== id);
    if (S.resume?.id === id) S.resume = S.resumes[0] || null;
    await save({ resume: S.resume, resumes: S.resumes });
    renderResume();
    rescore();
    toast('Resume removed');
    return;
  }
  if (e.target.classList?.contains('res-lbl-in')) return;
  const row = e.target.closest('.res-item[data-rid]');
  if (!row) return;
  const picked = allResumes(S.resume, S.resumes).find(x => x.id === row.dataset.rid);
  if (!picked || picked.id === S.resume?.id) return;
  S.resume = picked;
  await save({ resume: S.resume, resumes: S.resumes });
  renderResume();
  rescore();
  toast(`Default resume: ${picked.label}`);
});
$('#resumeList')?.addEventListener('change', async e => {
  if (!e.target.classList?.contains('res-lbl-in')) return;
  const row = e.target.closest('.res-item[data-rid]');
  if (!row) return;
  const label = e.target.value.trim().slice(0, 36) || 'Resume';
  const pool = allResumes(S.resume, S.resumes);
  const item = pool.find(x => x.id === row.dataset.rid);
  if (!item) return;
  item.label = label;
  if (S.resume?.id === item.id) S.resume.label = label;
  S.resumes = pool;
  await save({ resume: S.resume, resumes: S.resumes });
  rescore();
});
const cleanLabel = l => l.replace(/\(?\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s*['’]?\d{2,4}|\d{1,2}[\/.-]\d{4}|\d{4}(?:[\/.-]\d{1,2})?)\s*(?:-|–|—|to|until|till)?\s*(?:present|current|now|ongoing|till date)?\)?/gi, '').replace(/[|·•,–—-]\s*$/g, '').replace(/\s{2,}/g, ' ').trim();

/* ---------------- Profile: skills ---------------- */
const list = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);
function mySkills() {
  const removed = new Set(list(S.profile.removedSkills));
  const det = [...findSkills(S.resume?.text || '').keys()].filter(n => !SKILL_BY_NAME.get(n)?.generic);
  const ai = (S.resume?.detected?.aiSkills || []);
  const added = list(S.profile.extraSkills);
  const out = new Map();
  for (const n of det) out.set(n, 'resume');
  for (const n of ai) if (!out.has(n)) out.set(n, 'ai');
  for (const s of S.profileData?.skills || []) if (!out.has(s.name)) out.set(s.name, s.source || 'import');
  for (const n of added) if (!out.has(n)) out.set(n, 'added');
  return [...out].filter(([n]) => !removed.has(n));
}
function renderSkills() {
  const items = mySkills();
  $('#skillCount').textContent = items.length || '';
  $('#mySkills').innerHTML = items.map(([n, src]) => `<span class="chip" data-skill="${esc(n)}">${esc(n)}${src === 'ai' ? ' <span class="ai">AI</span>' : src === 'github' ? ' <span class="src" title="From GitHub">GH</span>' : src === 'linkedin' ? ' <span class="src" title="From LinkedIn">in</span>' : ''}<button class="x" title="Remove">×</button></span>`).join('') || '<span class="muted small">No skills detected yet.</span>';
  renderProfileHero();
}
async function addSkill(name) {
  name = name.trim(); if (!name) return;
  const canon = SKILLS.find(s => s.name.toLowerCase() === name.toLowerCase())?.name || [...findSkills(name).keys()][0] || name;
  S.profile.removedSkills = list(S.profile.removedSkills).filter(n => n !== canon).join(', ');
  const added = list(S.profile.extraSkills); if (!added.includes(canon)) added.push(canon);
  S.profile.extraSkills = added.join(', ');
  await save({ profile: S.profile });
  renderSkills(); rescore();
}
$('#mySkills').addEventListener('click', async e => {
  const x = e.target.closest('.x'); if (!x) return;
  const n = x.closest('.chip').dataset.skill;
  S.profile.extraSkills = list(S.profile.extraSkills).filter(s => s !== n).join(', ');
  if (S.profileData?.skills?.some(s => s.name === n)) { S.profileData.skills = S.profileData.skills.filter(s => s.name !== n); await save({ profileData: S.profileData }); }
  const rem = list(S.profile.removedSkills); if (!rem.includes(n)) rem.push(n);
  S.profile.removedSkills = rem.join(', ');
  await save({ profile: S.profile });
  renderSkills(); rescore();
});
$('#addSkill').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addSkill(e.target.value); e.target.value = ''; } });
$('#skillList').innerHTML = SKILLS.filter(s => !s.generic).map(s => `<option value="${esc(s.name)}">`).join('');
$('#yearsOverride').addEventListener('input', debounce(async e => {
  S.profile.yearsExperience = e.target.value.trim();
  await save({ profile: S.profile }); renderResume(); rescore();
}, 500));

$('#saveResumeText').addEventListener('click', async () => {
  await storeResume(cleanResumeText($('#resumeText').value), { detected: S.resume?.detected || {}, fileName: S.resume?.fileName });
  toast('Saved'); rescore();
});

/* ---------------- Profile: import from GitHub / LinkedIn (no AI) ---------------- */
let pending = null; // import result waiting for the user's review
const PROFILE_FIELDS = [['name', 'Name'], ['email', 'Email'], ['phone', 'Phone'], ['location', 'Location'], ['targetTitle', 'Title'], ['currentCompany', 'Current company'], ['portfolio', 'Portfolio'], ['github', 'GitHub']];
const dateRange = (s, e) => [s, e || 'Present'].filter(Boolean).join(' – ');

function showPreview(r) {
  pending = r;
  const box = $('#impPreview');
  const have = new Set(mySkills().map(([n]) => n.toLowerCase()));
  const pd = S.profileData || {};
  const isNew = (list, k, x) => !(pd[list] || []).some(y => KEYS[k](y) === KEYS[k](x));
  const fields = PROFILE_FIELDS.filter(([k]) => r.profile?.[k] && !S.profile[k]);
  const skills = (r.skills || []).filter(s => !have.has(s.name.toLowerCase()));
  const work = (r.work || []).filter(w => isNew('work', 'work', w));
  const edu = (r.education || []).filter(e => isNew('education', 'education', e));
  const certs = (r.certifications || []).filter(c => isNew('certifications', 'certifications', c));
  const projects = (r.projects || []).filter(p => isNew('projects', 'projects', p));
  const item = (group, i, title, sub, checked = true) => `<label class="imp-item"><input type="checkbox" data-g="${group}" data-i="${i}" ${checked ? 'checked' : ''}><div><div>${esc(title)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div></label>`;
  let html = `<div class="st-src"><b>${r.source === 'github' ? `GitHub · @${esc(r.username)}` : 'LinkedIn export'}</b>${r.stats ? ` · ${r.stats.repos} public repos` : ''}${r.years ? ` · ${r.years} yrs of work history` : ''}. Choose what to add:</div>`;
  if (fields.length) html += `<h4>Fill empty profile fields</h4>` + fields.map(([k, label]) => item('field', k, `${label}: ${r.profile[k]}`)).join('');
  if (skills.length) html += `<h4>Skills (${skills.length})</h4>` + skills.map((s, i) => item('skill', i, s.name, s.why)).join('');
  if (work.length) html += `<h4>Work history (${work.length})</h4>` + work.map((w, i) => item('work', i, `${w.title} · ${w.company}`, dateRange(w.start, w.end))).join('');
  if (edu.length) html += `<h4>Education (${edu.length})</h4>` + edu.map((e, i) => item('edu', i, e.school, [e.degree, dateRange(e.start, e.end)].filter(Boolean).join(' · '))).join('');
  if (certs.length) html += `<h4>Certifications (${certs.length})</h4>` + certs.map((c, i) => item('cert', i, c.name, c.authority)).join('');
  if (projects.length) html += `<h4>Projects (${projects.length})</h4>` + projects.map((p, i) => item('proj', i, p.name, [p.language, p.stars ? `★ ${p.stars}` : '', p.description].filter(Boolean).join(' · '), i < 6)).join('');
  if (!fields.length && !skills.length && !work.length && !edu.length && !certs.length && !projects.length) html += '<p class="muted small" style="margin:0">Nothing new — your profile already has all of this.</p>';
  else html += `<div class="row" style="margin-top:10px"><button class="btn small primary" id="impApply">Add selected</button><button class="btn small ghost" id="impCancel">Cancel</button></div>`;
  pending.view = { fields, skills, work, edu, certs, projects };
  box.innerHTML = html; box.hidden = false;
  box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

$('#impPreview').addEventListener('click', async e => {
  if (e.target.id === 'impCancel') { pending = null; $('#impPreview').hidden = true; return; }
  if (e.target.id !== 'impApply' || !pending) return;
  const pick = g => $$(`#impPreview input[data-g="${g}"]:checked`).map(cb => cb.dataset.i);
  const v = pending.view;
  for (const k of pick('field')) S.profile[k] = pending.profile[k];
  const pd = S.profileData = { work: [], education: [], certifications: [], projects: [], skills: [], sources: {}, ...(S.profileData || {}) };
  pd.skills = mergeList(pd.skills, pick('skill').map(i => ({ ...v.skills[i], source: pending.source })), s => KEYS.skills(s.name));
  pd.work = mergeList(pd.work, pick('work').map(i => ({ ...v.work[i], source: pending.source })), KEYS.work).sort((a, b) => (parseMonth(b.start) ?? 0) - (parseMonth(a.start) ?? 0));
  pd.education = mergeList(pd.education, pick('edu').map(i => v.edu[i]), KEYS.education);
  pd.certifications = mergeList(pd.certifications, pick('cert').map(i => v.certs[i]), KEYS.certifications);
  pd.projects = mergeList(pd.projects, pick('proj').map(i => v.projects[i]), KEYS.projects);
  pd.years = yearsFromWork(pd.work);
  pd.sources[pending.source] = { at: Date.now(), ...(pending.username ? { username: pending.username } : {}) };
  // Removing a skill earlier then importing it again: the user chose it, so un-remove.
  const added = new Set(pick('skill').map(i => v.skills[i].name));
  S.profile.removedSkills = list(S.profile.removedSkills).filter(n => !added.has(n)).join(', ');
  await save({ profile: S.profile, profileData: pd });
  pending = null; $('#impPreview').hidden = true;
  fillProfileForm(); renderResume(); renderStructured(); rescore();
  toast('Added to your profile');
});

$('#ghBtn').addEventListener('click', async () => {
  const u = githubUsername($('#ghUser').value || S.profile.github || '');
  if (!u) return toast('Enter your GitHub username or profile URL');
  const btn = $('#ghBtn'); busy(btn, true, 'Importing…');
  try { showPreview(await importGitHub(u)); }
  catch (e) { toast(e.message, 4000); }
  busy(btn, false);
});
$('#liFile').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  $('#liNote').textContent = 'Reading…';
  try { const r = await importLinkedIn(files); $('#liNote').textContent = `Read ${r.files.join(', ')}`; showPreview(r); }
  catch (err) { $('#liNote').textContent = ''; toast(err.message, 5000); }
});

function renderStructured() {
  const pd = S.profileData || {};
  const n = (pd.work?.length || 0) + (pd.education?.length || 0) + (pd.projects?.length || 0) + (pd.certifications?.length || 0);
  $('#structCard').hidden = !n && !(pd.skills?.length);
  $('#structCount').textContent = n ? `${n} item${n === 1 ? '' : 's'}` : '';
  if (!$('#ghUser').value) $('#ghUser').value = pd.sources?.github?.username || githubUsername(S.profile.github || '') || '';
  const src = Object.entries(pd.sources || {}).map(([k, v]) => `${k === 'github' ? 'GitHub' + (v.username ? ' @' + esc(v.username) : '') : 'LinkedIn'} · ${new Date(v.at).toLocaleDateString()}`).join(' &nbsp;·&nbsp; ');
  const row = (list, i, t, sub, href) => `<div class="st-item"><div class="main"><div class="t">${href ? `<a href="${esc(href)}" target="_blank" rel="noopener" style="color:inherit">${esc(t)}</a>` : esc(t)}</div>${sub ? `<div class="sub" title="${esc(sub)}">${esc(sub)}</div>` : ''}</div><button class="x" data-l="${list}" data-i="${i}" title="Remove">×</button></div>`;
  const group = (title, list, items) => items?.length ? `<div class="st-group"><div class="group-title"><span>${title}</span><span>${items.length}</span></div>${items.map((x, i) => row(list, i, ...x)).join('')}</div>` : '';
  $('#structBody').innerHTML = (src ? `<div class="st-src">Imported from ${src}${pd.years ? ` · ${pd.years} yrs of work history` : ''}</div>` : '')
    + group('Work history', 'work', (pd.work || []).map(w => [`${w.title} · ${w.company}`, [dateRange(w.start, w.end), w.location].filter(Boolean).join(' · ')]))
    + group('Education', 'education', (pd.education || []).map(e => [e.school, [e.degree, dateRange(e.start, e.end)].filter(Boolean).join(' · ')]))
    + group('Projects', 'projects', (pd.projects || []).map(p => [p.name, [p.language, p.stars ? `★ ${p.stars}` : '', p.description].filter(Boolean).join(' · '), p.url]))
    + group('Certifications', 'certifications', (pd.certifications || []).map(c => [c.name, [c.authority, c.date].filter(Boolean).join(' · '), c.url]));
}
$('#structBody').addEventListener('click', async e => {
  const x = e.target.closest('.x[data-l]'); if (!x) return;
  const pd = S.profileData; pd[x.dataset.l].splice(+x.dataset.i, 1);
  if (x.dataset.l === 'work') pd.years = yearsFromWork(pd.work);
  await save({ profileData: pd }); renderStructured(); renderResume(); rescore();
});

/* ---------------- Profile: hero summary, details & settings ---------------- */
let cachedPhotoUrl = '';
function renderProfileHero(photoUrl) {
  if (typeof photoUrl === 'string') cachedPhotoUrl = photoUrl;
  const hero = $('#profileHero');
  if (!hero) return;
  const p = S.profile || {};
  const pool = allResumes(S.resume, S.resumes);
  const r = S.resume || pool[0] || null;
  const name = (p.name || '').trim() || 'Your Profile';
  const subParts = [p.targetTitle, p.location].map(x => (x || '').trim()).filter(Boolean);
  const sub = subParts.join(' · ') || (p.email || '').trim() || (r?.text ? 'Add your target role & details in Details' : 'Upload a resume or add your details');

  $('#heroName').textContent = name;
  $('#heroSub').textContent = sub;

  const av = $('#heroAvatar');
  if (cachedPhotoUrl) {
    av.style.backgroundImage = `url("${cachedPhotoUrl}")`;
    av.classList.add('has-photo');
    av.textContent = '';
  } else {
    av.style.backgroundImage = '';
    av.classList.remove('has-photo');
    const initials = (p.name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
    av.textContent = initials || '?';
  }

  const resCount = pool.length;
  const resEl = $('#heroResumes');
  resEl.textContent = `${resCount} ${resCount === 1 ? 'resume' : 'resumes'}`;
  resEl.classList.toggle('has-val', resCount > 0);

  let yrs = 0;
  if (r?.text) {
    const cy = candidateYears(r.text, r.sections, p.yearsExperience, r.detected?.aiYears, S.profileData?.years);
    yrs = Number(cy?.years) || 0;
  } else if (p.yearsExperience) {
    yrs = Number(p.yearsExperience) || 0;
  }
  const yrsEl = $('#heroYears');
  yrsEl.textContent = yrs ? `${yrs} ${yrs === 1 ? 'yr' : 'yrs'}` : '0 yrs';
  yrsEl.classList.toggle('has-val', yrs > 0);

  const skillCount = r?.text ? mySkills().length : (S.profileData?.skills?.length || 0);
  const skEl = $('#heroSkills');
  skEl.textContent = `${skillCount} ${skillCount === 1 ? 'skill' : 'skills'}`;
  skEl.classList.toggle('has-val', skillCount > 0);
}

function fillProfileForm() {
  for (const el of $('#profileForm').elements) if (el.name && document.activeElement !== el) el.value = S.profile[el.name] ?? '';
  if (!$('#ghUser').value && S.profile.github) $('#ghUser').value = githubUsername(S.profile.github);
  renderProfileHero();
}
$('#profileForm').addEventListener('input', debounce(async () => {
  for (const el of $('#profileForm').elements) if (el.name) S.profile[el.name] = el.value.trim();
  await save({ profile: S.profile });
  renderProfileHero();
  $('#profileSaved').textContent = 'Saved';
  setTimeout(() => ($('#profileSaved').textContent = ''), 1200);
  rescore();
}, 500));

$('#setWidget').addEventListener('change', e => { S.settings.widget = e.target.checked; save({ settings: S.settings }); });
$('#panelMode').addEventListener('change', e => { S.settings.panelMode = e.target.value; save({ settings: S.settings }); });
$('#widgetStyle').addEventListener('change', e => { S.settings.widgetStyle = e.target.value; save({ settings: S.settings }); });
$('#setListBadges').addEventListener('change', e => { S.settings.listBadges = e.target.checked; save({ settings: S.settings }); });
$('#inlineDraft').addEventListener('change', e => { S.settings.inlineDraft = e.target.checked; save({ settings: S.settings }); });
function renderSchedule() {
  const sc = S.settings.schedule = { ...DEFAULT_SCHEDULE, ...(S.settings.schedule || {}) };
  const days = Array.isArray(sc.days) && sc.days.length ? sc.days : [1];
  $('#schedEnabled').checked = !!sc.enabled;
  $('#schedControls').hidden = !sc.enabled;
  $$('#schedDays .day-chip').forEach(btn => {
    const active = days.includes(Number(btn.dataset.day));
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  const hh = String(Number.isFinite(Number(sc.hour)) ? Number(sc.hour) : 9).padStart(2, '0');
  const mm = String(Number.isFinite(Number(sc.minute)) ? Number(sc.minute) : 0).padStart(2, '0');
  $('#schedTime').value = `${hh}:${mm}`;
  $('#schedSummary').textContent = sc.enabled ? `Scheduled: ${formatScheduleLabel(sc)}` : 'Off';
}
$('#schedEnabled').addEventListener('change', e => {
  const sc = S.settings.schedule = { ...DEFAULT_SCHEDULE, ...(S.settings.schedule || {}) };
  sc.enabled = e.target.checked;
  if (!Array.isArray(sc.days) || !sc.days.length) sc.days = [1];
  save({ settings: S.settings });
  renderSchedule();
});
$('#schedDays').addEventListener('click', e => {
  const chip = e.target.closest('.day-chip[data-day]'); if (!chip) return;
  const day = Number(chip.dataset.day);
  const sc = S.settings.schedule = { ...DEFAULT_SCHEDULE, ...(S.settings.schedule || {}) };
  const set = new Set(Array.isArray(sc.days) ? sc.days : [1]);
  if (set.has(day)) {
    if (set.size > 1) set.delete(day);
  } else {
    set.add(day);
  }
  sc.days = [...set].sort((a, b) => a - b);
  save({ settings: S.settings });
  renderSchedule();
});
$('#schedTime').addEventListener('change', e => {
  const [hStr, mStr] = String(e.target.value || '09:00').split(':');
  const hour = Math.max(0, Math.min(23, Number(hStr) || 0));
  const minute = Math.max(0, Math.min(59, Number(mStr) || 0));
  const sc = S.settings.schedule = { ...DEFAULT_SCHEDULE, ...(S.settings.schedule || {}) };
  sc.hour = hour;
  sc.minute = minute;
  save({ settings: S.settings });
  renderSchedule();
});
$('#schedTestBtn').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'schedule-test' }).catch(() => {});
  toast('Sent test notification');
});
$('#setPos').addEventListener('change', e => { S.settings.widgetPos = e.target.value; delete S.settings.widgetXY; save({ settings: S.settings }); });
$('#setTheme').addEventListener('change', e => { S.settings.theme = e.target.value; save({ settings: S.settings }); });
$('#setNameFmt').addEventListener('change', e => { S.settings.resumeNameFmt = e.target.value; save({ settings: S.settings }); refreshForm(); });
$('#setAI').addEventListener('change', e => { S.settings.useAI = e.target.checked; save({ settings: S.settings }); refreshAI(); });
function renderLocalAISettings() {
  const provider = S.settings.aiProvider || 'auto';
  const local = S.settings.localAI = { ...DEFAULT_LOCAL_AI, ...(S.settings.localAI || {}) };
  $('#aiProvider').value = provider;
  $('#localAiBox').hidden = provider === 'chrome';
  $('#localAiUrl').value = local.baseUrl || DEFAULT_LOCAL_AI.baseUrl;
  $('#localAiModel').value = local.model || '';
}
$('#aiProvider').addEventListener('change', async e => {
  S.settings.aiProvider = e.target.value;
  $('#localAiBox').hidden = S.settings.aiProvider === 'chrome';
  await save({ settings: S.settings });
  await refreshAI();
});
const saveLocalAI = debounce(async () => {
  S.settings.localAI = {
    ...DEFAULT_LOCAL_AI,
    ...(S.settings.localAI || {}),
    baseUrl: $('#localAiUrl').value.trim() || DEFAULT_LOCAL_AI.baseUrl,
    model: $('#localAiModel').value.trim(),
  };
  await save({ settings: S.settings });
  await refreshAI();
}, 400);
$('#localAiUrl').addEventListener('change', saveLocalAI);
$('#localAiModel').addEventListener('change', saveLocalAI);
$('#localAiDetectBtn').addEventListener('click', async () => {
  const btn = $('#localAiDetectBtn');
  const status = $('#localAiStatus');
  busy(btn, true, 'Detecting…');
  status.textContent = 'Checking local servers…';
  try {
    const r = await chrome.runtime.sendMessage({
      type: 'local-ai-probe',
      baseUrl: $('#localAiUrl').value.trim(),
      autoDiscover: true,
    });
    if (r?.ok) {
      const baseUrl = r.baseUrl || $('#localAiUrl').value.trim() || DEFAULT_LOCAL_AI.baseUrl;
      const models = (Array.isArray(r.models) ? r.models : []).map(m => typeof m === 'string' ? m : (m?.id || '')).filter(Boolean);
      $('#localAiUrl').value = baseUrl;
      $('#localAiModels').innerHTML = models.map(m => `<option value="${esc(m)}">`).join('');
      const curModel = $('#localAiModel').value.trim();
      if (r.activeModel && (!curModel || (models.length && !models.includes(curModel)))) {
        $('#localAiModel').value = r.activeModel;
      }
      S.settings.localAI = {
        ...DEFAULT_LOCAL_AI,
        ...(S.settings.localAI || {}),
        baseUrl,
        model: $('#localAiModel').value.trim() || r.activeModel || '',
      };
      await save({ settings: S.settings });
      const active = r.activeModel || S.settings.localAI.model || 'Local model';
      status.textContent = `✓ Connected · ${active}`;
      await refreshAI();
      toast('Connected to ' + active);
    } else {
      status.textContent = 'No local server found on 8080 / 1234 / 11434. Start mlx_lm.server, LM Studio, or Ollama and click Detect.';
    }
  } catch {
    status.textContent = 'No local server found on 8080 / 1234 / 11434. Start mlx_lm.server, LM Studio, or Ollama and click Detect.';
  } finally {
    busy(btn, false);
  }
});
$('#wipe').addEventListener('click', async () => {
  if (!confirm('Delete your resume, profile, history and tailored resumes from this browser?')) return;
  await chrome.storage.local.clear(); location.reload();
});

/* ---------------- Live updates ---------------- */
const autoScan = debounce(() => { scan(); refreshForm(); }, 900);
const autoFormRefresh = debounce(() => refreshForm(), 350);
chrome.tabs.onActivated.addListener(() => autoScan());
chrome.tabs.onUpdated.addListener((id, info, tab) => { if (tab.active && (info.status === 'complete' || info.url)) autoScan(); });
chrome.runtime.onMessage.addListener(msg => {
  // The content script detected a (new) job — e.g. LinkedIn switched jobs without a page load.
  if (msg?.type === 'job-detected' && msg.tabId === currentTabId && msg.job?.ok) {
    if (!job || job.url !== msg.job.url || job.description !== msg.job.description) setJob(msg.job);
  }
  // Multi-step SPA form changed (e.g. user clicked Next on the webpage).
  if (msg?.type === 'form-changed' && (msg.tabId === currentTabId || currentTabId == null)) {
    autoFormRefresh();
  }
});
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'session') {
    if (ch.pendingAction?.newValue) maybePending();
    if (ch.queueRunner) { queueRunner = ch.queueRunner.newValue || null; renderQueue(); }
    if (ch.visualAgent) renderAgent(ch.visualAgent.newValue || null);
    return;
  }
  if (area === 'local' && ch.applications) { renderTracker(); renderTrackRow(); }
  if (area !== 'local') return;
  if (ch.applyQueue) { S.applyQueue = Array.isArray(ch.applyQueue.newValue) ? ch.applyQueue.newValue : []; renderQueue(); updateMatchQueueBtn(); }
  if (ch.profile && JSON.stringify(ch.profile.newValue) !== JSON.stringify(S.profile)) { S.profile = ch.profile.newValue || {}; fillProfileForm(); renderResume(); rescore(); }
  if (ch.profileData) { S.profileData = ch.profileData.newValue || {}; rescore(); }
  if (ch.tailored) { S.tailored = ch.tailored.newValue || {}; rescore(); }
});

/* An action requested from the floating card (e.g. "Generate AI insights") */
async function maybePending() {
  const { pendingAction } = await chrome.storage.session.get('pendingAction').catch(() => ({}));
  if (!pendingAction || !match) return;
  await chrome.storage.session.remove('pendingAction');
  if (pendingAction === 'ai-insights') runInsights();
  if (pendingAction === 'cover-letter') { showTab('apply'); }
}

/* ---------------- Tracker ---------------- */
async function renderTrackRow() {
  if (!job) return;
  const app = (await getApps())[appKey(job.url)];
  $('#trackStatus').value = app?.status || '';
  $('#trackApplied').hidden = !!app && app.status !== 'saved';
  $('#trackWhen').textContent = app?.appliedAt ? `applied ${agoText(app.appliedAt)}` : '';
}
$('#trackStatus').addEventListener('change', async e => {
  if (!job) return;
  if (!e.target.value) await removeApp(appKey(job.url)); else await upsertApp(job, { status: e.target.value, score: match?.score });
  renderTrackRow();
});
$('#trackApplied').addEventListener('click', async () => {
  if (!job) return;
  await upsertApp(job, { status: 'applied', score: match?.score });
  renderTrackRow(); toast('Tracked — we’ll remind you if there’s no reply in a week');
});

async function renderTracker() {
  const apps = await getApps();
  const list = Object.values(apps);
  const due = dueFollowUps(apps);
  $('#trackDot').hidden = !due.length;
  const count = s => list.filter(a => a.status === s).length;
  $('#trackStats').innerHTML = [['Applied', list.filter(a => a.appliedAt).length], ['Interviewing', count('interview')], ['Offers', count('offer')], ['Waiting 7d+', due.length]]
    .map(([l, n]) => `<div><b>${n}</b><span>${l}</span></div>`).join('');
  $('#followCard').hidden = !due.length;
  $('#followCount').textContent = due.length || '';
  $('#followList').innerHTML = due.map(a => `<div class="app" data-k="${esc(a.key)}"><div class="app-top"><div class="app-main"><div class="app-title"><a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.title || a.url)}</a></div><div class="app-sub">${esc(a.company || '')}${a.company ? ' · ' : ''}applied ${agoText(a.appliedAt)}</div></div></div>
    <div class="fu-btns"><button class="btn small" data-fu="interview">Got an interview</button><button class="btn small" data-fu="rejected">Rejected</button><button class="btn small" data-fu="ghosted">No response</button><button class="btn small ghost" data-fu="snooze">Remind me in a week</button></div></div>`).join('');
  const f = $('#appFilter').value;
  const rows = list.filter(a => !f || a.status === f).sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  $('#appCount').textContent = list.length || '';
  $('#appList').innerHTML = rows.map(a => `<div class="app" data-k="${esc(a.key)}"><div class="app-top"><div class="app-main">
      <div class="app-title"><a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.title || a.url)}</a></div>
      <div class="app-sub"><span class="pill-s ${a.status}">${esc(STATUS_LABEL[a.status] || a.status)}</span> ${esc(a.company || '')}${a.appliedAt ? ` · applied ${agoText(a.appliedAt)}` : ''}${a.auto ? ' · auto-detected' : ''}${a.score != null ? ` · ${a.score}% match` : ''}</div></div>
      <select data-st>${STATUSES.map(([v, l]) => `<option value="${v}" ${v === a.status ? 'selected' : ''}>${l}</option>`).join('')}</select><button class="x" data-del title="Remove">×</button></div></div>`).join('')
    || '<p class="muted small" style="margin:0">No applications yet. Open a job and click “Mark as applied”.</p>';
}
$('#appFilter').addEventListener('change', renderTracker);
$('#tab-tracker').addEventListener('change', async e => {
  const sel = e.target.closest('select[data-st]'); if (!sel) return;
  const a = (await getApps())[sel.closest('.app').dataset.k]; if (!a) return;
  await upsertApp(a, { status: sel.value }); renderTracker(); renderTrackRow();
});
$('#tab-tracker').addEventListener('click', async e => {
  const row = e.target.closest('.app'); if (!row) return;
  const a = (await getApps())[row.dataset.k]; if (!a) return;
  if (e.target.closest('[data-del]')) { if (confirm(`Remove “${a.title || a.url}” from the tracker?`)) { await removeApp(a.key); renderTracker(); renderTrackRow(); } return; }
  const fu = e.target.closest('[data-fu]')?.dataset.fu; if (!fu) return;
  if (fu === 'snooze') await upsertApp(a, { snoozeUntil: Date.now() + 7 * 864e5 });
  else await upsertApp(a, { status: fu });
  renderTracker(); renderTrackRow();
});
$('#appCsv').addEventListener('click', async () => download(`shortlist-applications-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(await getApps()), 'text/csv'));

/* ---------------- Photo (for forms that ask for one) ---------------- */
async function renderPhoto() {
  const { photo } = await chrome.storage.local.get('photo');
  $('#photoPrev').style.backgroundImage = photo?.dataURL ? `url("${photo.dataURL}")` : '';
  $('#photoPrev').textContent = photo?.dataURL ? '' : '👤';
  $('#photoDel').hidden = !photo?.dataURL;
  renderProfileHero(photo?.dataURL || '');
}
$('#photoIn').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const img = await createImageBitmap(f);
    const k = Math.min(1, 800 / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    await save({ photo: { dataURL: c.toDataURL('image/jpeg', 0.9), name: (f.name.replace(/\.[^.]+$/, '') || 'photo') + '.jpg' } });
    renderPhoto(); toast('Photo saved');
  } catch { toast('Could not read that image'); }
});
$('#photoDel').addEventListener('click', async () => { await chrome.storage.local.remove('photo'); renderPhoto(); });

/* ---------------- Backup & restore ---------------- */
$('#bkExport').addEventListener('click', async () => {
  const data = await chrome.storage.local.get(null);
  download(`shortlist-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'shortlist', version: chrome.runtime.getManifest().version, exportedAt: new Date().toISOString(), data }), 'application/json');
  toast('Backup downloaded — it includes saved logins, keep it private');
});
$('#bkImport').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (j?.app !== 'shortlist' || typeof j.data !== 'object') throw new Error('Not a Shortlist backup file');
    if (!confirm(`Restore the backup from ${new Date(j.exportedAt).toLocaleString()}? This replaces the data in this browser.`)) return;
    await chrome.storage.local.clear(); await chrome.storage.local.set(j.data);
    location.reload();
  } catch (err) { toast(err.message || 'Could not read that file', 4000); }
});

/* ---------------- Migrations for data saved by older versions ---------------- */
async function migrate() {
  // v1 could mistake a skills line ("React, Next.js") for the location.
  if (S.profile.location && findSkills(S.profile.location).size) { S.profile.location = ''; await save({ profile: S.profile }); }
  // v1 stored plain text only: re-read the saved original file to recover formatting and links.
  if (S.resume?.fileData && !S.resume.rich) {
    try {
      const blob = await (await fetch(S.resume.fileData)).blob();
      const r = await extractResumeFile(new File([blob], S.resume.fileName || 'resume.pdf', { type: blob.type }));
      if (r.text.length > 100) await storeResume(r.rich, { pages: r.pages, pageSize: r.pageSize, serif: r.serif, tailored: undefined });
      prefillProfile(r.rich);
    } catch { /* keep plain text */ }
  }
}

/* ---------------- Init ---------------- */
await migrate();
fillProfileForm();
renderResume();
renderStructured();
renderPhoto();
renderTracker();
if (location.hash === '#apply') showTab('apply');
if (location.hash === '#agent') showTab('agent');
if (location.hash === '#tracker') showTab('tracker');
if (location.hash === '#profile') showTab('profile');
$('#setWidget').checked = S.settings.widget !== false;
$('#panelMode').value = S.settings.panelMode || 'drawer';
$('#widgetStyle').value = S.settings.widgetStyle || 'dock';
$('#setListBadges').checked = S.settings.listBadges !== false;
$('#inlineDraft').checked = S.settings.inlineDraft !== false;
renderSchedule();
$('#setPos').value = S.settings.widgetPos || 'br';
$('#setTheme').value = S.settings.theme || 'system';
$('#setNameFmt').value = S.settings.resumeNameFmt || 'name_role';
$('#setAI').checked = S.settings.useAI;
renderLocalAISettings();
renderHistory();
refreshQueue();
refreshAgent();
await refreshAI();
if (S.resume?.text && !S.resume.detected?.aiSkills && aiOn()) enhanceWithAI();
scan();

/* ---------------- Storage: what Shortlist keeps in this browser, and clearing it ---------------- */
const fmtBytes = n => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const count = v => (Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : 0);
const STORE = [
  { keys: ['resume'], label: 'Resume', note: 'file + parsed text' },
  { keys: ['photo'], label: 'Profile photo', clear: 'Remove', reset: { photo: null } },
  { keys: ['profile', 'profileData'], label: 'Profile & imports', note: 'LinkedIn / GitHub data' },
  { keys: ['tailored'], label: 'Tailored resumes', clear: 'Clear', reset: { tailored: {} }, n: d => count(d.tailored) },
  { keys: ['letters'], label: 'Cover letters', clear: 'Clear', reset: { letters: {} }, n: d => count(d.letters) },
  { keys: ['history'], label: 'Job history', clear: 'Clear', reset: { history: [] }, n: d => count(d.history) },
  { keys: ['applications'], label: 'Application tracker', clear: 'Clear', reset: { applications: {} }, n: d => count(d.applications), ask: 'Clear your application tracker? Statuses and follow-up reminders will be lost.' },
  { keys: ['fieldMemory'], label: 'Learned from your edits', clear: 'Clear', reset: { fieldMemory: {} }, n: d => Object.values(d.fieldMemory || {}).filter(e => e?.host !== '*').length },
  { keys: ['accounts'], label: 'Saved site logins', clear: 'Forget all', reset: { accounts: {} }, n: d => count(d.accounts), ask: 'Forget every saved job-site login? Make sure you know these passwords (or can reset them) first.' },
];
async function renderStorage() {
  const all = STORE.flatMap(c => c.keys);
  const [total, data, ...sizes] = await Promise.all([chrome.storage.local.getBytesInUse(null), chrome.storage.local.get(all), ...STORE.map(c => chrome.storage.local.getBytesInUse(c.keys))]);
  const other = Math.max(0, total - sizes.reduce((a, b) => a + b, 0));
  const rows = [...STORE.map((c, i) => ({ ...c, i, size: sizes[i] })), { label: 'Settings & other', size: other }];
  const max = Math.max(1, ...rows.map(r => r.size));
  $('#stTotal').textContent = fmtBytes(total);
  $('#stRows').innerHTML = rows.map(r => {
    const n = r.n?.(data);
    const sub = [n != null ? `${n} item${n === 1 ? '' : 's'}` : '', r.note || ''].filter(Boolean).join(' · ');
    return `<div class="st-row"><div class="st-name"><span>${r.label}</span>${sub ? `<span class="muted">${sub}</span>` : ''}</div>
      <div class="st-bar"><i style="width:${r.size ? Math.max(2, (r.size / max) * 100) : 0}%"></i></div><span class="st-size">${r.size ? fmtBytes(r.size) : '–'}</span>
      ${r.clear ? `<button class="btn small ghost" data-st="${r.i}" ${r.size > 2 && (n == null ? data[r.keys[0]] : n) ? '' : 'disabled'}>${r.clear}</button>` : '<span class="st-gap"></span>'}</div>`;
  }).join('');
}
$('#stRows').addEventListener('click', async e => {
  const b = e.target.closest('[data-st]'); if (!b) return;
  const c = STORE[+b.dataset.st];
  if (!confirm(c.ask || `${c.clear} ${c.label.toLowerCase()}? This can’t be undone (export a backup first if unsure).`)) return;
  await chrome.storage.local.set(c.reset);
  toast(`${c.label}: cleared`);
  location.hash = 'profile'; location.reload(); // simplest way to refresh every view that used this data
});
$('#stModel').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://on-device-internals' }).catch(() => toast('Open chrome://on-device-internals in a new tab')));
chrome.storage.onChanged.addListener((_, area) => { if (area === 'local' && !$('#tab-profile').hidden) renderStorage(); });
renderStorage();

/* ---------------- Learned from your edits: view, forget, turn off, share mistakes (labels only) ---------------- */
async function renderLearned() {
  const { fieldMemory = {}, settings = {} } = await chrome.storage.local.get(['fieldMemory', 'settings']);
  $('#setLearn').checked = settings.learnFromEdits !== false;
  const rows = Object.entries(fieldMemory).filter(([, e]) => e && e.host !== '*').sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  $('#lrnCount').textContent = rows.length ? String(rows.length) : '';
  $('#lrnShare').disabled = !buildFieldReport(fieldMemory);
  $('#lrnRows').innerHTML = rows.length
    ? rows.slice(0, 60).map(([k, e]) => `<div class="lrn-row"><div style="min-width:0"><div><b>${esc(e.label)}</b> <span class="muted">· ${esc(e.host)}</span></div>
        <div class="lrn-what">${e.skip ? 'Leave empty' : `Fill with: ${esc(String(e.to).slice(0, 80))}`}</div></div>
        <button type="button" class="btn small ghost" data-lrn="${esc(k)}">Forget</button></div>`).join('')
    : '<div class="muted small">Nothing yet. Edit a field after autofill and it shows up here.</div>';
}
$('#lrnRows').addEventListener('click', async e => {
  const b = e.target.closest('[data-lrn]'); if (!b) return;
  const { fieldMemory = {} } = await chrome.storage.local.get('fieldMemory');
  await chrome.storage.local.set({ fieldMemory: forgetEntry(fieldMemory, b.dataset.lrn) });
  renderLearned();
});
$('#setLearn').addEventListener('change', async e => {
  S.settings.learnFromEdits = e.target.checked;
  const { settings = {} } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, learnFromEdits: e.target.checked } });
  toast(e.target.checked ? 'Shortlist will learn from your edits' : 'Learning from edits is off');
});
$('#lrnShare').addEventListener('click', async () => {
  const { fieldMemory = {} } = await chrome.storage.local.get('fieldMemory');
  $('#lrnPreview').textContent = buildFieldReport(fieldMemory) || 'No mistakes to report yet.';
  $('#lrnShareBox').hidden = false;
});
$('#lrnShareCancel').addEventListener('click', () => { $('#lrnShareBox').hidden = true; });
$('#lrnOpenIssue').addEventListener('click', () => {
  const message = $('#lrnPreview').textContent;
  const version = chrome.runtime.getManifest?.().version || '';
  const chromeMatch = /Chrome\/([\d.]+)/.exec(navigator.userAgent);
  const url = buildGitHubFeedbackUrl({ kind: 'bug', title: 'Autofill field mistakes', message, version, browser: chromeMatch ? `Chrome ${chromeMatch[1]}` : 'Chrome' });
  chrome.tabs.create({ url });
  $('#lrnShareBox').hidden = true;
});
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.fieldMemory && !$('#tab-profile').hidden) renderLearned(); });
renderLearned();

/* ---------------- This device vs the AI requirements (what the browser can tell us) ---------------- */
async function renderDevCheck() {
  const ua = navigator.userAgentData;
  let os = ua?.platform || (/(Windows|Mac|Linux|CrOS|Android|iPhone|iPad)/.exec(navigator.userAgent) || [, 'Unknown'])[1];
  try { const h = await ua?.getHighEntropyValues?.(['platformVersion']); if (os === 'Windows' && h?.platformVersion) os += +h.platformVersion.split('.')[0] >= 13 ? ' 11' : ' 10'; } catch { /* keep the short name */ }
  const cores = navigator.hardwareConcurrency || 0, mem = navigator.deviceMemory;
  const okOS = !/android|ios|iphone|ipad/i.test(os);
  const items = [
    [okOS, `OS: ${os}`],
    [cores >= 4, `${cores || '?'} CPU cores`],
    [mem == null ? null : mem >= 8 ? null : false, mem == null ? 'RAM: not reported' : mem >= 8 ? 'RAM: 8 GB or more (browsers don’t report above 8)' : `RAM: about ${mem} GB`],
    [aiOn() ? true : aiState === 'unavailable' ? false : null, `AI status: ${!S.settings.useAI ? 'off' : aiOn() ? 'ready' : aiState === 'downloadable' ? 'ready to download' : aiState === 'downloading' ? 'downloading' : aiState === 'unavailable' ? 'this device doesn’t qualify' : 'not supported in this Chrome'}`],
  ];
  $('#devCheck').innerHTML = '<div class="dc-title">This device</div>' + items.map(([ok, t]) => `<div class="dc ${ok === true ? 'ok' : ok === false ? 'no' : 'na'}"><span>${ok === true ? '✓' : ok === false ? '✕' : '–'}</span>${esc(t)}</div>`).join('') +
    '<div class="muted small" style="margin-top:4px">Chrome doesn’t let extensions see free disk space or GPU memory. “AI status” is Chrome’s own verdict.</div>';
}
$('#aiReqBox').addEventListener('toggle', e => { if (e.target.open) renderDevCheck(); });

/* ---------------- GitHub Star & Feedback prompt (100% local, zero backend) ---------------- */
let fbKind = 'idea';
async function getFeedbackState() {
  const { feedbackPrompt } = await chrome.storage.local.get('feedbackPrompt');
  const st = { ...DEFAULT_FEEDBACK_STATE, ...(feedbackPrompt || {}) };
  if (!st.firstSeenAt) {
    st.firstSeenAt = Date.now();
    await chrome.storage.local.set({ feedbackPrompt: st });
  }
  return st;
}
async function updateFeedbackState(patch) {
  const st = { ...(await getFeedbackState()), ...patch };
  await chrome.storage.local.set({ feedbackPrompt: st });
  return st;
}
async function maybeShowFeedbackPrompt() {
  const card = $('#fbFloat');
  if (!card) return;
  try {
    const [fbState, data] = await Promise.all([
      getFeedbackState(),
      chrome.storage.local.get(['history', 'tailored', 'applications']),
    ]);
    const show = shouldShowFeedbackPrompt(fbState, {
      historyCount: Array.isArray(data.history) ? data.history.length : 0,
      tailoredCount: data.tailored && typeof data.tailored === 'object' ? Object.keys(data.tailored).length : 0,
      appsCount: data.applications && typeof data.applications === 'object' ? Object.keys(data.applications).length : 0,
    });
    card.hidden = !show;
  } catch {}
}
async function openStarRepo() {
  await updateFeedbackState({ status: 'starred' });
  const card = $('#fbFloat');
  if (card) card.hidden = true;
  chrome.tabs.create({ url: REPO_URL }).catch(() => window.open(REPO_URL, '_blank', 'noopener'));
  toast('Thank you for supporting Shortlist!');
}
function openFeedbackDialog() {
  const dlg = $('#fbDlg');
  if (!dlg) return;
  $('#fbTitle').value = '';
  $('#fbMsg').value = '';
  dlg.showModal();
  $('#fbTitle').focus();
}
$$('.fb-kind').forEach(btn => btn.addEventListener('click', () => {
  fbKind = btn.dataset.kind || 'feedback';
  $$('.fb-kind').forEach(b => b.classList.toggle('active', b === btn));
}));
$('#fbStarBtn')?.addEventListener('click', openStarRepo);
$('#profStarBtn')?.addEventListener('click', openStarRepo);
$('#fbOpenBtn')?.addEventListener('click', openFeedbackDialog);
$('#profFeedbackBtn')?.addEventListener('click', openFeedbackDialog);
$('#fbSnoozeBtn')?.addEventListener('click', async () => {
  await updateFeedbackState({ status: 'snoozed', snoozeUntil: Date.now() + SNOOZE_MS });
  $('#fbFloat').hidden = true;
});
$('#fbDismissBtn')?.addEventListener('click', async () => {
  await updateFeedbackState({ status: 'dismissed' });
  $('#fbFloat').hidden = true;
});
$('#fbCancelBtn')?.addEventListener('click', () => $('#fbDlg')?.close());
$('#fbForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const version = chrome.runtime.getManifest?.().version || '';
  const chromeMatch = /Chrome\/([\d.]+)/.exec(navigator.userAgent);
  const browser = chromeMatch ? `Chrome ${chromeMatch[1]}` : 'Chrome';
  const url = buildGitHubFeedbackUrl({
    kind: fbKind,
    title: $('#fbTitle').value,
    message: $('#fbMsg').value,
    version,
    browser,
  });
  await updateFeedbackState({ status: 'dismissed' });
  const card = $('#fbFloat');
  if (card) card.hidden = true;
  $('#fbDlg')?.close();
  chrome.tabs.create({ url }).catch(() => window.open(url, '_blank', 'noopener'));
  toast('Opened pre-filled feedback on GitHub');
});
maybeShowFeedbackPrompt();

