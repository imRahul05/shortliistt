// Service worker: scores jobs detected by the content script, sets the toolbar badge, opens the side panel.
import { analyzeJob, matchJob, scoreJobCard, pickBestResume, allResumes, effectiveProfile, isOwnContent } from './lib/matcher.js';
import { parseResumeModel, modelToText, modelSections, addSkills, alignHeadline, reorderSkills, prioritizeBullets, templateSummary, setSummary, formatResumeFilename, missingFromResume, addEntry, dedupeModel } from './lib/resume-model.js';
import { modelToDocx, letterToDocx } from './lib/docx.js';
import { modelToPdf } from './lib/pdf-export.js';
import { templateLetter, defaultLetterMeta, relevantEntries } from './lib/letter.js';
import { aiAvailability, aiCoverLetter, aiShortAnswer, ask, downloadModel, getActiveAIEngine, probeLocalAI, clearLocalAICache, aiMapFormFields, askVisualStep, needsExtractionClean, aiNormalizeJobMeta } from './lib/ai.js';
import { sanitizeCompany } from './lib/ai-guide.js';
import { toPlainText } from './lib/text.js';
import { recordCorrection, learnedForInjection } from './lib/field-memory.js';
import { scanForm, autofillPage, clickAction, scrollToField, fillCoverLetter, generatePassword, executeVisualAction, undoAutofill } from './lib/autofill.js';
import { fetchFullJD, getCachedJD, putCachedJD, normJobUrl } from './lib/bg-fetch.js';
import { buildCandidateKnowledge, answerScreeningQuestion, shouldAskAI } from './lib/screening.js';
import { upsertApp, getApps, appKey, dueFollowUps, daysAgo } from './lib/tracker.js';
import { enqueueJobs, updateQueueItem, removeQueueItem, nextQueuedItem, queueStats, isScheduleDue, localDayKey, DEFAULT_SCHEDULE } from './lib/queue.js';

const setup = () => {
  // Disable global side panel so it only ever opens on the specific tab where the user opened it (never bleeds to Facebook/other tabs).
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  chrome.sidePanel.setOptions({ enabled: false }).catch(() => {});
  chrome.alarms.create('followups', { delayInMinutes: 1, periodInMinutes: 360 }); // check every 6 hours
  chrome.alarms.create('schedule-check', { delayInMinutes: 1, periodInMinutes: 15 });
  try {
    chrome.contextMenus?.removeAll(() => {
      chrome.contextMenus?.create({
        id: 'shortlist-scan-form',
        title: 'Shortlist: Scan & autofill this page',
        contexts: ['page', 'editable'],
      }, () => { void chrome.runtime.lastError; });
    });
  } catch {}
};
chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(setup);
chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'shortlist-scan-form' && tab?.id != null) {
    chrome.tabs.sendMessage(tab.id, { type: 'force-scan-form' }, { frameId: 0 }).catch(() => {});
  }
});

/* ---------------- Panel lifecycle tracking (in-page drawer default, or per-tab Chrome side panel) ---------------- */
const openPanelTabs = new Map(); // tabId -> Set<Port> (for native Chrome side panel)
let panelMode = 'drawer';
chrome.storage.local.get('settings').then(({ settings }) => {
  if (settings?.panelMode) panelMode = settings.panelMode;
}).catch(() => {});
function sendPanelState(tabId, open) {
  if (tabId == null) return;
  chrome.tabs.sendMessage(tabId, { type: 'panel-state', open }, { frameId: 0 }).catch(() => {});
}
function openNativeSidePanel(tabId) {
  chrome.sidePanel.setOptions({ tabId, path: 'sidepanel/sidepanel.html', enabled: true }).catch(() => {});
  return chrome.sidePanel.open({ tabId });
}
chrome.action.onClicked.addListener(tab => {
  if (tab?.id == null) return;
  const tabId = tab.id;
  if (panelMode === 'drawer') {
    // Try toggling the in-page slide-over drawer first; fall back to Chrome side panel on restricted pages (chrome://, New Tab, etc.).
    const isWeb = /^https?:\/\//i.test(tab.url || '');
    if (!isWeb) {
      if (openPanelTabs.has(tabId)) {
        chrome.sidePanel.setOptions({ tabId, enabled: false }).catch(() => {});
        openPanelTabs.delete(tabId);
      } else {
        openNativeSidePanel(tabId).catch(() => {});
      }
      return;
    }
    chrome.tabs.sendMessage(tabId, { type: 'toggle-panel-drawer' }, { frameId: 0 }).catch(async () => {
      try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content/job-meta.js', 'content/extract.js', 'content/widget.js'] });
        await chrome.tabs.sendMessage(tabId, { type: 'toggle-panel-drawer' }, { frameId: 0 });
      } catch {
        // Only if Chrome blocks scripting on this page (e.g. Chrome Web Store), fall back to native side panel — never a new tab.
        openNativeSidePanel(tabId).catch(() => {});
      }
    });
    return;
  }
  if (openPanelTabs.has(tabId)) {
    // Clicking the extension icon while open cleanly closes the side panel on this tab.
    chrome.sidePanel.setOptions({ tabId, enabled: false }).catch(() => {});
    openPanelTabs.delete(tabId);
    sendPanelState(tabId, false);
  } else {
    // Enable ONLY for this tab and open synchronously inside the user gesture.
    openNativeSidePanel(tabId).catch(() => {});
  }
});
chrome.runtime.onConnect.addListener(port => {
  if (!port.name?.startsWith('sidepanel:')) return;
  const parts = port.name.split(':');
  const tabId = Number(parts[2] ?? parts[1]);
  if (!Number.isFinite(tabId)) return;
  let set = openPanelTabs.get(tabId);
  const wasOpen = !!(set && set.size > 0);
  if (!set) { set = new Set(); openPanelTabs.set(tabId, set); }
  set.add(port);
  if (!wasOpen) sendPanelState(tabId, true);
  port.onDisconnect.addListener(() => {
    const s = openPanelTabs.get(tabId);
    if (!s) return;
    s.delete(port);
    if (s.size === 0) {
      openPanelTabs.delete(tabId);
      // Disable side panel on this tab once closed so switching back won't unexpectedly reopen it.
      chrome.sidePanel.setOptions({ tabId, enabled: false }).catch(() => {});
      sendPanelState(tabId, false);
    }
  });
});
chrome.tabs.onActivated.addListener(({ tabId }) => {
  sendPanelState(tabId, openPanelTabs.has(tabId));
});

let cache = null;
async function data() {
  cache ||= await chrome.storage.local.get(['resume', 'resumes', 'profile', 'settings', 'profileData', 'tailored']);
  if (cache?.settings?.panelMode) panelMode = cache.settings.panelMode;
  return cache;
}
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'local') {
    cache = null;
    if (ch.settings) clearLocalAICache();
    if (ch.settings?.newValue?.panelMode) panelMode = ch.settings.newValue.panelMode;
  }
});

/* ---------------- Application tracker: last job per tab, follow-up reminders ---------------- */
async function rememberTabJob(tabId, job) {
  if (tabId == null) return;
  const { tabJobs = {} } = await chrome.storage.session.get('tabJobs');
  tabJobs[tabId] = {
    url: job.url,
    title: job.title,
    company: job.company,
    location: job.location || '',
    description: String(job.description || '').slice(0, 18000),
    source: job.source || '',
    at: Date.now(),
  };
  await chrome.storage.session.set({ tabJobs });
}
async function tabJob(tabId) { const { tabJobs = {} } = await chrome.storage.session.get('tabJobs'); return tabJobs[tabId]; }
async function getTabSteps(tabId) {
  if (tabId == null) return [];
  const { tabSteps = {} } = await chrome.storage.session.get('tabSteps');
  return tabSteps[tabId] || [];
}
async function recordTabStep(tabId, label) {
  if (tabId == null || !label) return;
  const { tabSteps = {} } = await chrome.storage.session.get('tabSteps');
  const list = tabSteps[tabId] || [];
  if (!list.length || list[list.length - 1].label !== label) {
    list.push({ label, at: Date.now() });
    tabSteps[tabId] = list.slice(-8);
    await chrome.storage.session.set({ tabSteps });
  }
}
chrome.tabs.onCreated.addListener(async tab => {
  if (tab?.id == null || tab?.openerTabId == null) return;
  try {
    const { tabJobs = {} } = await chrome.storage.session.get('tabJobs');
    const parent = tabJobs[tab.openerTabId];
    if (parent && Date.now() - (parent.at || 0) < 30 * 60 * 1000) {
      tabJobs[tab.id] = { ...parent, inheritedFrom: tab.openerTabId };
      await chrome.storage.session.set({ tabJobs });
    }
  } catch {}
});
chrome.tabs.onRemoved.addListener(async id => {
  openPanelTabs.delete(id);
  const { tabJobs = {}, tabSteps = {} } = await chrome.storage.session.get(['tabJobs', 'tabSteps']);
  if (tabJobs[id]) { delete tabJobs[id]; chrome.storage.session.set({ tabJobs }); }
  if (tabSteps[id]) { delete tabSteps[id]; chrome.storage.session.set({ tabSteps }); }
});

