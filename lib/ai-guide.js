// Shortlist's AI "skill file": one writing guide shared by every prompt sent to Chrome's built-in model,
// plus the candidate's real facts, so answers are personal and never contain [placeholders].
import { extractSkillsFromText } from './screening.js';

const JOB_BOARD_NAME = /^(wellfound(\s*\(formerly angellist talent\))?|angellist(\s*talent)?|linkedin|indeed(\.com)?|glassdoor|built\s*in|naukri(\.com)?|internshala|instahyre|hirist|cutshort|iimjobs|foundit|monster|dice|shine(\.com)?|apna|hirect|work at a startup|y\s*combinator|welcome to the jungle|otta|simplyhired|ziprecruiter|reed|totaljobs|seek|stepstone|greenhouse(\s*job\s*board)?|lever|workday|ashby(hq)?|smartrecruiters|workable|bamboohr|recruitee|teamtailor|personio|jobvite|icims|taleo|successfactors|zoho\s*recruit|rippling|jobs?|careers?|hiring|apply)$/i;

/** Strip job-board / ATS platform names so they are never mistaken for the hiring company. */
export function sanitizeCompany(name = '') {
  const s = String(name || '').trim();
  if (!s || JOB_BOARD_NAME.test(s)) return '';
  return s;
}

/** Filler and cliché phrases recruiters skip. Banned in every prompt and scrubbed from AI resume summaries. */
export const BANNED_PHRASES = [
  'known for', 'recognized for', 'proven track record', 'track record of', 'results-driven', 'results-oriented', 'detail-oriented',
  'self-starter', 'team player', 'go-getter', 'hard-working', 'hardworking', 'dynamic', 'passionate', 'synergy', 'rockstar', 'ninja',
  'guru', 'leverage', 'utilize', 'seasoned', 'highly motivated', 'motivated professional', 'excited to', 'eager to', 'thrilled to',
  'think outside the box', 'best-in-class', 'cutting-edge', 'world-class', 'fast-paced environment', 'wear many hats',
  'strong work ethic', 'excellent communication skills', 'responsible for', 'in today\'s', 'a testament to',
];

export const WRITING_GUIDE = `You are Shortlist, a precise career coach and resume writer for software and tech roles.

FACTS
- Use only facts from the CANDIDATE FACTS, the resume and the job text. Never invent employers, titles, dates, degrees, certifications, metrics or skills.
- Use the candidate's real name, title, company and years from CANDIDATE FACTS wherever they are needed.
- Never refer to a job board or recruiting platform (such as Wellfound, LinkedIn, Indeed, Glassdoor, Greenhouse, Lever, Workday, Ashby or Naukri) as the hiring company. If the hiring company name is not explicitly known, refer to "your team" or "this role".

NO PLACEHOLDERS
- Never write square brackets or template placeholders such as [Your Name], [Company], [X years] or [add metric].
- If a detail is unknown, write the sentence without it. Do not ask the reader to fill anything in.

VOICE
- Plain, specific, confident English. Short sentences. Concrete nouns and verbs over adjectives.
- Never use these words or phrases: ${BANNED_PHRASES.map(p => `"${p}"`).join(', ')}.
- Never describe the candidate's personality or character. Show it through what they did.
- No preamble ("Sure!", "Here is…") and no closing remarks. Output only what was asked.`;

/** Extra rules for anything that goes on the resume itself (summary, bullets). */
export const RESUME_RULES = `RESUME WRITING RULES
- Summary: 2 or 3 sentences, at most 60 words. No first person, no name, no target company, no "seeking" or "looking for".
  Sentence 1: current title, years of experience and the core stack. Sentence 2: the strongest concrete result or scope from the resume (keep its number exactly). Optional sentence 3: the domain or the kind of systems built.
- Bullets: start with a past-tense action verb (present tense for the current role), then what was built or changed, how (tools that are already in the bullet), and the result.
- One idea per bullet, at most 25 words. Keep every number, name and technology exactly as written; never add a number, tool, employer or result that is not in the original.
- Never start a bullet with "Responsible for", "Worked on", "Helped", "Assisted with" or "Involved in".`;

/** The candidate facts block that goes into every prompt. */
export function candidateFacts(profile = {}, match = null) {
  const first = (profile.name || '').trim().split(/\s+/)[0] || '';
  const lines = [
    profile.name && `Name: ${profile.name}` + (first && first !== profile.name ? ` (first name: ${first})` : ''),
    profile.targetTitle && `Current title: ${profile.targetTitle}`,
    profile.currentCompany && `Current company: ${profile.currentCompany}`,
    match?.years?.candidate ? `Years of experience: ${match.years.candidate}` : profile.yearsExperience ? `Years of experience: ${profile.yearsExperience}` : '',
    profile.location && `Location: ${profile.location}`,
    profile.email && `Email: ${profile.email}`,
    match && `Skills that match this job: ${match.skills.filter(s => s.status === 'matched' || s.status === 'implied').map(s => s.name).join(', ') || 'none'}`,
    match && `Job skills the candidate does NOT have (never claim them): ${match.skills.filter(s => s.status === 'missing').map(s => s.name).join(', ') || 'none'}`,
  ].filter(Boolean);
  return lines.length ? `CANDIDATE FACTS:\n${lines.join('\n')}` : '';
}

