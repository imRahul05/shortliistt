// Smart deterministic screening-question answerer powered by the candidate's
// resume (preferring the job-tailored resume when available) + skill taxonomy.
import { MATCHERS, SKILL_BY_NAME } from './skills.js';

export function extractSkillsFromText(text) {
  if (!text) return [];
  const found = [];
  const seen = new Set();
  for (const m of MATCHERS) {
    let hit = false;
    if (m.ci) { m.ci.lastIndex = 0; if (m.ci.test(text)) hit = true; }
    if (!hit && m.cs) { m.cs.lastIndex = 0; if (m.cs.test(text)) hit = true; }
    if (hit && !seen.has(m.skill.name)) {
      seen.add(m.skill.name);
      found.push(m.skill);
    }
  }
  return found;
}

const FRONTEND_LANGS = new Set(['JavaScript', 'TypeScript', 'HTML', 'CSS', 'Sass']);
const BACKEND_LANGS = new Set(['Python', 'Java', 'Go', 'C#', 'PHP', 'Ruby', 'Rust', 'Kotlin', 'Scala', 'C++']);

export function buildCandidateKnowledge({ resumeText = '', tailoredText = '', job = null, profile = {} } = {}) {
  // Combine tailored resume + original resume so all real & tailored skills are captured.
  const combined = [tailoredText, resumeText].filter(Boolean).join('\n');
  const jdText = [job?.title, job?.description].filter(Boolean).join('\n');
  const jdSkills = new Set(extractSkillsFromText(jdText).map(s => s.name));

  // Extract candidate skills and prioritize skills that also appear in the JD.
  const rawSkills = extractSkillsFromText(combined);
  // Also include manually added profile skills if present
  const seen = new Set(rawSkills.map(s => s.name));
  for (const name of (profile.skills || [])) {
    const sk = SKILL_BY_NAME.get(name);
    if (sk && !seen.has(sk.name)) { seen.add(sk.name); rawSkills.push(sk); }
  }
  const allSkills = rawSkills.sort((a, b) => {
    const aJd = jdSkills.has(a.name) ? 1 : 0;
    const bJd = jdSkills.has(b.name) ? 1 : 0;
    if (aJd !== bJd) return bJd - aJd;
    const aGen = a.generic ? 1 : 0;
    const bGen = b.generic ? 1 : 0;
    return aGen - bGen;
  });

  const allMap = new Map(allSkills.map(s => [s.name, s]));
  const byFamily = new Map();
  for (const s of allSkills) {
    if (!s.fam) continue;
    if (!byFamily.has(s.fam)) byFamily.set(s.fam, []);
    byFamily.get(s.fam).push(s.name);
  }

  const pick = pred => allSkills.filter(pred).map(s => s.name);
  const byCat = {
    frontend: pick(s => s.cat === 'Frontend' || FRONTEND_LANGS.has(s.name)),
    backend: pick(s => s.cat === 'Backend' || BACKEND_LANGS.has(s.name)),
    databases: pick(s => s.cat === 'Databases' || s.name === 'SQL'),
    cloud: pick(s => s.cat === 'Cloud' || s.cat === 'DevOps'),
    languages: pick(s => s.cat === 'Languages'),
    mobile: pick(s => s.cat === 'Mobile'),
    testing: pick(s => s.cat === 'Testing'),
    ai: pick(s => s.cat === 'AI / ML' || s.cat === 'Data'),
    tools: pick(s => s.cat === 'Tools' || s.cat === 'Architecture'),
  };

  return {
    allSkills,
    allMap,
    byFamily,
    byCat,
    jdSkills,
    years: profile.yearsExperience != null && profile.yearsExperience !== '' ? String(profile.yearsExperience) : '',
    location: profile.location || '',
    noticePeriod: profile.noticePeriod || '',
  };
}

const PRIVATE_RE = /\b(ctc|salary|compensation|pay|stipend|package|notice period|serving notice|date of birth|dob|gender|sex\b|race|ethnicity|veteran|disability|ssn|social security|passport|aadhaar|pan\b|visa|sponsorship|authorized|authorised|legally|criminal|conviction|background check|phone|mobile|e-?mail|address|zip|postal)\b/i;

export function isPersonalPrivateQuestion(label) {
  return PRIVATE_RE.test(String(label || ''));
}