async function checkFollowUps() {
  const apps = await getApps();
  const now = Date.now();
  // Notify at most once a week per application.
  const due = dueFollowUps(apps, now).filter(a => !a.notifiedAt || now - a.notifiedAt > 7 * 864e5);
  if (!due.length) return;
  const first = due[0];
  const msg = due.length === 1
    ? `${first.title || 'Your application'}${first.company ? ' at ' + first.company : ''}: applied ${daysAgo(first.appliedAt, now)} days ago. Heard back?`
    : `${due.length} applications are waiting, e.g. ${first.company || first.title} (${daysAgo(first.appliedAt, now)} days). Update their status or follow up.`;
  chrome.notifications.create('followups', { type: 'basic', iconUrl: 'icons/icon128.png', title: 'Shortlist · follow up', message: msg, priority: 0 });
  for (const a of due) apps[a.key] = { ...apps[a.key], notifiedAt: now };
  await chrome.storage.local.set({ applications: apps });
}
async function checkSchedule(force = false) {
  const { settings = {}, applyQueue = [] } = await chrome.storage.local.get(['settings', 'applyQueue']);
  const apps = await getApps();
  const sched = { ...DEFAULT_SCHEDULE, ...(settings?.schedule || {}) };
  const now = new Date();
  if (!force && !isScheduleDue(sched, now)) return { fired: false };
  const qs = queueStats(applyQueue);
  const due = dueFollowUps(apps, Date.now());
  let message;
  if (qs.remaining > 0 && due.length > 0) {
    message = `${qs.remaining} queued job${qs.remaining === 1 ? '' : 's'} & ${due.length} follow-up${due.length === 1 ? '' : 's'} ready. Click to open your Apply Queue.`;
  } else if (qs.remaining > 0) {
    message = `${qs.remaining} queued job${qs.remaining === 1 ? '' : 's'} ready to apply. Click to launch Guided Autopilot.`;
  } else if (due.length > 0) {
    message = `${due.length} application${due.length === 1 ? '' : 's'} ready for follow-up. Click to review.`;
  } else {
    message = 'Time for your Shortlist job-search routine — open LinkedIn, Indeed, or Naukri to queue top matches.';
  }
  chrome.notifications.create('shortlist-schedule', {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: 'Shortlist · Apply Routine',
    message,
    priority: 0,
  });
  if (!force) {
    const nextSettings = {
      ...(settings || {}),
      schedule: { ...sched, lastNotifiedDay: localDayKey(now) },
    };
    await chrome.storage.local.set({ settings: nextSettings });
  }
  return { fired: true, message };
}

chrome.alarms.onAlarm.addListener(a => {
  if (a.name === 'followups') checkFollowUps();
  if (a.name === 'schedule-check') checkSchedule(false);
});
chrome.notifications.onClicked.addListener(id => {
  if (id === 'followups') chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel/sidepanel.html#tracker') });
  if (id === 'shortlist-schedule') chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel/sidepanel.html#apply') });
});

/* ---------------- Apply Queue & Guided Autopilot runner helpers ---------------- */
const DEFAULT_RUNNER = { active: false, currentId: null, tabId: null };
async function getQueueState() {
  const { applyQueue = [] } = await chrome.storage.local.get('applyQueue');
  const { queueRunner } = await chrome.storage.session.get('queueRunner');
  return {
    queue: Array.isArray(applyQueue) ? applyQueue : [],
    runner: queueRunner ? { ...DEFAULT_RUNNER, ...queueRunner } : { ...DEFAULT_RUNNER },
  };
}
async function navigateQueueTab(preferredTabId, url) {
  if (preferredTabId != null) {
    try {
      const updated = await chrome.tabs.update(preferredTabId, { url, active: true });
      if (updated?.id != null) return updated.id;
    } catch {}
  }
  const created = await chrome.tabs.create({ url });
  return created?.id ?? null;
}

function summarize(job, m) {
  const must = m.skills.filter(s => s.importance === 'must' && !s.generic);
  const y = m.years;
  return {
    state: 'ok', score: m.score, verdict: m.verdict, title: job.title, company: job.company,
    mustHave: must.filter(s => s.status === 'matched' || s.status === 'implied').length, mustTotal: must.length,
    missing: m.skills.filter(s => s.status === 'missing' && !s.generic && s.importance !== 'nice').map(s => s.name),
    yearsLine: y.required != null ? `${y.required}+ yrs asked · you ${y.candidate}` : '',
  };
}

async function setBadge(tabId, score) {
  if (score == null) { await chrome.action.setBadgeText({ tabId, text: '' }); return; }
  const color = score >= 75 ? '#12804a' : score >= 55 ? '#b25e09' : '#c0322b';
  await chrome.action.setBadgeBackgroundColor({ tabId, color });
  await chrome.action.setBadgeTextColor?.({ tabId, color: '#ffffff' });
  await chrome.action.setBadgeText({ tabId, text: String(score) });
}

/* ---------------- Forms: scan, autofill (with account creation), click page buttons ---------------- */
const RANK = { signup: 3, signin: 2, application: 1, none: 0 };
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
async function blobToDataURL(blob, mime) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}
async function mergedAutofillProfile() {
  const { profile: base = {}, resume, resumes = [], accounts = {}, profileData = {}, photo, tailored = {}, currentJob = null, settings = {} } = await chrome.storage.local.get(['profile', 'resume', 'resumes', 'accounts', 'profileData', 'photo', 'tailored', 'currentJob', 'settings']);
  const edu = [...(profileData.education || [])].sort((a, b) => String(b.end || '9999').localeCompare(String(a.end || '9999')))[0] || {};
  const cur = (profileData.work || []).find(w => !w.end) || {};
  const detYears = base.yearsExperience || profileData.years || resume?.detected?.years || '';
  const jobSource = currentJob?.source && !/^(page|your selection|pasted|structured data)/i.test(currentJob.source) ? currentJob.source : '';
  const profile = {
    currentCompany: cur.company,
    targetTitle: cur.title,
    yearsExperience: detYears ? String(Math.round(Number(detYears) * 10) / 10) : '',
    jobSource,
    ...Object.fromEntries(Object.entries(base).filter(([, v]) => v)),
    school: edu.school || '', degree: edu.degree || '', field: edu.field || '', gradYear: (String(edu.end || '').match(/\d{4}/) || [''])[0],
  };
  return { profile, baseProfile: base, profileData, resume, resumes, accounts, photo, tailored, currentJob, settings };
}
async function resolveTargetJob(tabId, currentJob) {
  const tj = await tabJob(tabId).catch(() => null);
  if (tj?.url && tj?.description) return tj;
  if (currentJob?.url && currentJob?.description) return currentJob;
  return tj || currentJob || null;
}
const PDF_MIME = 'application/pdf';

function findTailoredEntry(tailored, urls = [], targetJob = null) {
  if (!tailored || typeof tailored !== 'object') return null;
  // Tier 1: Exact or normalized URL match across tab / tabJob / currentJob
  for (const url of urls) {
    if (!url) continue;
    if (tailored[url]) return { model: tailored[url], key: url };
    const n = normJobUrl(url);
    if (n && tailored[n]) return { model: tailored[n], key: n };
    if (n) {
      for (const [k, m] of Object.entries(tailored)) {
        if (m && normJobUrl(k) === n) return { model: m, key: k };
      }
    }
  }
  // Tier 2: Cross-tab / outer-ATS fallback by recent (company + role title) within 2 hours
  const tComp = String(targetJob?.company || '').trim().toLowerCase();
  const tTitle = String(targetJob?.title || '').trim().toLowerCase();
  if (tComp || tTitle) {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    let best = null;
    for (const [k, m] of Object.entries(tailored)) {
      const meta = m?._meta;
      if (!meta || (meta.at && meta.at < cutoff)) continue;
      const mComp = String(meta.company || '').trim().toLowerCase();
      const mTitle = String(meta.title || '').trim().toLowerCase();
      const compHit = tComp && mComp && (mComp.includes(tComp) || tComp.includes(mComp));
      const titleHit = tTitle && mTitle && (mTitle.includes(tTitle) || tTitle.includes(mTitle));
      if ((compHit && titleHit) || (compHit && !tTitle) || (titleHit && !tComp)) {
        if (!best || (meta.at || 0) > (best.at || 0)) best = { model: m, key: k, at: meta.at || 0 };
      }
    }
    if (best) return { model: best.model, key: best.key };
  }
  return null;
}

