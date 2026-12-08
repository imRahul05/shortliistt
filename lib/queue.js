// Apply Queue & Weekly/Daily Scheduled Routine helpers (pure ES module, zero dependencies).

export const MAX_QUEUE = 50;

export const DEFAULT_SCHEDULE = {
  enabled: false,
  days: [1], // 0=Sun, 1=Mon, ..., 6=Sat
  hour: 9,
  minute: 0,
  lastNotifiedDay: '',
};

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DROP_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'refid', 'trackingid', 'trk', 'eBP', 'ebp', 'ref', 'src', 'gh_src',
]);

/** Normalize a job URL so duplicate tracking links collapse to one queue item. */
export function normQueueUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const u = new URL(raw.trim());
    if (!/^https?:$/i.test(u.protocol)) return '';
    // Keep essential query keys (e.g. LinkedIn currentJobId, Indeed jk/vjk) while stripping tracking noise.
    const keep = new URLSearchParams();
    for (const [k, v] of u.searchParams.entries()) {
      if (!DROP_PARAMS.has(k.toLowerCase())) keep.append(k, v);
    }
    const qs = keep.toString();
    const path = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.origin}${path}${qs ? '?' + qs : ''}`;
  } catch {
    return raw.trim();
  }
}

/** Add one or more job cards/postings to the queue, preserving order and deduplicating by URL. */
export function enqueueJobs(queue = [], items = []) {
  const list = Array.isArray(queue) ? queue.map(x => ({ ...x })) : [];
  const byId = new Map(list.map(x => [x.id, x]));
  let added = 0;
  for (const raw of (Array.isArray(items) ? items : [items])) {
    if (!raw?.url) continue;
    const id = normQueueUrl(raw.url);
    if (!id) continue;
    if (byId.has(id)) {
      // Refresh score/title if better info arrived and re-queue if previously skipped.
      const ex = byId.get(id);
      if (typeof raw.score === 'number') ex.score = raw.score;
      if (raw.title && !ex.title) ex.title = raw.title;
      if (raw.company && !ex.company) ex.company = raw.company;
      if (raw.bestResume) ex.bestResume = raw.bestResume;
      if (ex.status === 'skipped') { ex.status = 'queued'; added++; }
      continue;
    }
    if (list.length >= MAX_QUEUE) break;
    const entry = {
      id,
      url: raw.url,
      title: String(raw.title || 'Job posting').trim().slice(0, 140),
      company: String(raw.company || '').trim().slice(0, 90),
      score: typeof raw.score === 'number' ? Math.max(0, Math.min(100, Math.round(raw.score))) : null,
      bestResume: String(raw.bestResume || '').trim().slice(0, 60),
      addedAt: raw.addedAt || Date.now(),
      status: 'queued',
      doneAt: null,
    };
    list.push(entry);
    byId.set(id, entry);
    added++;
  }
  return { queue: list, added };
}

export function updateQueueItem(queue = [], id, patch = {}) {
  const norm = normQueueUrl(id) || id;
  return (Array.isArray(queue) ? queue : []).map(item => {
    if (item.id !== norm && item.id !== id) return item;
    const next = { ...item, ...patch };
    if (patch.status === 'done' && !next.doneAt) next.doneAt = Date.now();
    return next;
  });
}

export function removeQueueItem(queue = [], id) {
  const norm = normQueueUrl(id) || id;
  return (Array.isArray(queue) ? queue : []).filter(item => item.id !== norm && item.id !== id);
}

/** Return the next item with status === 'queued' (optionally after a given id). */
export function nextQueuedItem(queue = [], afterId = null) {
  const list = Array.isArray(queue) ? queue : [];
  if (!list.length) return null;
  if (afterId) {
    const idx = list.findIndex(x => x.id === afterId);
    if (idx >= 0) {
      for (let i = idx + 1; i < list.length; i++) {
        if (list[i].status === 'queued') return list[i];
      }
    }
  }
  return list.find(x => x.status === 'queued') || null;
}

export function queueStats(queue = []) {
  const list = Array.isArray(queue) ? queue : [];
  let queued = 0, inProgress = 0, done = 0, skipped = 0;
  for (const x of list) {
    if (x.status === 'done') done++;
    else if (x.status === 'in_progress') inProgress++;
    else if (x.status === 'skipped') skipped++;
    else queued++;
  }
  return { total: list.length, queued, inProgress, done, skipped, remaining: queued + inProgress };
}

/** Format a local Date as YYYY-MM-DD. */
export function localDayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** True when the user's weekly/daily apply routine should notify now (at most once per scheduled day). */
export function isScheduleDue(schedule, now = new Date()) {
  if (!schedule?.enabled) return false;
  const days = Array.isArray(schedule.days) && schedule.days.length ? schedule.days : [1];
  if (!days.includes(now.getDay())) return false;
  const targetH = Number.isFinite(Number(schedule.hour)) ? Number(schedule.hour) : 9;
  const targetM = Number.isFinite(Number(schedule.minute)) ? Number(schedule.minute) : 0;
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const targetMins = targetH * 60 + targetM;
  if (nowMins < targetMins) return false;
  return schedule.lastNotifiedDay !== localDayKey(now);
}

/** Human-readable schedule summary, e.g. "Mon, Wed, Fri at 9:00 AM". */
export function formatScheduleLabel(schedule) {
  if (!schedule?.enabled) return 'Off';
  const days = [...new Set((Array.isArray(schedule.days) && schedule.days.length ? schedule.days : [1]).filter(d => d >= 0 && d <= 6))].sort((a, b) => a - b);
  let dayStr;
  if (days.length === 7) dayStr = 'Every day';
  else if (days.length === 5 && days.join(',') === '1,2,3,4,5') dayStr = 'Weekdays';
  else dayStr = days.map(d => DAY_NAMES[d]).join(', ');
  const h = Number.isFinite(Number(schedule.hour)) ? Number(schedule.hour) : 9;
  const m = Number.isFinite(Number(schedule.minute)) ? Number(schedule.minute) : 0;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${dayStr} at ${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}
