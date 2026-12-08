// Local-only, zero-backend GitHub Star & Feedback prompt helpers.
// No external telemetry or network calls — tracks install time & dismissal state in chrome.storage.local only.

export const REPO_URL = 'https://github.com/imRahul05/shortliistt';
export const ISSUES_NEW_URL = `${REPO_URL}/issues/new`;
export const SNOOZE_MS = 7 * 24 * 3600 * 1000; // 7 days

export const DEFAULT_FEEDBACK_STATE = {
  firstSeenAt: 0,
  status: 'pending', // 'pending' | 'snoozed' | 'starred' | 'dismissed'
  snoozeUntil: 0,
};

/**
 * Decides whether to show the compact floating Star & Feedback card inside the panel.
 * Only triggers after the user has genuinely gotten value from Shortlist and respects snooze/dismissal.
 */
export function shouldShowFeedbackPrompt(fbState, metrics = {}, now = Date.now()) {
  const s = { ...DEFAULT_FEEDBACK_STATE, ...(fbState || {}) };
  if (s.status === 'starred' || s.status === 'dismissed') return false;
  if (s.status === 'snoozed' && now < (Number(s.snoozeUntil) || 0)) return false;

  const historyCount = Number(metrics.historyCount) || 0;
  const tailoredCount = Number(metrics.tailoredCount) || 0;
  const appsCount = Number(metrics.appsCount) || 0;
  const ageHours = s.firstSeenAt ? (now - Number(s.firstSeenAt)) / 36e5 : 0;

  // Trigger once the user has real value:
  // - 5+ jobs matched after 24h since first use, OR
  // - 8+ jobs matched (active day-1 power user), OR
  // - at least 1 tailored resume or tracked application.
  return (historyCount >= 5 && ageHours >= 24) || historyCount >= 8 || tailoredCount >= 1 || appsCount >= 1;
}

const KIND_META = {
  idea: { label: 'enhancement', prefix: 'Feature idea' },
  bug: { label: 'bug', prefix: 'Bug report' },
  feedback: { label: 'feedback', prefix: 'Feedback' },
};

/**
 * Builds a pre-filled GitHub Issues URL so user feedback lands directly in your repo with zero backend.
 * Includes only the user's typed message + Shortlist & browser version (zero personal/resume data).
 */
export function buildGitHubFeedbackUrl({ kind = 'feedback', title = '', message = '', version = '', browser = '' } = {}) {
  const meta = KIND_META[kind] || KIND_META.feedback;
  const cleanTitle = String(title || '').trim() || `${meta.prefix}: Shortlist feedback`;
  const cleanMsg = String(message || '').trim() || '_Describe your feedback or suggestion here…_';
  const envBits = [
    version ? `- **Shortlist version:** v${version}` : '',
    browser ? `- **Browser:** ${browser}` : '',
  ].filter(Boolean).join('\n');

  const body = [
    cleanMsg,
    '',
    '---',
    envBits || '- **Source:** Shortlist Chrome Extension',
  ].join('\n');

  const params = new URLSearchParams({
    title: cleanTitle,
    labels: meta.label,
    body,
  });
  return `${ISSUES_NEW_URL}?${params.toString()}`;
}