async function resolveResumeForTab(tabId, resume, tailored, currentJob, settings = {}, buildFile = false, resumes = [], baseProfile = {}, profileData = {}, preferPdf = false) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const tj = await tabJob(tabId).catch(() => null);
  const targetJob = (tj?.description ? tj : currentJob?.description ? currentJob : (tj || currentJob || null));
  const candidates = [tab?.url, tj?.url, currentJob?.url].filter(Boolean);
  const hit = findTailoredEntry(tailored, candidates, targetJob);
  if (hit?.model) {
    const matchedJob = (tj?.url && (tj.url === hit.key || normJobUrl(tj.url) === normJobUrl(hit.key))) ? tj : (currentJob || targetJob);
    const base = formatResumeFilename(hit.model, matchedJob, settings?.resumeNameFmt || 'name_role');
    const ext = preferPdf ? 'pdf' : 'docx';
    const name = `${base}.${ext}`;
    if (!buildFile) return { name, tailored: true, hasFile: true, format: ext };
    const dataURL = preferPdf
      ? await blobToDataURL(modelToPdf(hit.model), PDF_MIME)
      : await blobToDataURL(modelToDocx(hit.model), DOCX_MIME);
    return { dataURL, name, tailored: true, hasFile: true, format: ext };
  }
  // Auto-pick the highest-scoring resume variant for this job when the user has multiple resumes.
  let chosen = resume;
  if (targetJob && allResumes(resume, resumes).length > 1) {
    const picked = pickBestResume(targetJob, resume, resumes, baseProfile, profileData, false);
    if (picked?.best) chosen = picked.best;
  }
  if (chosen?.fileData) {
    return { dataURL: buildFile ? chosen.fileData : null, name: chosen.fileName || 'Resume', tailored: false, hasFile: true, chosenLabel: chosen.label || '' };
  }
  return { dataURL: null, name: '', tailored: false, hasFile: false };
}
async function quickTailorForTab(tabId) {
  const { baseProfile, profileData, resume, tailored, currentJob, settings } = await mergedAutofillProfile();
  if (!resume?.text) throw new Error('Upload your resume in Shortlist → Profile first.');
  const targetJob = await resolveTargetJob(tabId, currentJob);
  if (!targetJob?.url || !targetJob?.description) throw new Error('Open a job posting first so Shortlist knows what to tailor for.');
  const jobA = analyzeJob(targetJob);
  const effProf = effectiveProfile(resume, baseProfile, profileData);
  const scoreOf = m => matchJob(jobA, { text: modelToText(m), sections: modelSections(m), profile: effProf }).score;
  const model = tailored[targetJob.url]
    ? JSON.parse(JSON.stringify(tailored[targetJob.url]))
    : parseResumeModel(resume.rich || resume.text, { serif: resume.serif, pages: resume.pages, pageSize: resume.pageSize?.name });
  const before = scoreOf(model);

  // Fast, format-preserving background tailor (<50ms, no new tab needed).
  alignHeadline(model, jobA);
  let m = matchJob(jobA, { text: modelToText(model), sections: modelSections(model), profile: effProf });
  const extra = missingFromResume(model, profileData || {}, jobA);
  if (extra.roles.length && m.years.required != null && m.years.candidate < m.years.required) {
    extra.roles.slice(0, 2).forEach(r => addEntry(model, 'experience', r.text, { top: r.current }));
  }
  if (extra.projects.length && scoreOf(model) < 90) {
    extra.projects.slice(0, 1).forEach(r => addEntry(model, 'projects', r.text));
  }
  m = matchJob(jobA, { text: modelToText(model), sections: modelSections(model), profile: effProf });
  if (m.score < 92) {
    const impRank = { must: 3, important: 2, nice: 1 };
    const candidates = m.skills
      .filter(s => s.status === 'missing' || s.status === 'related' || s.status === 'implied')
      .sort((a, b) => (a.generic ? 1 : 0) - (b.generic ? 1 : 0) || (impRank[b.importance] || 0) - (impRank[a.importance] || 0) || b.weight - a.weight);
    for (const s of candidates) {
      addSkills(model, [s.name]);
      if (scoreOf(model) >= 92 && s.importance !== 'must') break;
    }
  }
  m = matchJob(jobA, { text: modelToText(model), sections: modelSections(model), profile: effProf });
  const missingKws = m.keywords.filter(k => !k.found);
  setSummary(model, templateSummary({ profile: baseProfile, match: m, jobA, model, keywords: missingKws }));
  m = matchJob(jobA, { text: modelToText(model), sections: modelSections(model), profile: effProf });
  reorderSkills(model, m.skills.filter(s => s.status === 'matched' || s.status === 'implied').sort((a, b) => b.weight - a.weight).map(s => s.name));
  prioritizeBullets(model, jobA);
  dedupeModel(model);

  const after = scoreOf(model);
  model._meta = { company: targetJob.company || '', title: targetJob.title || '', at: Date.now() };
  const storeKey = normJobUrl(targetJob.url) || targetJob.url;
  const nextTailored = { ...tailored, [storeKey]: model };
  await chrome.storage.local.set({ tailored: nextTailored, currentJob: targetJob });
  const fileName = `${formatResumeFilename(model, targetJob, settings?.resumeNameFmt || 'name_role')}.docx`;
  return { ok: true, before, after, fileName, jobUrl: targetJob.url, title: targetJob.title || '' };
}
// Middle / preferred / other names, and fields the user cleared last time: never guessed by screening answers or AI.
const NO_GUESS_KEYS = ['middle', 'preferred', 'otherName', 'skip'];

/** The user's own corrections to earlier autofills (lib/field-memory.js), in the form the page scripts read. */
async function learnedFields(settings) {
  if (settings?.learnFromEdits === false) return {};
  const { fieldMemory = {} } = await chrome.storage.local.get('fieldMemory');
  return learnedForInjection(fieldMemory);
}

async function scanTab(tabId) {
  const { profile, baseProfile, profileData, resume, resumes, accounts, photo, tailored, currentJob, settings } = await mergedAutofillProfile();
  const resMeta = await resolveResumeForTab(tabId, resume, tailored, currentJob, settings, false, resumes, baseProfile, profileData);
  const targetJob = await resolveTargetJob(tabId, currentJob);
  const scanOpts = {
    hasResume: resMeta.hasFile,
    resumeName: resMeta.name,
    hasPhoto: !!photo?.dataURL,
    photoName: photo?.name || '',
    hasPassword: true,
    learned: await learnedFields(settings),
  };
  const res = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: scanForm, args: [profile, scanOpts] }).catch(() => []);
  const frames = res.filter(r => r.result).map(r => ({ ...r.result, frameId: r.frameId }));
  frames.sort((a, b) => RANK[b.kind] - RANK[a.kind] || b.empty - a.empty);
  const best = frames[0] || { kind: 'none', actions: [], fields: [], host: '' };
  const actions = frames.flatMap(f => (f.actions || []).map(a => ({ ...a, frameId: f.frameId })));
  const signupAction = actions.find(a => a.isSignup) || null;
  const rawFields = frames.flatMap(f => (f.fields || []).map(fld => ({ ...fld, frameId: f.frameId })));
  // Enrich unmatched screening questions (e.g. frontend/backend/database tech stack) using tailored resume + JD.
  const tailoredModel = targetJob?.url ? tailored[targetJob.url] : null;
  const tailoredText = tailoredModel ? modelToText(tailoredModel) : '';
  const knowledge = resume?.text ? buildCandidateKnowledge({ resumeText: resume.text, tailoredText, job: targetJob, profile }) : null;
  let screeningHits = 0;
  const fields = rawFields.map(fld => {
    if (knowledge && fld.status === 'missing' && fld.controlType !== 'file' && !NO_GUESS_KEYS.includes(fld.matchedKey)) {
      const ans = answerScreeningQuestion(fld.label, knowledge);
      if (ans) {
        screeningHits++;
        return { ...fld, status: 'ready', matchedKey: 'screening', proposedValue: ans, checked: true, source: 'resume' };
      }
    }
    return fld;
  });
  const kind = (best.kind === 'none' && screeningHits > 0) ? 'application' : best.kind;
  const coverLetter = {
    text: frames.some(f => f.coverLetter?.text),
    file: frames.some(f => f.coverLetter?.file),
  };
  const acc = accounts[best.host];
  const canQuickTailor = !resMeta.tailored && !!resume?.text && !!(targetJob?.url && targetJob?.description);
  const steps = await getTabSteps(tabId);
  const resumeAccept = frames.map(f => f.resumeAccept).find(Boolean) || '';
  return { ...best, kind, actions, signupAction, coverLetter, fields, steps, resumeAccept, tailoredResume: resMeta.tailored, resumeName: resMeta.name, canQuickTailor, tailorJobTitle: targetJob?.title || '', terms: frames.some(f => f.terms), account: acc ? { email: acc.email, at: acc.at } : null };
}

async function coverLetterForTab(tabId, { userPrompt = '' } = {}) {
  const { baseProfile, profileData, resume, tailored, currentJob, settings } = await mergedAutofillProfile();
  if (!resume?.text) throw new Error('Upload your resume in Shortlist → Profile first.');
  const targetJob = await resolveTargetJob(tabId, currentJob);
  const jobA = targetJob?.description ? analyzeJob(targetJob) : { title: targetJob?.title || '', company: targetJob?.company || '', text: '', lines: [], skills: new Map(), years: {}, keywords: [] };
  const effProf = effectiveProfile(resume, baseProfile, profileData);
  const model = (targetJob?.url && tailored[targetJob.url])
    ? tailored[targetJob.url]
    : parseResumeModel(resume.rich || resume.text, { serif: resume.serif, pages: resume.pages, pageSize: resume.pageSize?.name });
  const m = matchJob(jobA, { text: modelToText(model), sections: modelSections(model), profile: effProf });
  const highlights = relevantEntries(model, jobA).slice(0, 3);

  let body = '', usedAI = false;
  if (settings?.useAI !== false) {
    try {
      const avail = await aiAvailability();
      if (avail === 'available') {
        body = (await aiCoverLetter({ jobA, resumeText: modelToText(model), profile: baseProfile, match: m, highlights, userPrompt })).trim();
        body = toPlainText(body, { multiline: true });
        usedAI = !!body;
      }
    } catch { /* fall back to template below */ }
  }
  if (!body) body = templateLetter({ model, jobA, match: m, profile: baseProfile });

  const meta = { ...defaultLetterMeta(jobA), body };
  if (targetJob?.url) {
    const { letters = {} } = await chrome.storage.local.get('letters');
    letters[targetJob.url] = meta;
    await chrome.storage.local.set({ letters });
  }

  const fileName = `${formatResumeFilename(model, targetJob, settings?.resumeNameFmt || 'name_role', { letter: true })}.docx`;
  const dataURL = await blobToDataURL(letterToDocx(model, meta), DOCX_MIME);
  const res = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: fillCoverLetter,
    args: [body, { dataURL, name: fileName }],
  }).catch(() => []);
  const textFilled = res.reduce((a, r) => a + (r.result?.textFilled || 0), 0);
  const fileAttached = res.reduce((a, r) => a + (r.result?.fileAttached || 0), 0);
  return { ok: true, body, fileName, textFilled, fileAttached, usedAI };
}

