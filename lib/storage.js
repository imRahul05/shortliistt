// chrome.storage.local wrapper. All data stays on this device.
import { DEFAULT_SCHEDULE } from './queue.js';

export const DEFAULT_LOCAL_AI = { baseUrl: 'http://127.0.0.1:8080/v1', model: '', noThinking: true };
export const DEFAULT_SETTINGS = { widget: true, widgetPos: 'br', widgetStyle: 'dock', panelMode: 'drawer', inlineDraft: true, listBadges: true, useAI: true, aiProvider: 'auto', localAI: { ...DEFAULT_LOCAL_AI }, highlight: true, resumeNameFmt: 'name_role', schedule: { ...DEFAULT_SCHEDULE }, learnFromEdits: true, mutedHosts: [] };

export async function load(keys) {
  return chrome.storage.local.get(keys);
}
export async function save(obj) {
  return chrome.storage.local.set(obj);
}

export async function getState() {
  const s = await chrome.storage.local.get(['profile', 'resume', 'resumes', 'settings', 'history', 'currentJob', 'tailored', 'profileData', 'applyQueue']);
  const resume = s.resume || null;
  const resumes = Array.isArray(s.resumes) && s.resumes.length
    ? s.resumes
    : (resume?.text ? [{ ...resume, id: resume.id || 'r_default', label: resume.label || (resume.fileName || 'Default resume').replace(/\.\w+$/, '') }] : []);
  return {
    profile: s.profile || {},
    resume, // active/default resume: { id, label, text, fileName, fileType, fileData, sections, updatedAt }
    resumes, // up to 12 role-specific resume variants
    settings: { ...DEFAULT_SETTINGS, ...(s.settings || {}), localAI: { ...DEFAULT_LOCAL_AI, ...(s.settings?.localAI || {}) }, schedule: { ...DEFAULT_SCHEDULE, ...(s.settings?.schedule || {}) } },
    history: s.history || [],
    currentJob: s.currentJob || null,
    tailored: s.tailored || {}, // url -> model
    profileData: s.profileData || {}, // imported structured data: { work, education, projects, certifications, skills, years, sources }
    applyQueue: Array.isArray(s.applyQueue) ? s.applyQueue : [],
  };
}

export async function addHistory(entry) {
  const { history = [] } = await chrome.storage.local.get('history');
  const h = history.filter(x => x.url !== entry.url);
  h.unshift({ ...entry, at: Date.now() });
  await chrome.storage.local.set({ history: h.slice(0, 60) });
}

export function fileToDataURL(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
}