/** Values used to fill any placeholder the model still writes. */
export function fillValues(profile = {}, jobA = null) {
  return {
    name: profile.name || '', first: (profile.name || '').trim().split(/\s+/)[0] || '',
    title: profile.targetTitle || '', company: sanitizeCompany(jobA?.company), role: jobA?.title || '',
    current: profile.currentCompany || '', email: profile.email || '', phone: profile.phone || '', location: profile.location || '',
  };
}

const MAP = [
  [/^(your|candidate'?s?|applicant'?s?)?\s*(full\s*)?name$/i, 'name'],
  [/^(your\s*)?first\s*name$/i, 'first'],
  [/^(company|company name|hiring company|organization|employer)$/i, 'company'],
  [/^(job title|role|position|role title|position title)$/i, 'role'],
  [/^(your\s*)?(current\s*)?(job\s*)?title$/i, 'title'],
  [/^(your\s*)?current (company|employer)$/i, 'current'],
  [/^(your\s*)?email( address)?$/i, 'email'],
  [/^(your\s*)?phone( number)?$/i, 'phone'],
  [/^(your\s*)?(city|location)$/i, 'location'],
];

/** Replace known placeholders with real values; drop the rest cleanly. */
export function cleanAI(text = '', fill = {}) {
  let t = String(text).replace(/\[([^\]\n]{1,40})\](?!\()/g, (m, inner) => {
    if (/^https?:|^\d+$/.test(inner)) return m; // markdown links / citations are fine
    for (const [re, k] of MAP) if (re.test(inner.trim()) && fill[k]) return fill[k];
    return '\u0000';
  });
  // Tidy the gaps left by removed placeholders.
  t = t.replace(/\s*\(\s*(?:see|e\.g\.|eg|like|via)?\s*\u0000\s*\)/gi, '').replace(/[ \t]*\u0000[ \t]*([.,;:!?])/g, '$1').replace(/[ \t]*\u0000[ \t]*/g, ' ');
  t = t.split('\n').filter(l => !/^\s*([-*•]|\d+\.)\s*$/.test(l)).join('\n'); // bullets left empty
  return t.replace(/[ \t]{2,}/g, ' ').replace(/ +\n/g, '\n').replace(/\(\s*\)/g, '');
}

// Sentences that open with a cliché carry no information: drop them whole.
const CLICHE_SENTENCE = /(?:^|(?<=[.!?]\s))(?:known for|recognized for|passionate about|excited to|eager to|thrilled to|looking to|seeking (?:a|an|to)|committed to|dedicated to|driven by|with a proven track record)\b[^.!?]*[.!?]?\s*/gi;
const CLICHE_SWAPS = [
  [/\b(?:with )?(?:a |an )?proven track record (?:of\s+|in\s+)?/gi, ''],
  [/\b(?:highly |self-)?motivated\s+/gi, ''],
  [/\b(?:results|detail)-(?:driven|oriented)\s+/gi, ''],
  [/\b(?:passionate|seasoned|hard-?working)\s+(?=[a-z])/gi, ''],
  [/\butiliz(e|es|ed|ing)\b/gi, (m, e) => ({ e: 'use', es: 'uses', ed: 'used', ing: 'using' }[e.toLowerCase()])],
  [/\bleverag(e|es|ed|ing)\b/gi, (m, e) => ({ e: 'use', es: 'uses', ed: 'used', ing: 'using' }[e.toLowerCase()])],
];

/** Cliché phrases found in a text (for warnings in the editor). */
export function findCliches(text = '') {
  const t = String(text).toLowerCase();
  return BANNED_PHRASES.filter(p => new RegExp(`(^|[^a-z])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(t));
}

/** Remove cliché sentences and filler words from AI-written resume text, keeping every fact. */
export function scrubCliches(text = '') {
  let t = String(text || '').replace(CLICHE_SENTENCE, '');
  for (const [re, to] of CLICHE_SWAPS) t = t.replace(re, to);
  t = t.replace(/\s{2,}/g, ' ').replace(/\s+([.,;:])/g, '$1').trim();
  // Re-capitalise a sentence whose first word was removed.
  return t.replace(/(^|[.!?]\s+)([a-z])/g, (m, a, b) => a + b.toUpperCase());
}

const numbersIn = s => (String(s).match(/\d+(?:[.,]\d+)?\s*[%xk+]?/gi) || []).map(n => n.replace(/\s+/g, '').replace(',', '.').toLowerCase());
const skillsIn = s => new Set(extractSkillsFromText(String(s)).map(k => k.name));

/**
 * A rewritten bullet is grounded when it adds no number and no technology that the original lacks
 * (allowed: terms the caller asked to weave in). requireAllNumbers: also keep every original number.
 */
export function bulletIsGrounded(original, rewritten, { allowed = [], requireAllNumbers = false } = {}) {
  const before = numbersIn(original), after = numbersIn(rewritten);
  if (after.some(n => !before.includes(n))) return false;
  if (requireAllNumbers && before.some(n => !after.includes(n))) return false;
  const had = skillsIn(original), okNew = skillsIn(allowed.join(', '));
  for (const k of skillsIn(rewritten)) if (!had.has(k) && !okNew.has(k)) return false;
  return true;
}