async function autofillTab(tabId, opts = {}) {
  const scan = await scanTab(tabId);
  const { profile, baseProfile, profileData, resume, resumes, accounts, photo, tailored, currentJob, settings } = await mergedAutofillProfile();
  let password = null, generated = false;
  if (scan.kind === 'signup' && scan.host) {
    const existing = accounts[scan.host];
    password = existing?.password || generatePassword();
    generated = !existing;
    accounts[scan.host] = { email: profile.email || existing?.email || '', password, at: existing?.at || Date.now() };
    await chrome.storage.local.set({ accounts });
  } else if (scan.kind === 'signin') password = accounts[scan.host]?.password || null;
  const preferPdf = !!(scan.resumeAccept && /pdf/i.test(scan.resumeAccept) && !/docx?|wordprocessingml/i.test(scan.resumeAccept));
  const resolved = await resolveResumeForTab(tabId, resume, tailored, currentJob, settings, true, resumes, baseProfile, profileData, preferPdf);
  const file = resolved.dataURL ? { dataURL: resolved.dataURL, name: resolved.name } : null;

  // Collect deterministic screening answers (already enriched in scanTab) + optional on-device AI answers.
  const selectedSet = Array.isArray(opts.selectedIds) ? new Set(opts.selectedIds) : null;
  const customAnswers = {};
  for (const f of (scan.fields || [])) {
    if (f.matchedKey === 'screening' && f.proposedValue && f.id && (!selectedSet || selectedSet.has(f.id))) {
      customAnswers[f.id] = f.proposedValue;
    }
  }
  let aiMapped = 0;
  const unmatchedFields = (scan.fields || []).filter(f =>
    f.status === 'missing' && f.id && !customAnswers[f.id] && (!selectedSet || selectedSet.has(f.id)) && f.controlType !== 'file' && !NO_GUESS_KEYS.includes(f.matchedKey)
  );
  if (opts.smartAI && unmatchedFields.length) {
    try {
      const avail = await aiAvailability();
      if (avail === 'available') {
        const targetJob = await resolveTargetJob(tabId, currentJob);
        const jobA = targetJob?.description ? analyzeJob(targetJob) : null;
        const tailoredModel = targetJob?.url ? tailored[targetJob.url] : null;
        const rText = tailoredModel ? modelToText(tailoredModel) : (resume?.text || '');
        const ac = new AbortController();
        const tmr = setTimeout(() => ac.abort(), 12000);
        try {
          const mapped = await aiMapFormFields({ jobA, resumeText: rText, profile, fields: unmatchedFields }, { signal: ac.signal });
          if (mapped && typeof mapped === 'object') {
            for (const [id, value] of Object.entries(mapped)) {
              const val = value != null ? String(value).trim() : '';
              if (id && val && !customAnswers[id]) {
                customAnswers[id] = val;
                aiMapped++;
              }
            }
          }
        } catch {}
        clearTimeout(tmr);
      }
    } catch {}
  } else if (!opts.smartAI) {
    const openQuestions = unmatchedFields.filter(f => shouldAskAI(f.label)).slice(0, 3);
    if (openQuestions.length && resume?.text && settings?.useAI !== false) {
      try {
        const avail = await aiAvailability();
        if (avail === 'available') {
          const targetJob = await resolveTargetJob(tabId, currentJob);
          const jobA = targetJob?.description ? analyzeJob(targetJob) : null;
          const tailoredModel = targetJob?.url ? tailored[targetJob.url] : null;
          const rText = tailoredModel ? modelToText(tailoredModel) : resume.text;
          for (const q of openQuestions) {
            const ac = new AbortController();
            const tmr = setTimeout(() => ac.abort(), 6500);
            try {
              const ans = (await aiShortAnswer({ jobA, resumeText: rText, question: q.label, profile }, { signal: ac.signal })).trim();
              if (ans) customAnswers[q.id] = ans;
            } catch {}
            clearTimeout(tmr);
          }
        }
      } catch {}
    }
  }

  const fillOpts = {
    password,
    photo: photo?.dataURL ? photo : null,
    selectedIds: Array.isArray(opts.selectedIds) ? opts.selectedIds : null,
    overwrite: !!opts.overwrite,
    agreeTerms: opts.agreeTerms === true, // consent boxes are the user's to tick
    customAnswers,
    learned: await learnedFields(settings),
    learn: settings?.learnFromEdits !== false,
  };
  const res = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: autofillPage, args: [profile, file, fillOpts] }).catch(e => { throw new Error('Can’t access this page: ' + e.message); });
  const t = res.reduce((a, r) => ({
    photo: (a.photo || 0) + (r.result?.photoAttached || 0),
    filled: a.filled + (r.result?.filled || 0),
    attached: a.attached + (r.result?.attached || 0),
    passwordFilled: a.passwordFilled + (r.result?.passwordFilled || 0),
    terms: a.terms + (r.result?.terms || 0),
    canUndo: a.canUndo || !!r.result?.canUndo,
    fields: a.fields.concat((r.result?.fields || []).map(f => ({ ...f, frameId: r.frameId }))),
  }), { filled: 0, attached: 0, passwordFilled: 0, terms: 0, canUndo: false, fields: [] });
  const steps = await getTabSteps(tabId);
  return { ...t, aiMapped, steps, stepName: scan.stepName, tailoredAttached: !!(t.attached && resolved.tailored), resumeName: resolved.name, kind: scan.kind, host: scan.host, generated, usedSaved: scan.kind === 'signin' && !!password, noEmail: !profile.email, actions: scan.actions };
}

const SMART_NEXT_RE = /^(next|continue|save\s*(&|and)\s*continue|save\s*(&|and)\s*next|proceed|review(\s+application)?)$/i;
const SMART_SUBMIT_RE = /\b(submit|send\s+application|confirm\s+and\s+submit|apply\s+now|complete\s+application)\b/i;

async function smartStepForTab(tabId) {
  const fill = await autofillTab(tabId, { smartAI: true });
  const actions = fill.actions || [];
  // A terms / consent box is still open: stop here so the user ticks it, instead of pressing Next past it.
  if (fill.terms > 0) return { ok: true, ...fill, advanced: false, readyToSubmit: false, waitingForConsent: true };
  const nextBtn = actions.find(a => {
    const lbl = String(a?.label || '').trim();
    return lbl && SMART_NEXT_RE.test(lbl) && !SMART_SUBMIT_RE.test(lbl);
  });
  if (nextBtn) {
    const r = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [nextBtn.frameId ?? 0] },
      func: clickAction,
      args: [nextBtn.key],
    }).catch(() => []);
    if (r?.[0]?.result) {
      await recordTabStep(tabId, 'Smart step: ' + nextBtn.label);
      return { ok: true, ...fill, advanced: true, nextLabel: nextBtn.label };
    }
  }
  const submitBtn = actions.find(a => SMART_SUBMIT_RE.test(String(a?.label || '').trim()));
  if (submitBtn) {
    return { ok: true, ...fill, advanced: false, readyToSubmit: true, submitLabel: submitBtn.label };
  }
  return { ok: true, ...fill, advanced: false, readyToSubmit: false };
}

let agentAbort = null, agentRunning = false;

function sleep(ms, signal = null) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve();
    const onAbort = () => { clearTimeout(t); resolve(); };
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function saveAgentState(st) {
  await chrome.storage.session.set({ visualAgent: st }).catch(() => {});
}

async function waitTabComplete(tabId, timeoutMs = 8000, signal = null) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !signal?.aborted) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return;
    if (tab.status === 'complete') break;
    await sleep(250, signal);
  }
  if (!signal?.aborted) await sleep(500, signal);
}

async function captureCleanScreenshot(tabId, windowId) {
  await chrome.tabs.sendMessage(tabId, { type: 'agent-capture-prep', hide: true }, { frameId: 0 }).catch(() => {});
  try {
    await sleep(60);
    return await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 78 });
  } finally {
    await chrome.tabs.sendMessage(tabId, { type: 'agent-capture-prep', hide: false }, { frameId: 0 }).catch(() => {});
  }
}

async function resolveCuaServer() {
  const engine = await getActiveAIEngine().catch(() => null);
  if (engine?.cua?.available) return engine.cua;
  const p = await probeLocalAI('', { autoDiscover: true }).catch(() => null);
  if (p?.ok) return { baseUrl: p.baseUrl, model: p.activeModel, label: p.activeModel };
  return null;
}

async function visualStepForTab(tabId, { goal = '', history = [] } = {}) {
  const cua = await resolveCuaServer();
  if (!cua) throw new Error('No local vision server (e.g. mlx_vlm.server on 127.0.0.1:8080) detected.');

  const tab = await chrome.tabs.get(tabId);
  const screenshotDataUrl = await captureCleanScreenshot(tabId, tab.windowId);
  const vpRes = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => ({ w: window.innerWidth, h: window.innerHeight }),
  }).catch(() => []);
  const viewport = vpRes?.[0]?.result || { w: 1280, h: 800 };
  const { profile } = await mergedAutofillProfile();

  const ac = new AbortController();
  const tmr = setTimeout(() => ac.abort(), 25000);
  let act;
  try {
    act = await askVisualStep({
      screenshotDataUrl,
      goal: goal || 'Advance this job application form one step (fill visible fields or click Next/Continue). Stop before final Submit.',
      currentUrl: tab.url || '',
      history,
      profile,
      viewport,
      baseUrl: cua.baseUrl,
      model: cua.model,
    }, { signal: ac.signal });
  } finally {
    clearTimeout(tmr);
  }

  if (act.action === 'pause_for_user' || act.action === 'done') {
    return {
      ok: true,
      action: act.action,
      reason: act.reason || act.thought || 'Paused for your review.',
      thought: act.thought || '',
      model: cua.model,
    };
  }

  const execRes = (await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    func: executeVisualAction,
    args: [act],
  }))?.[0]?.result || {};

  if (execRes.pausedForConsent) {
    return {
      ok: true,
      action: 'pause_for_user',
      pausedForSubmit: true,
      target: execRes.label,
      reason: `Paused at "${execRes.label}". Agreeing to terms or consent is your step: tick it yourself, then continue.`,
      thought: act.thought || '',
      model: cua.model,
    };
  }
  if (execRes.pausedForSubmit) {
    return {
      ok: true,
      action: 'pause_for_user',
      pausedForSubmit: true,
      target: execRes.label,
      reason: `Paused before "${execRes.label}" — review and click Submit yourself.`,
      thought: act.thought || '',
      model: cua.model,
    };
  }
  if (execRes.ok) {
    await recordTabStep(tabId, `Visual: ${act.action} ${execRes.label || ''}`.trim());
  }
  return {
    ok: !!execRes.ok,
    action: act.action,
    target: execRes.label || '',
    text: act.text || '',
    thought: act.thought || '',
    error: execRes.error || '',
    model: cua.model,
  };
}