function joinNatural(items) {
  if (!items.length) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

export function answerScreeningQuestion(rawLabel, knowledge) {
  if (!rawLabel || !knowledge || !knowledge.allSkills?.length) return null;
  const label = String(rawLabel).replace(/^\s*(?:q?\d+[.):\-\s]+)/i, '').replace(/\s*\*\s*$/, '').trim();
  if (label.length < 6) return null;
  if (isPersonalPrivateQuestion(label)) return null;

  const lc = label.toLowerCase();
  const isYesNo = /\b(have you|do you|are you|did you|can you|worked with|experience with|familiar with|proficient (in|with)|comfortable with)\b/i.test(lc) && !/\b(which|what|list|name)\b/i.test(lc);

  // 1. Check if the question names specific technologies (e.g. "Have you worked with databases such as PostgreSQL, MySQL or MongoDB?").
  const qSkills = extractSkillsFromText(label).filter(s => !s.generic);
  if (qSkills.length) {
    const matched = qSkills.filter(s => knowledge.allMap.has(s.name)).map(s => s.name);
    const related = [];
    for (const qs of qSkills) {
      if (knowledge.allMap.has(qs.name) || !qs.fam) continue;
      for (const rel of (knowledge.byFamily.get(qs.fam) || [])) {
        if (!matched.includes(rel) && !related.includes(rel)) related.push(rel);
      }
    }
    if (isYesNo) {
      if (matched.length) {
        return `Yes — I have hands-on experience with ${joinNatural(matched)}.`;
      }
      if (related.length) {
        return `I have hands-on experience with ${joinNatural(related.slice(0, 3))} and can ramp up quickly on ${joinNatural(qSkills.slice(0, 2).map(s => s.name))}.`;
      }
      return null;
    }
    if (matched.length) return matched.join(', ');
  }

  // 2. Category-based tech stack questions ("Which frontend technologies have you worked with?").
  const CAT_RULES = [
    ['frontend', /\b(front[- ]?end|ui frameworks?|client[- ]?side|web ui|user interface|single[- ]page)\b/i, 7],
    ['backend', /\b(back[- ]?end|server[- ]?side|api development|web services|microservices?)\b/i, 7],
    ['databases', /\b(databases?|rdbms|sql|nosql|data stores?)\b/i, 6],
    ['cloud', /\b(cloud|devops|ci\/?cd|infrastructure|deployment|containers?|orchestration)\b/i, 6],
    ['testing', /\b(testing|qa\b|test automation|unit test|e2e)\b/i, 6],
    ['mobile', /\b(mobile|ios|android|cross[- ]platform)\b/i, 6],
    ['ai', /\b(ai\b|artificial intelligence|machine learning|ml\b|llm|deep learning|data science)\b/i, 6],
    ['languages', /\b(programming languages?|coding languages?|languages? (?:do|have) you)\b/i, 6],
  ];
  for (const [cat, re, limit] of CAT_RULES) {
    if (re.test(lc)) {
      const list = (knowledge.byCat[cat] || []).slice(0, limit);
      if (list.length) return list.join(', ');
    }
  }

  // 3. General tech stack / frameworks / tools question.
  if (/\b(tech stack|technologies|frameworks|tools|skills)\b/i.test(lc) && /\b(which|what|list|worked|experience|use|used)\b/i.test(lc)) {
    const core = knowledge.allSkills.filter(s => !s.generic && s.cat !== 'Soft skills' && s.cat !== 'Practices').slice(0, 8).map(s => s.name);
    if (core.length) return core.join(', ');
  }

  // 4. Overall years of experience question.
  if (/\b(how many years|years of (?:total |relevant )?experience)\b/i.test(lc) && knowledge.years) {
    return `${knowledge.years} years`;
  }

  return null;
}

export function shouldAskAI(rawLabel) {
  if (!rawLabel || isPersonalPrivateQuestion(rawLabel)) return false;
  const label = String(rawLabel).replace(/^\s*(?:q?\d+[.):\-\s]+)/i, '').trim();
  if (label.length < 18) return false;
  return /\?$/.test(label) || /^(why|what|how|describe|tell us|explain|share|briefly|which|have you|do you)/i.test(label);
}