async function runVisualAgentLoop({ tabId, goal, maxSteps = 12, resumeState = null } = {}) {
  try { agentAbort?.abort(); } catch {}
  const ac = new AbortController();
  agentAbort = ac;
  agentRunning = true;

  const cap = Math.max(1, Number(maxSteps) || resumeState?.maxSteps || 12);
  const resolvedGoal = String(goal || resumeState?.goal || '').trim()
    || 'Advance this job application form. Stop before final Submit.';

  const cua = await resolveCuaServer();
  if (!cua) {
    const errState = {
      status: 'error',
      goal: resolvedGoal,
      tabId,
      step: resumeState?.step || 0,
      maxSteps: cap,
      model: '',
      reason: 'No local vision server (mlx_vlm.server on 127.0.0.1:8080) detected.',
      steps: Array.isArray(resumeState?.steps) ? [...resumeState.steps] : [],
    };
    await saveAgentState(errState);
    if (agentAbort === ac) { agentRunning = false; agentAbort = null; }
    return errState;
  }

  const state = resumeState
    ? {
        ...resumeState,
        status: 'running',
        goal: resolvedGoal,
        tabId: tabId ?? resumeState.tabId,
        maxSteps: cap,
        model: cua.model || resumeState.model || '',
        reason: '',
        steps: Array.isArray(resumeState.steps) ? [...resumeState.steps] : [],
      }
    : {
        status: 'running',
        goal: resolvedGoal,
        tabId,
        step: 0,
        maxSteps: cap,
        model: cua.model || '',
        reason: '',
        steps: [],
      };

  try {
    await saveAgentState(state);

    while (agentRunning && !ac.signal.aborted && state.step < state.maxSteps) {
      state.step += 1;
      state.status = 'running';
      await saveAgentState(state);

      const tab = await chrome.tabs.get(state.tabId).catch(() => null);
      if (!tab) {
        state.status = 'error';
        state.reason = 'Target tab is no longer open.';
        await saveAgentState(state);
        break;
      }

      const screenshotDataUrl = await captureCleanScreenshot(state.tabId, tab.windowId);
      if (ac.signal.aborted) break;

      const vpRes = await chrome.scripting.executeScript({
        target: { tabId: state.tabId },
        func: () => ({ w: window.innerWidth, h: window.innerHeight }),
      }).catch(() => []);
      const viewport = vpRes?.[0]?.result || { w: 1280, h: 800 };
      const { profile } = await mergedAutofillProfile();
      const history = state.steps.slice(-8).map(s => ({
        step: s.step,
        action: s.action,
        target: s.target,
        thought: s.thought,
        status: s.status,
      }));

      const stepAc = new AbortController();
      const onParentAbort = () => stepAc.abort();
      ac.signal.addEventListener('abort', onParentAbort, { once: true });
      const tmr = setTimeout(() => stepAc.abort(), 45000);
      let act;
      try {
        act = await askVisualStep({
          screenshotDataUrl,
          goal: state.goal,
          currentUrl: tab.url || '',
          history,
          profile,
          viewport,
          baseUrl: cua.baseUrl,
          model: cua.model,
        }, { signal: stepAc.signal });
      } finally {
        clearTimeout(tmr);
        ac.signal.removeEventListener('abort', onParentAbort);
      }

      if (ac.signal.aborted) break;

      const action = String(act?.action || '').trim();
      const thought = String(act?.thought || '').trim();

      if (action === 'visit_url') {
        const url = String(act.url || '').trim();
        if (!/^https?:\/\//i.test(url)) {
          state.steps.push({ step: state.step, action: 'visit_url', target: url, thought: thought || 'Invalid URL', status: 'error', at: Date.now() });
          await saveAgentState(state);
          await sleep(500, ac.signal);
          continue;
        }
        await chrome.tabs.update(state.tabId, { url });
        await waitTabComplete(state.tabId, 8000, ac.signal);
        state.steps.push({ step: state.step, action: 'visit_url', target: url, thought, status: 'ok', at: Date.now() });
        await saveAgentState(state);
      } else if (action === 'web_search') {
        const query = String(act.query || act.text || '').trim();
        const url = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
        await chrome.tabs.update(state.tabId, { url });
        await waitTabComplete(state.tabId, 8000, ac.signal);
        state.steps.push({ step: state.step, action: 'web_search', target: query, thought, status: 'ok', at: Date.now() });
        await saveAgentState(state);
      } else if (action === 'history_back') {
        await chrome.tabs.goBack(state.tabId).catch(() => {});
        await waitTabComplete(state.tabId, 8000, ac.signal);
        state.steps.push({ step: state.step, action: 'history_back', target: 'Previous page', thought, status: 'ok', at: Date.now() });
        await saveAgentState(state);
      } else if (action === 'wait') {
        const secs = Math.max(0.5, Math.min(15, Number(act.seconds) || 2));
        await sleep(secs * 1000, ac.signal);
        state.steps.push({ step: state.step, action: 'wait', target: `${secs}s`, thought, status: 'ok', at: Date.now() });
        await saveAgentState(state);
      } else if (action === 'pause_for_user') {
        const reason = act.reason || thought || 'Paused for your review.';
        state.steps.push({ step: state.step, action: 'pause_for_user', target: '', thought: thought || reason, status: 'paused', at: Date.now() });
        state.status = 'paused';
        state.reason = reason;
        await saveAgentState(state);
        break;
      } else if (action === 'done') {
        const reason = act.reason || thought || 'Goal completed.';
        state.steps.push({ step: state.step, action: 'done', target: '', thought: thought || reason, status: 'done', at: Date.now() });
        state.status = 'done';
        state.reason = reason;
        await saveAgentState(state);
        break;
      } else if (action === 'click' || action === 'type' || action === 'press_key' || action === 'scroll') {
        const execRes = (await chrome.scripting.executeScript({
          target: { tabId: state.tabId, frameIds: [0] },
          func: executeVisualAction,
          args: [act],
        }).catch(e => [{ result: { ok: false, error: e?.message || String(e) } }]))?.[0]?.result || {};

        if (execRes.pausedForConsent) {
          state.steps.push({ step: state.step, action, target: execRes.label || 'Consent checkbox', thought, status: 'paused', at: Date.now() });
          state.status = 'paused';
          state.reason = `Paused at "${execRes.label}". Agreeing to terms or consent is your step: tick it yourself, then resume.`;
          await saveAgentState(state);
          break;
        }
        if (execRes.pausedForSubmit) {
          state.steps.push({ step: state.step, action, target: execRes.label || 'Submit', thought, status: 'paused', at: Date.now() });
          state.status = 'paused';
          state.reason = `Paused before "${execRes.label}" — review and click Submit yourself.`;
          await saveAgentState(state);
          break;
        }
        if (execRes.ok) {
          await recordTabStep(state.tabId, `Visual: ${action} ${execRes.label || ''}`.trim()).catch(() => {});
        }
        state.steps.push({
          step: state.step,
          action,
          target: execRes.label || act.text || act.key || act.direction || '',
          thought: thought || execRes.error || '',
          status: execRes.ok ? 'ok' : 'error',
          at: Date.now(),
        });
        await saveAgentState(state);
        await sleep(1100, ac.signal);
      } else {
        state.steps.push({ step: state.step, action: action || 'unknown', target: '', thought: thought || `Unsupported action: ${action}`, status: 'error', at: Date.now() });
        await saveAgentState(state);
        await sleep(500, ac.signal);
      }
    }

    if (ac.signal.aborted && state.status === 'running') {
      state.status = 'stopped';
      state.reason = state.reason || 'Stopped by user.';
      await saveAgentState(state);
    } else if (state.status === 'running' && state.step >= state.maxSteps) {
      state.status = 'paused';
      state.reason = `Reached ${state.maxSteps} steps — click Resume to continue.`;
      await saveAgentState(state);
    }
  } catch (err) {
    if (ac.signal.aborted) {
      state.status = 'stopped';
      state.reason = state.reason || 'Stopped by user.';
    } else {
      state.status = 'error';
      state.reason = err?.message || String(err);
    }
    await saveAgentState(state);
  } finally {
    if (agentAbort === ac) {
      agentRunning = false;
      agentAbort = null;
    }
  }
  return state;
}

async function inlineDraftAnswerForTab(tabId, { question = '', currentText = '', mode = 'default' } = {}) {
  const { profile, resume, tailored, currentJob, settings } = await mergedAutofillProfile();
  if (!resume?.text) return { ok: false, error: 'Upload your resume in Shortlist → Profile first.' };
  const targetJob = await resolveTargetJob(tabId, currentJob);
  const jobA = targetJob?.description ? analyzeJob(targetJob) : null;
  const tailoredModel = targetJob?.url ? tailored[targetJob.url] : null;
  const model = tailoredModel || parseResumeModel(resume.rich || resume.text, { serif: resume.serif, pages: resume.pages, pageSize: resume.pageSize?.name });
  const resumeText = tailoredModel ? modelToText(tailoredModel) : resume.text;
  const knowledge = buildCandidateKnowledge({ resumeText: resume.text, tailoredText: tailoredModel ? resumeText : '', job: targetJob, profile });

  // 1. Deterministic instant factual answer for standard screening questions in default mode.
  if (mode === 'default') {
    const screening = answerScreeningQuestion(question, knowledge);
    if (screening) return { ok: true, answer: screening, source: 'screening' };
  }

  // 2. Chrome built-in on-device AI (Gemini Nano) when enabled and available.
  const baseQuestion = String(question || '').trim() || 'Why are you a strong fit for this role?';
  let adjustedQuestion = baseQuestion;
  if (mode === 'shorter') {
    adjustedQuestion += currentText
      ? ` (Rewrite the draft below to be much shorter and tighter — 1-2 crisp sentences, max 30 words. Draft: "${currentText.slice(0, 600)}")`
      : ' (Keep the answer very concise: 1-2 crisp sentences, max 30 words.)';
  } else if (mode === 'technical') {
    adjustedQuestion += currentText
      ? ` (Rewrite the draft below to be more technical and concrete, naming specific tools, architecture, and measurable outcomes from the resume. Draft: "${currentText.slice(0, 600)}")`
      : ' (Be concrete and technical: emphasize specific technologies, architecture, and measurable impact from the resume.)';
  }
  if (settings?.useAI !== false) {
    try {
      const avail = await aiAvailability();
      if (avail === 'available') {
        const ac = new AbortController();
        const tmr = setTimeout(() => ac.abort(), 10000);
        try {
          const ans = (await aiShortAnswer({ jobA, resumeText, question: adjustedQuestion, profile }, { signal: ac.signal })).trim();
          if (ans) return { ok: true, answer: toPlainText(ans, { multiline: true }), source: 'ai' };
        } finally {
          clearTimeout(tmr);
        }
      }
    } catch {}
  }

  // 3. Deterministic tailored fallback from matching skills + top relevant resume bullet + job title/company.
  const lowerLead = s => (s.length > 1 && s[0] >= 'A' && s[0] <= 'Z' && s[1] >= 'a' && s[1] <= 'z') ? s[0].toLowerCase() + s.slice(1) : s;
  const company = sanitizeCompany(targetJob?.company || jobA?.company || '');
  const role = String(targetJob?.title || jobA?.title || '').trim();
  const jdMatched = knowledge.allSkills.filter(s => knowledge.jdSkills.has(s.name) && !s.generic).map(s => s.name);
  const coreSkills = knowledge.allSkills.filter(s => !s.generic && s.cat !== 'Soft skills' && s.cat !== 'Practices').map(s => s.name);
  const topSkills = (jdMatched.length ? jdMatched : coreSkills).slice(0, mode === 'technical' ? 6 : 4);
  const skillPhrase = topSkills.length > 1
    ? `${topSkills.slice(0, -1).join(', ')} and ${topSkills[topSkills.length - 1]}`
    : (topSkills[0] || '');
  const highlights = (jobA ? relevantEntries(model, jobA) : []).filter(Boolean);
  const fallbackBullet = resumeText.split('\n').map(l => l.trim()).find(l => /^[-•*]\s+\S{20,}/.test(l)) || '';
  const bullet = (highlights[0] || fallbackBullet).replace(/^[-•*\s]+/, '').replace(/\.+$/, '').trim();
  const yearsBit = knowledge.years ? `${knowledge.years}+ years of experience` : 'hands-on experience';
  const roleBit = role ? `the ${role} role${company ? ` at ${company}` : ''}` : (company ? `your team at ${company}` : 'this role');
  const qLc = baseQuestion.toLowerCase();

  let draft = '';
  if (mode === 'shorter') {
    if (bullet && skillPhrase) draft = `With ${yearsBit} in ${skillPhrase}, I ${lowerLead(bullet)} and am excited to bring this to ${roleBit}.`;
    else if (skillPhrase) draft = `I bring ${yearsBit} working with ${skillPhrase} and would love to contribute to ${roleBit}.`;
    else draft = `I bring relevant ${yearsBit} and am excited to contribute to ${roleBit}.`;
  } else if (mode === 'technical') {
    const parts = [];
    if (skillPhrase) parts.push(`My core technical stack includes ${skillPhrase}${knowledge.years ? ` across ${knowledge.years}+ years of production engineering` : ''}.`);
    if (bullet) parts.push(`Most relevantly, I ${lowerLead(bullet)}.`);
    parts.push(`I am eager to apply this technical background to deliver reliable, high-impact work in ${roleBit}.`);
    draft = parts.join(' ');
  } else if (/\b(project|challenge|proud|accomplish|achieve|example)\b/i.test(qLc)) {
    const parts = [];
    if (bullet) parts.push(`A highlight from my recent work is when I ${lowerLead(bullet)}.`);
    if (skillPhrase) parts.push(`That work drew heavily on ${skillPhrase}, which maps directly to ${roleBit}.`);
    else parts.push(`That experience prepared me well to make an immediate impact in ${roleBit}.`);
    draft = parts.join(' ');
  } else {
    const parts = [];
    parts.push(`I am excited about ${roleBit} because it aligns closely with my ${yearsBit}${skillPhrase ? ` in ${skillPhrase}` : ''}.`);
    if (bullet) parts.push(`In my recent work, I ${lowerLead(bullet)}.`);
    parts.push(`I would love to bring that same ownership and execution to ${company || 'your team'}.`);
    draft = parts.join(' ');
  }
  return { ok: true, answer: draft, source: 'fallback' };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab?.id;
  const formTab = msg?.tabId ?? tabId;
  if (msg?.type === 'ai-proxy') {
    (async () => {
      if (msg.op === 'availability') return reply({ ok: true, state: await aiAvailability() });
      if (msg.op === 'engine') return reply({ ok: true, engine: await getActiveAIEngine() });
      if (msg.op === 'probe') return reply(await probeLocalAI(msg.baseUrl || '', { autoDiscover: !!msg.autoDiscover }));
      if (msg.op === 'ask') {
        const text = await ask(msg.system || '', msg.prompt || '', { schema: msg.schema, fill: msg.fill });
        return reply({ ok: true, text });
      }
      if (msg.op === 'download') {
        await downloadModel();
        return reply({ ok: true });
      }
      reply({ ok: false, error: 'Unknown AI op' });
    })().catch(e => reply({ ok: false, error: e?.message || String(e) }));
    return true;
  }
  if (msg?.type === 'local-ai-probe') {
    (async () => {
      clearLocalAICache();
      const res = await probeLocalAI(msg.baseUrl || '', { autoDiscover: !!msg.autoDiscover });
      reply(res);
    })().catch(e => reply({ ok: false, error: e?.message || String(e) }));
    return true;
  }
  if (msg?.type === 'form-scan' && formTab != null) { scanTab(formTab).then(reply, e => reply({ kind: 'none', error: e.message })); return true; }
  if (msg?.type === 'force-scan-form' && formTab != null) {
    chrome.tabs.sendMessage(formTab, { type: 'force-scan-form' }, { frameId: 0 }).then(() => reply({ ok: true }), () => reply({ ok: false }));
    return true;
  }
  if (msg?.type === 'form-changed' && tabId != null) { chrome.runtime.sendMessage({ type: 'form-changed', tabId }).catch(() => {}); return; }
  if (msg?.type === 'learn-profile-field' && msg.field && typeof msg.value === 'string') {
    (async () => {
      const ALLOWED = new Set(['noticePeriod', 'currentSalary', 'expectedSalary', 'phone', 'location', 'currentCompany', 'targetTitle', 'linkedin', 'github', 'portfolio', 'jobSource']);
      const LABELS = { noticePeriod: 'Notice period', currentSalary: 'Current CTC', expectedSalary: 'Expected CTC', phone: 'Phone', location: 'Location', currentCompany: 'Current company', targetTitle: 'Target title', linkedin: 'LinkedIn', github: 'GitHub', portfolio: 'Portfolio', jobSource: 'Job source' };
      const val = msg.value.trim().slice(0, 80);
      if (!ALLOWED.has(msg.field) || !val) return reply({ saved: false });
      const { profile = {} } = await chrome.storage.local.get('profile');
      const prev = String(profile[msg.field] || '').trim();
      const alwaysUpdate = msg.field === 'noticePeriod' || msg.field === 'currentSalary' || msg.field === 'expectedSalary';
      if (prev === val || (prev && !alwaysUpdate)) return reply({ saved: false });
      profile[msg.field] = val;
      await chrome.storage.local.set({ profile });
      reply({ saved: true, label: LABELS[msg.field] || msg.field, value: val });
    })().catch(() => reply({ saved: false }));
    return true;
  }
  if (msg?.type === 'autofill' && formTab != null) { autofillTab(formTab, { selectedIds: msg.selectedIds, overwrite: msg.overwrite, smartAI: !!msg.smartAI }).then(reply, e => reply({ error: e.message })); return true; }
  if (msg?.type === 'smart-step' && formTab != null) { smartStepForTab(formTab).then(reply, e => reply({ ok: false, error: e.message })); return true; }
  if (msg?.type === 'visual-step' && formTab != null) { visualStepForTab(formTab, { goal: msg.goal || '', history: msg.history || [] }).then(reply, e => reply({ ok: false, error: e.message })); return true; }
  if (msg?.type === 'agent-start') {
    (async () => {
      let targetTab = formTab;
      if (targetTab == null) {
        const [t] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
        targetTab = t?.id ?? null;
      }
      if (targetTab == null) return reply({ ok: false, error: 'No active tab.' });
      const goal = String(msg.goal || '').trim();
      const maxSteps = Math.max(1, Number(msg.maxSteps) || 12);
      runVisualAgentLoop({ tabId: targetTab, goal, maxSteps }).catch(() => {});
      reply({ ok: true });
    })().catch(e => reply({ ok: false, error: e?.message || String(e) }));
    return true;
  }
  if (msg?.type === 'agent-resume') {
    (async () => {
      const { visualAgent } = await chrome.storage.session.get('visualAgent');
      if (!visualAgent) return reply({ ok: false, error: 'No visual agent session to resume.' });
      let targetTab = msg.tabId ?? visualAgent.tabId ?? formTab;
      if (targetTab == null) {
        const [t] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
        targetTab = t?.id ?? null;
      }
      if (targetTab == null) return reply({ ok: false, error: 'No target tab.' });
      const extra = Math.max(1, Number(msg.extraSteps) || 10);
      const maxSteps = visualAgent.step >= visualAgent.maxSteps
        ? visualAgent.maxSteps + extra
        : visualAgent.maxSteps;
      runVisualAgentLoop({
        tabId: targetTab,
        goal: msg.goal || visualAgent.goal,
        maxSteps,
        resumeState: { ...visualAgent, maxSteps },
      }).catch(() => {});
      reply({ ok: true });
    })().catch(e => reply({ ok: false, error: e?.message || String(e) }));
    return true;
  }
  if (msg?.type === 'agent-stop') {
    (async () => {
      agentRunning = false;
      try { agentAbort?.abort(); } catch {}
      agentAbort = null;
      const { visualAgent } = await chrome.storage.session.get('visualAgent');
      if (visualAgent) {
        await saveAgentState({ ...visualAgent, status: 'stopped', reason: 'Stopped by user.' });
      }
      reply({ ok: true });
    })().catch(e => reply({ ok: false, error: e?.message || String(e) }));
    return true;
  }
  if (msg?.type === 'agent-status') {
    chrome.storage.session.get('visualAgent')
      .then(({ visualAgent }) => reply({ ok: true, agent: visualAgent || null }))
      .catch(e => reply({ ok: false, error: e?.message || String(e) }));
    return true;
  }
  if (msg?.type === 'quick-tailor' && formTab != null) { quickTailorForTab(formTab).then(reply, e => reply({ ok: false, error: e.message })); return true; }
  if (msg?.type === 'cover-letter-fill' && formTab != null) { coverLetterForTab(formTab, { userPrompt: msg.userPrompt || '' }).then(reply, e => reply({ ok: false, error: e.message })); return true; }
  if (msg?.type === 'inline-draft-answer' && formTab != null) {
    inlineDraftAnswerForTab(formTab, { question: msg.question || '', currentText: msg.currentText || '', mode: msg.mode || 'default' })
      .then(reply, e => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === 'open-studio') {
    const hash = msg.hash || '';
    const openNewTab = () => chrome.tabs.create({ url: chrome.runtime.getURL('studio/studio.html' + hash) }).then(() => reply({ ok: true, overlay: false }), e => reply({ ok: false, error: e.message }));
    if (msg.newTab || formTab == null) { openNewTab(); return true; }
    chrome.tabs.sendMessage(formTab, { type: 'open-studio-overlay', hash }, { frameId: 0 })
      .then(r => { if (r?.ok) reply({ ok: true, overlay: true }); else openNewTab(); })
      .catch(() => openNewTab());
    return true;
  }
  if (msg?.type === 'page-action' && formTab != null) {
    chrome.scripting.executeScript({ target: { tabId: formTab, frameIds: [msg.frameId ?? 0] }, func: clickAction, args: [msg.key] })
      .then(async r => {
        if (r?.[0]?.result && msg.label) await recordTabStep(formTab, msg.label);
        reply({ ok: !!r?.[0]?.result });
      }, e => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === 'scroll-to-field' && formTab != null && msg.id) {
    chrome.scripting.executeScript({ target: { tabId: formTab, frameIds: [msg.frameId ?? 0] }, func: scrollToField, args: [msg.id] })
      .then(r => reply({ ok: !!r?.[0]?.result }), e => reply({ ok: false, error: e.message }));
    return true;
  }


  if (msg?.type === 'get-panel-state') {
    reply({ open: tabId != null && openPanelTabs.has(tabId) });
    return;
  }

  if (msg?.type === 'open-panel-with' && tabId != null) {
    chrome.storage.session.set({ pendingAction: msg.action });
    if (panelMode === 'drawer' && !msg.native) {
      chrome.tabs.sendMessage(tabId, { type: 'open-panel-drawer', action: msg.action || '' }, { frameId: 0 })
        .then(r => reply(r?.ok ? { ok: true, drawer: true } : { ok: false }))
        .catch(() => reply({ ok: false }));
      return true;
    }
    openNativeSidePanel(tabId).then(() => reply({ ok: true }), e => reply({ ok: false, error: e.message }));
    return true;
  }

  if (msg?.type === 'open-panel' && tabId != null) {
    if (panelMode === 'drawer' && !msg.native) {
      chrome.tabs.sendMessage(tabId, { type: 'open-panel-drawer' }, { frameId: 0 })
        .then(r => reply(r?.ok ? { ok: true, drawer: true } : { ok: false }))
        .catch(() => reply({ ok: false }));
      return true;
    }
    // Must be called synchronously inside the user-gesture-triggered message handler.
    openNativeSidePanel(tabId).then(() => reply({ ok: true }), e => reply({ ok: false, error: e.message }));
    return true;
  }

  if (msg?.type === 'no-job' && tabId != null) { setBadge(tabId, null); return; }

  // Tracker: explicit status change from the card or panel.
  if (msg?.type === 'track' && msg.job?.url) { upsertApp(msg.job, msg.patch || { status: 'applied' }).then(reply, e => reply({ error: e.message })); return true; }
  // A "thank you for applying" screen: mark the job last seen in this tab (or the job on this page) as applied.
  if (msg?.type === 'applied-confirmation' && tabId != null) {
    (async () => {
      // Job on this page, else the last job seen in this tab, else the most recent job you viewed (Apply often opens a new tab).
      let job = msg.job || await tabJob(tabId);
      if (!job) { const { history = [] } = await chrome.storage.local.get('history'); const h = history[0]; if (h && Date.now() - h.at < 3 * 3600e3) job = h; }
      if (!job?.url) return reply({ ok: false });
      const apps = await getApps(); const prev = apps[appKey(job.url)];
      if (prev && prev.status !== 'saved') return reply({ ok: false, already: prev.status });
      reply({ ok: true, app: await upsertApp(job, { status: 'applied', auto: true }) });
    })();
    return true;
  }

  // Apply Queue & Guided Autopilot runner.
  if (msg?.type === 'queue-get') {
    getQueueState()
      .then(({ queue, runner }) => reply({ ok: true, queue, runner, stats: queueStats(queue) }))
      .catch(e => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === 'queue-add') {
    (async () => {
      const { queue } = await getQueueState();
      const { queue: nextQueue, added } = enqueueJobs(queue, msg.items || []);
      await chrome.storage.local.set({ applyQueue: nextQueue });
      reply({ ok: true, added, queue: nextQueue, stats: queueStats(nextQueue) });
    })().catch(e => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === 'queue-update') {
    (async () => {
      const { queue } = await getQueueState();
      let nextQueue = queue;
      if (msg.action === 'done') {
        const prevMap = new Map(queue.map(x => [x.id, x]));
        nextQueue = updateQueueItem(queue, msg.id, { status: 'done' });
        const item = nextQueue.find(x => x.id === msg.id)
          || nextQueue.find(x => x.status === 'done' && prevMap.get(x.id)?.status !== 'done')
          || queue.find(x => x.id === msg.id || x.url === msg.id);
        if (item?.url) {
          await upsertApp({ url: item.url, title: item.title, company: item.company }, { status: 'applied' }).catch(() => {});
        }
      } else if (msg.action === 'skipped' || msg.action === 'queued') {
        nextQueue = updateQueueItem(queue, msg.id, { status: msg.action });
      } else if (msg.action === 'remove') {
        nextQueue = removeQueueItem(queue, msg.id);
      } else if (msg.action === 'clear-done') {
        nextQueue = queue.filter(x => x.status !== 'done' && x.status !== 'skipped');
      } else if (msg.action === 'clear-all') {
        nextQueue = [];
        await chrome.storage.session.set({ queueRunner: { ...DEFAULT_RUNNER } });
      }
      await chrome.storage.local.set({ applyQueue: nextQueue });
      reply({ ok: true, queue: nextQueue, stats: queueStats(nextQueue) });
    })().catch(e => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === 'queue-bulk-from-tab') {
    (async () => {
      if (formTab == null) return reply({ ok: false, error: 'No active tab.' });
      const resp = await chrome.tabs.sendMessage(formTab, { type: 'get-scored-cards', minScore: msg.minScore ?? 75 }, { frameId: 0 }).catch(() => null);
      const cards = Array.isArray(resp?.cards) ? resp.cards : (Array.isArray(resp) ? resp : []);
      const { queue } = await getQueueState();
      const { queue: nextQueue, added } = enqueueJobs(queue, cards);
      await chrome.storage.local.set({ applyQueue: nextQueue });
      reply({ ok: true, added, found: cards.length, queue: nextQueue, stats: queueStats(nextQueue) });
    })().catch(e => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === 'queue-start') {
    (async () => {
      const { queue } = await getQueueState();
      const item = queue.find(x => x.status === 'in_progress') || queue.find(x => x.status === 'queued');
      if (!item) return reply({ ok: false, error: 'No queued jobs to run.' });
      const nextQueue = updateQueueItem(queue, item.id, { status: 'in_progress' });
      await chrome.storage.local.set({ applyQueue: nextQueue });
      const targetTabId = await navigateQueueTab(formTab, item.url);
      const runner = { active: true, currentId: item.id, tabId: targetTabId };
      await chrome.storage.session.set({ queueRunner: runner });
      const updatedItem = nextQueue.find(x => x.id === item.id) || { ...item, status: 'in_progress' };
      reply({ ok: true, item: updatedItem, runner, queue: nextQueue, stats: queueStats(nextQueue) });
    })().catch(e => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === 'queue-next') {
    (async () => {
      const { queue, runner } = await getQueueState();
      let nextQueue = queue;
      const currentId = runner.currentId || msg.id;
      if (currentId) {
        const curItem = nextQueue.find(x => x.id === currentId);
        nextQueue = updateQueueItem(nextQueue, currentId, { status: msg.skip ? 'skipped' : 'done' });
        if (!msg.skip && curItem?.url) {
          await upsertApp({ url: curItem.url, title: curItem.title, company: curItem.company }, { status: 'applied' }).catch(() => {});
        }
      }
      const next = nextQueuedItem(nextQueue, currentId);
      if (next) {
        nextQueue = updateQueueItem(nextQueue, next.id, { status: 'in_progress' });
        await chrome.storage.local.set({ applyQueue: nextQueue });
        const targetTabId = await navigateQueueTab(runner.tabId ?? formTab, next.url);
        const nextRunner = { active: true, currentId: next.id, tabId: targetTabId };
        await chrome.storage.session.set({ queueRunner: nextRunner });
        const nextItem = nextQueue.find(x => x.id === next.id) || { ...next, status: 'in_progress' };
        reply({ ok: true, finished: false, item: nextItem, runner: nextRunner, queue: nextQueue, stats: queueStats(nextQueue) });
      } else {
        await chrome.storage.local.set({ applyQueue: nextQueue });
        await chrome.storage.session.set({ queueRunner: { ...DEFAULT_RUNNER } });
        reply({ ok: true, finished: true, queue: nextQueue, stats: queueStats(nextQueue) });
      }
    })().catch(e => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === 'queue-stop') {
    (async () => {
      const { queue } = await getQueueState();
      const nextQueue = queue.map(x => x.status === 'in_progress' ? { ...x, status: 'queued' } : x);
      await chrome.storage.local.set({ applyQueue: nextQueue });
      await chrome.storage.session.set({ queueRunner: { ...DEFAULT_RUNNER } });
      reply({ ok: true, queue: nextQueue, stats: queueStats(nextQueue) });
    })().catch(e => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === 'schedule-test') {
    checkSchedule(true)
      .then(res => reply({ ok: true, ...res }))
      .catch(e => reply({ ok: false, error: e.message }));
    return true;
  }

  if (msg?.type === 'field-correction' && sender?.tab) {
    (async () => {
      const { fieldMemory = {}, settings = {} } = await chrome.storage.local.get(['fieldMemory', 'settings']);
      if (settings.learnFromEdits === false) return reply({ saved: false });
      const next = recordCorrection(fieldMemory, msg);
      if (next !== fieldMemory) await chrome.storage.local.set({ fieldMemory: next });
      reply({ saved: next !== fieldMemory });
    })().catch(() => reply({ saved: false }));
    return true;
  }

  if (msg?.type === 'refine-job' && msg.job) {
    (async () => {
      const { settings = {} } = await chrome.storage.local.get('settings');
      reply({ job: settings.useAI === false ? msg.job : await refineJob(msg.job) });
    })().catch(() => reply({ job: msg.job }));
    return true;
  }

  if (msg?.type === 'undo-autofill' && formTab != null) {
    chrome.scripting.executeScript({ target: { tabId: formTab, allFrames: true }, func: undoAutofill })
      .then(res => {
        const restored = res.reduce((a, r) => a + (r.result?.restored || 0), 0);
        reply({ ok: true, restored });
      }, e => reply({ ok: false, error: e.message }));
    return true;
  }

  if (msg?.type === 'score-cards' && Array.isArray(msg.cards)) {
    (async () => {
      const { resume, resumes = [], profile = {}, profileData = {}, history = [] } = await chrome.storage.local.get(['resume', 'resumes', 'profile', 'profileData', 'history']);
      const pool = allResumes(resume, resumes);
      if (!pool.length) return reply({ ok: false, noResume: true });
      const histByUrl = new Map();
      for (const h of history) {
        if (h?.url && typeof h.score === 'number') histByUrl.set(normJobUrl(h.url), h);
      }
      const scoreFullJob = fullJob => {
        const picked = pickBestResume(fullJob, resume, resumes, profile, profileData, false);
        if (!picked) return null;
        const m = picked.result;
        return {
          score: m.score,
          verdict: m.verdict,
          matched: m.skills.filter(s => s.status === 'matched' || s.status === 'implied').slice(0, 6).map(s => s.name),
          missing: m.skills.filter(s => s.status === 'missing' && !s.generic && s.importance !== 'nice').slice(0, 6).map(s => s.name),
          basis: 'full',
          bestResume: pool.length > 1 ? picked.best.label : '',
          ranked: pool.length > 1 ? picked.ranked.slice(0, 3) : [],
        };
      };

      const results = {};
      const toEnrich = [];
      for (const c of msg.cards.slice(0, 50)) {
        if (!c?.id || !c.title) continue;
        const canon = c.url ? normJobUrl(c.url) : '';
        // 1) Fast path: 48h full-JD cache (0ms, exact skills & match!)
        const cachedJd = canon ? await getCachedJD(canon) : null;
        if (cachedJd) {
          const fullRes = scoreFullJob({ title: cachedJd.title || c.title, company: cachedJd.company || c.company, description: cachedJd.description });
          if (fullRes) { results[c.id] = fullRes; continue; }
        }
        // 2) History fallback if user previously visited
        const cachedHist = canon ? histByUrl.get(canon) : null;
        if (cachedHist) {
          const s = cachedHist.score;
          const verdict = s >= 80 ? 'Strong match' : s >= 65 ? 'Good match' : s >= 50 ? 'Fair match' : s >= 35 ? 'Weak match' : 'Poor match';
          results[c.id] = { score: s, verdict, matched: [], missing: [], basis: 'full', bestResume: cachedHist.resumeLabel || '' };
          continue;
        }
        // 3) Instant preview + enqueue silent background full-JD fetch
        const picked = pickBestResume(c, resume, resumes, profile, profileData, true);
        if (picked) {
          const canFetch = !!(msg.enrich !== false && canon && /^https?:\/\//i.test(canon));
          results[c.id] = {
            ...picked.result,
            enriching: canFetch,
            bestResume: pool.length > 1 ? picked.best.label : '',
            ranked: pool.length > 1 ? picked.ranked.slice(0, 3) : [],
          };
          if (canFetch) toEnrich.push({ card: c, canon });
        }
      }
      reply({ ok: true, results });

      // Stream full-JD scores back to the tab as each background fetch resolves (max 25 per batch, paced per host).
      if (tabId != null && toEnrich.length) {
        const batch = toEnrich.slice(0, 25);
        for (const { card, canon } of batch) {
          fetchFullJD(canon, { title: card.title, company: card.company })
            .then(fullJob => {
              if (!fullJob?.description) {
                chrome.tabs.sendMessage(tabId, { type: 'card-score-done', id: card.id, url: card.url }, { frameId: 0 }).catch(() => {});
                return;
              }
              const fullRes = scoreFullJob({
                title: fullJob.title || card.title,
                company: fullJob.company || card.company,
                description: fullJob.description,
              });
              if (fullRes) {
                chrome.tabs.sendMessage(tabId, { type: 'card-score-update', id: card.id, url: card.url, result: fullRes }, { frameId: 0 }).catch(() => {});
              }
            })
            .catch(() => {});
        }
      }
    })().catch(e => reply({ ok: false, error: String(e) }));
    return true;
  }

  if (msg?.type === 'match' && msg.job) {
    (async () => {
      const { resume, resumes = [], profile = {}, profileData = {}, tailored = {}, settings = {} } = await data();
      const pool = allResumes(resume, resumes);
      let job = msg.job;
      // Never score the user's own resume, portfolio or profile pages as a job.
      const own = isOwnContent(job, (resume || pool[0])?.text, profile);
      if (own) { if (tabId != null) await setBadge(tabId, null); return reply({ state: 'not-job', reason: own }); }

      // Optional AI refinement of weak title / company / location (any site; grounded in the page text).
      if (settings?.useAI !== false) job = await refineJob(job);
      if (job?.url && job?.description && job.description.length >= 150) {
        putCachedJD(job.url, job).catch(() => {});
      }

      // Let an open side panel pick up the job instantly (SPA navigations like LinkedIn).
      chrome.runtime.sendMessage({ type: 'job-detected', tabId, job }).catch(() => {});
      if (!pool.length) {
        await setBadge(tabId, null);
        if (sender.frameId && tabId != null) chrome.tabs.sendMessage(tabId, { type: 'render', result: { state: 'noresume' }, job }, { frameId: 0 }).catch(() => {});
        return reply({ state: 'noresume' });
      }
      const savedTailored = job?.url ? tailored[job.url] : null;
      let m, bestLabel = '';
      if (savedTailored) {
        const resumeDoc = { text: modelToText(savedTailored), sections: modelSections(savedTailored), profile: effectiveProfile(resume || pool[0], profile, profileData) };
        m = matchJob(analyzeJob(job), resumeDoc);
      } else {
        const picked = pickBestResume(job, resume, resumes, profile, profileData, false);
        m = picked.result;
        if (pool.length > 1) bestLabel = picked.best.label;
      }
      if (tabId != null) await setBadge(tabId, m.score);
      const sum = summarize(job, m);
      if (bestLabel) sum.bestResume = bestLabel;
      // Job found inside an iframe (e.g. an embedded Greenhouse board): show the card in the top frame.
      if (sender.frameId && tabId != null) chrome.tabs.sendMessage(tabId, { type: 'render', result: sum, job }, { frameId: 0 }).catch(() => {});
      await rememberTabJob(tabId, job);
      const app = (await getApps())[appKey(job.url)];
      if (app) sum.app = { status: app.status, appliedAt: app.appliedAt };
      reply(sum);
    })().catch(e => reply({ state: 'error', error: String(e) }));
    return true;
  }
});

const aiMetaCache = new Map();

/**
 * Let the active text AI (Chrome Gemini Nano or a local model) fix the job's weak fields.
 * Runs only when the extractor marked a field weak, caps at 4s, caches per URL, and keeps only
 * values whose words appear on the page (see groundJobMeta). Without AI the job comes back unchanged.
 */
async function refineJob(job) {
  if (!needsExtractionClean(job)) return job;
  const cacheKey = job.url || job.title;
  let cleaned = aiMetaCache.get(cacheKey);
  if (cleaned === undefined) {
    try {
      if ((await aiAvailability()) === 'available') {
        const ac = new AbortController();
        const tmr = setTimeout(() => ac.abort(), 4000);
        try { cleaned = await aiNormalizeJobMeta(job, { signal: ac.signal }); }
        finally { clearTimeout(tmr); }
      }
    } catch { cleaned = null; }
    if (aiMetaCache.size > 40) aiMetaCache.clear();
    aiMetaCache.set(cacheKey, cleaned || null);
  }
  if (!cleaned || !(cleaned.title || cleaned.company || cleaned.location)) return job;
  const refined = Object.keys(cleaned).filter(k => cleaned[k] && cleaned[k] !== job[k]);
  return {
    ...job,
    title: cleaned.title || job.title,
    company: cleaned.company || job.company,
    location: cleaned.location || job.location,
    meta: { ...(job.meta || {}), refinedByAI: refined },
  };
}
