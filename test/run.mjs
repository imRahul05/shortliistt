import assert from 'node:assert/strict';
import { JOB, RESUME } from './fixtures.mjs';
import { analyzeJob, matchJob, scoreJobCard, pickBestResume } from '../lib/matcher.js';
import { parseResumeModel, modelToText, modelSections, renderResumeHTML, addSkills, alignHeadline, reorderSkills, prioritizeBullets, templateSummary, setSummary, formatResumeFilename, dedupeModel } from '../lib/resume-model.js';
import { cleanResumeText, stripIconGlyphs } from '../lib/resume-parser.js';
import { sanitizeCompany, fillValues } from '../lib/ai-guide.js';
import { buildCandidateKnowledge, answerScreeningQuestion, shouldAskAI } from '../lib/screening.js';
import { normQueueUrl, enqueueJobs, updateQueueItem, removeQueueItem, nextQueuedItem, queueStats, isScheduleDue, formatScheduleLabel, localDayKey } from '../lib/queue.js';
import { shortModelName, DEFAULT_LOCAL_URLS, isComputerUseModel, parseVisualAction, needsExtractionClean, isGrounded, groundJobMeta } from '../lib/ai.js';
import { toPlainText } from '../lib/text.js';
import { scrubCliches, findCliches, bulletIsGrounded, WRITING_GUIDE, RESUME_RULES } from '../lib/ai-guide.js';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { recordCorrection, learnedForInjection, lookupLearned, forgetEntry, buildFieldReport, reportHost, normFieldLabel, SENSITIVE_FIELD_RE } from '../lib/field-memory.js';
import { md } from '../lib/ui.js';
import { shouldShowFeedbackPrompt, buildGitHubFeedbackUrl, SNOOZE_MS } from '../lib/feedback.js';
const text = cleanResumeText(RESUME);
const model = parseResumeModel(text);
console.log('name:', model.name, '| headline:', model.headline, '| contact:', model.contact);
console.log('sections:', model.sections.map(s => `${s.title}(${s.kind})`).join(', '));
const jobA = analyzeJob(JOB);
console.log('years:', jobA.years, 'degree:', jobA.degree?.label, 'seniority:', jobA.seniority?.level);
const m = matchJob(jobA, { text, sections: modelSections(model), profile: {} });
console.log('SCORE', m.score, m.verdict, JSON.stringify(m.parts));
for (const s of m.skills) console.log(`  ${s.importance.padEnd(9)} ${s.status.padEnd(8)} ${s.name}${s.via ? ' via ' + s.via : ''} w=${s.weight.toFixed(2)} [${s.tiers}]`);
console.log('years', m.years); console.log('edu', m.education);
console.log('keywords', m.keywords.map(k => (k.found ? '+' : '-') + k.word).join(' '));
console.log('SUGGESTIONS'); m.suggestions.forEach(s => console.log(' ', s.level, s.text));
addSkills(model, ['Kafka', 'PostgreSQL', 'Kubernetes']); reorderSkills(model, ['Java','Spring Boot','AWS','Docker']); prioritizeBullets(model, jobA);
console.log(model.sections.find(s=>s.kind==='skills').body);
console.log(model.sections.find(s=>s.kind==='experience').body);
const m2 = matchJob(jobA, { text: modelToText(model), sections: modelSections(model), profile: {} });
console.log('AFTER TAILOR', m2.score);
console.log(templateSummary({ profile: {}, match: m2, jobA, model }));
console.log(renderResumeHTML(model).slice(0, 600));

// Regression assertions
assert.equal(sanitizeCompany('Wellfound'), '');
assert.equal(sanitizeCompany('LinkedIn'), '');
assert.equal(sanitizeCompany('Greenhouse'), '');
assert.equal(sanitizeCompany('Acme Payments'), 'Acme Payments');
assert.equal(analyzeJob({ ...JOB, company: 'Wellfound' }).company, '');
assert.equal(fillValues({}, { company: 'Wellfound', title: 'Engineer' }).company, '');

// One-click 90+ tailoring simulation (headline + remaining skills + keyword summary)
const m90 = parseResumeModel(text);
alignHeadline(m90, jobA);
assert.ok(m90.headline.startsWith('Senior Backend Engineer'), `Expected aligned headline, got: ${m90.headline}`);
const initial = matchJob(jobA, { text: modelToText(m90), sections: modelSections(m90), profile: {} });
const toAdd = initial.skills.filter(s => !s.generic && s.status !== 'matched').map(s => s.name);
addSkills(m90, toAdd);
const afterSkills = matchJob(jobA, { text: modelToText(m90), sections: modelSections(m90), profile: {} });
setSummary(m90, templateSummary({ profile: {}, match: afterSkills, jobA, model: m90, keywords: afterSkills.keywords.filter(k => !k.found) }));
const finalMatch = matchJob(jobA, { text: modelToText(m90), sections: modelSections(m90), profile: {} });
console.log('ONE-CLICK 90+ SCORE', finalMatch.score);
assert.ok(finalMatch.score >= 90, `Expected >= 90 after one-click tailor, got ${finalMatch.score}`);

// Markdown renderer regression (Chrome Summarizer single-asterisk emphasis)
const renderedMd = md('* Develop and ship *production-ready software* using *AgentAI copilots*.');
assert.ok(renderedMd.includes('<b>production-ready software</b>'), `Expected bold span, got: ${renderedMd}`);
assert.ok(renderedMd.includes('<b>AgentAI copilots</b>'), `Expected bold span, got: ${renderedMd}`);
assert.ok(!renderedMd.includes('*'), `Unexpected raw asterisk in: ${renderedMd}`);

// Resume filename format assertions (never include "Tailored")
const sampleJob = { ...JOB, url: 'https://jobs.acme.com/jobs/JR90812' };
assert.equal(formatResumeFilename(model, sampleJob, 'name'), 'RAHUL_SHARMA');
assert.equal(formatResumeFilename(model, sampleJob, 'name_role'), 'RAHUL_SHARMA_Senior_Backend_Engineer');
assert.equal(formatResumeFilename(model, sampleJob, 'name_company'), 'RAHUL_SHARMA_Acme_Payments');
assert.equal(formatResumeFilename(model, sampleJob, 'name_jobid'), 'RAHUL_SHARMA_JR90812');
assert.ok(!/tailored/i.test(formatResumeFilename(model, sampleJob, 'name_role')));
assert.equal(formatResumeFilename(model, { ...sampleJob, title: 'Add this job to view your Match Score' }, 'name_role'), 'RAHUL_SHARMA_Software_Engineer');

// Screening question auto-answer assertions (tailored resume + JD + private-field guard)
const know = buildCandidateKnowledge({
  resumeText: text + '\nSkills: React, TypeScript, Next.js, Tailwind CSS',
  tailoredText: modelToText(model),
  job: JOB,
  profile: { yearsExperience: 7 },
});
const feAns = answerScreeningQuestion('1. Which frontend technologies have you worked with?', know);
assert.ok(feAns && feAns.includes('React') && feAns.includes('TypeScript'), `Expected frontend skills, got: ${feAns}`);
const beAns = answerScreeningQuestion('2. Which backend technologies have you worked with?', know);
assert.ok(beAns && beAns.includes('Spring Boot') && beAns.includes('Node.js'), `Expected backend skills, got: ${beAns}`);
const dbAns = answerScreeningQuestion('3. Have you worked with databases such as PostgreSQL, MySQL or MongoDB?', know);
assert.ok(dbAns && /^Yes\b/.test(dbAns) && dbAns.includes('MySQL') && dbAns.includes('MongoDB') && dbAns.includes('PostgreSQL'), `Expected database answer, got: ${dbAns}`);
assert.equal(answerScreeningQuestion('4. What is your current CTC?', know), null);
assert.equal(shouldAskAI('4. What is your current CTC?'), false);
assert.equal(shouldAskAI('Why do you want to join our engineering team?'), true);
console.log('SCREENING ANSWERS:', { feAns, beAns, dbAns });

// Inline job-list card scoring assertions
const resumeDoc = { text, sections: modelSections(model), profile: {} };
const goodCard = scoreJobCard({
  title: 'Senior Java Backend Engineer',
  company: 'FinTech Corp',
  experience: '4-7 Yrs',
  skills: ['Java', 'Spring Boot', 'AWS', 'Docker', 'MySQL'],
  snippet: 'Build scalable microservices in Java and Spring Boot on AWS.',
}, resumeDoc);
const badCard = scoreJobCard({
  title: 'Senior iOS Developer',
  company: 'MobileCo',
  experience: '5+ Yrs',
  skills: ['Swift', 'Objective-C', 'iOS', 'Xcode'],
  snippet: 'Build native iOS apps in Swift and UIKit.',
}, resumeDoc);
console.log('CARD SCORES:', { good: goodCard.score, bad: badCard.score });
assert.ok(goodCard.score >= 75, `Expected strong card score >= 75, got ${goodCard.score}`);
assert.ok(badCard.score < 50, `Expected mismatched card score < 50, got ${badCard.score}`);
assert.ok(goodCard.score > badCard.score + 35, `Expected clear separation between good (${goodCard.score}) and bad (${badCard.score}) cards`);

// Multi-resume auto-matching assertions (Phase 2)
const javaRes = { id: 'r_java', label: 'Java Backend', text, sections: modelSections(model) };
const aiText = 'ALEX RIVERA\nAI Engineer | Python · PyTorch · LLMs · RAG\nSkills: Python, PyTorch, LangChain, FastAPI, Docker, PostgreSQL, LLMs\nExperience\nAI Engineer — NeuralCo Jan 2021 – Present\n- Built production LLM RAG pipelines in Python, FastAPI, and PyTorch.';
const aiRes = { id: 'r_ai', label: 'AI / Python', text: aiText, sections: modelSections(parseResumeModel(aiText)) };
const aiCard = { title: 'GenAI / LLM Engineer', company: 'OpenLabs', skills: ['Python', 'PyTorch', 'LangChain', 'FastAPI', 'LLMs'], snippet: 'Build RAG agents and LLM APIs in Python and FastAPI.' };
const bestForAI = pickBestResume(aiCard, javaRes, [javaRes, aiRes], {}, {}, true);
const bestForJava = pickBestResume(JOB, aiRes, [javaRes, aiRes], {}, {}, false);
console.log('MULTI-RESUME PICKS:', { aiJob: bestForAI.best.label, aiScore: bestForAI.result.score, javaJob: bestForJava.best.label, javaScore: bestForJava.result.score });
assert.equal(bestForAI.best.label, 'AI / Python');
assert.equal(bestForJava.best.label, 'Java Backend');

// Icon-font glyph cleanup & deduplication assertions
const dirtyContact = '§ [github.com/imRahul05](https://github.com/imRahul05) | ï [linkedin.com/in/imrahul05](https://linkedin.com/in/imrahul05) | ¹ [imrahul.me](https://imrahul.me/) | # [imrahul2516@gmail.com](mailto:imrahul2516@gmail.com)';
const cleanedContact = stripIconGlyphs(dirtyContact);
assert.equal(cleanedContact, '[github.com/imRahul05](https://github.com/imRahul05) | [linkedin.com/in/imrahul05](https://linkedin.com/in/imrahul05) | [imrahul.me](https://imrahul.me/) | [imrahul2516@gmail.com](mailto:imrahul2516@gmail.com)');
assert.ok(!/[§ï¹#]/.test(cleanedContact), `Unexpected icon glyph in: ${cleanedContact}`);

const dupModel = {
  name: 'Rahul Kumar',
  headline: 'Senior Software Engineer Engineer',
  contact: dirtyContact,
  sections: [
    { id: 's1', kind: 'summary', title: 'Summary', body: 'Experienced backend engineer building scalable APIs. Experienced backend engineer building scalable APIs. Focused on cloud cloud reliability.' },
    { id: 's2', kind: 'skills', title: 'Skills', body: 'Languages: Java, Python, java, Go, Python\nCloud: AWS, Docker, AWS' },
    { id: 's3', kind: 'experience', title: 'Experience', body: 'Acme Corp — Senior Engineer\n- Built built scalable microservices in Java.\n- Built scalable microservices in Java.\n- Reduced p99 latency by 40%.' },
  ],
};
dedupeModel(dupModel);
assert.equal(dupModel.headline, 'Senior Software Engineer');
assert.ok(!/[§ï¹#]/.test(dupModel.contact));
assert.equal(dupModel.sections[0].body, 'Experienced backend engineer building scalable APIs. Focused on cloud reliability.');
assert.equal(dupModel.sections[1].body, 'Languages: Java, Python, Go\nCloud: AWS, Docker');
assert.equal(dupModel.sections[2].body, 'Acme Corp — Senior Engineer\n- Built scalable microservices in Java.\n- Reduced p99 latency by 40%.');

// Apply Queue & Scheduled Routine assertions (PR #24)
assert.equal(
  normQueueUrl('https://www.linkedin.com/jobs/view/12345/?utm_source=feed&trk=abc&currentJobId=12345'),
  'https://www.linkedin.com/jobs/view/12345?currentJobId=12345',
);
let qRes = enqueueJobs([], [
  { url: 'https://www.linkedin.com/jobs/view/111/?utm_source=x', title: 'Backend Engineer', company: 'Acme', score: 88 },
  { url: 'https://www.linkedin.com/jobs/view/111/?trk=dup', title: 'Backend Engineer', company: 'Acme', score: 90 },
  { url: 'https://www.indeed.com/viewjob?jk=abc&utm_medium=y', title: 'Fullstack Engineer', company: 'Fabric', score: 82 },
]);
assert.equal(qRes.added, 2);
assert.equal(qRes.queue.length, 2);
assert.equal(qRes.queue[0].score, 90);
let q = updateQueueItem(qRes.queue, qRes.queue[0].id, { status: 'done' });
assert.equal(queueStats(q).done, 1);
assert.equal(queueStats(q).remaining, 1);
assert.equal(nextQueuedItem(q, q[0].id)?.title, 'Fullstack Engineer');
q = removeQueueItem(q, q[1].id);
assert.equal(q.length, 1);

const monMorning = new Date(2026, 11, 7, 9, 15); // Mon Dec 7 2026 09:15 local
const monEarly = new Date(2026, 11, 7, 8, 45);
const tueMorning = new Date(2026, 11, 8, 9, 15);
const sched = { enabled: true, days: [1], hour: 9, minute: 0, lastNotifiedDay: '' };
assert.equal(isScheduleDue(sched, monMorning), true);
assert.equal(isScheduleDue(sched, monEarly), false);
assert.equal(isScheduleDue(sched, tueMorning), false);
assert.equal(isScheduleDue({ ...sched, lastNotifiedDay: localDayKey(monMorning) }, monMorning), false);
assert.equal(formatScheduleLabel(sched), 'Mon at 9:00 AM');
assert.equal(formatScheduleLabel({ enabled: true, days: [1, 2, 3, 4, 5], hour: 18, minute: 30 }), 'Weekdays at 6:30 PM');

// Local MLX / Gemma 4 12B helper assertions (PR #25)
assert.equal(DEFAULT_LOCAL_URLS[0], 'http://127.0.0.1:8080/v1');
assert.equal(shortModelName('mlx-community/gemma-4-12B-it-4bit'), 'Gemma 4 12B');
assert.equal(shortModelName('llama3.2:latest'), 'Llama3.2');
assert.equal(isComputerUseModel('mlx-community/Fara1.5-9B-8bit'), true);
assert.equal(isComputerUseModel('mlx-community/gemma-4-12B-it-4bit'), false);

const faraClick = parseVisualAction(
  '<thought>Click the Next button to continue.</thought>\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[500,800]}}</tool_call>',
  { w: 1440, h: 900 },
);
assert.equal(faraClick.action, 'click');
assert.deepEqual(faraClick.coordinate, [720, 720]);

const faraSubmitGuard = parseVisualAction(
  '<thought>Now click Submit application to finish.</thought>\n<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[600,850]}}</tool_call>',
  { w: 1280, h: 800 },
);
assert.equal(faraSubmitGuard.action, 'pause_for_user');

const faraVisit = parseVisualAction('{"action":"visit_url","url":"linkedin.com/jobs/"}');
assert.equal(faraVisit.action, 'visit_url');
assert.equal(faraVisit.url, 'https://linkedin.com/jobs/');
assert.equal(parseVisualAction('{"action":"web_search","query":"Senior React Engineer Bengaluru"}').action, 'web_search');
assert.equal(parseVisualAction('{"action":"press_key","key":"Enter"}').key, 'Enter');
assert.equal(parseVisualAction('{"action":"wait","seconds":99}').seconds, 8);
assert.equal(parseVisualAction('<thought>Click Send invitation to connect.</thought>{"action":"click","coordinate":[400,300]}').action, 'pause_for_user');

const faraXml = parseVisualAction(
  '<think>I should open LinkedIn first.</think>\n<tool_call>\n<function=computer_use>\n<parameter=action>visit_url</parameter>\n<parameter=url>https://www.linkedin.com/jobs/</parameter>\n</function>\n</tool_call>',
);
assert.equal(faraXml.action, 'visit_url');
assert.equal(faraXml.url, 'https://www.linkedin.com/jobs/');

const faraOpenAITool = parseVisualAction({
  content: '',
  tool_calls: [{ function: { name: 'computer_use', arguments: '{"action":"left_click","coordinate":[500,500]}' } }],
}, { w: 1200, h: 800 });
assert.equal(faraOpenAITool.action, 'click');
assert.deepEqual(faraOpenAITool.coordinate, [600, 400]);

const faraPy = parseVisualAction('visit_url("https://www.linkedin.com")');
assert.equal(faraPy.action, 'visit_url');
assert.equal(faraPy.url, 'https://www.linkedin.com');

const faraProseJson = parseVisualAction('Update the LinkedIn Jobs search keywords to exactly \'Software Engineer\'. {"action":"type","coordinate":[320,75],"text":"Software Engineer","press_enter":true,}');
assert.equal(faraProseJson.action, 'type');
assert.equal(faraProseJson.text, 'Software Engineer');
assert.ok(faraProseJson.thought.includes('Software Engineer'));

const faraTrunc = parseVisualAction('Clicking search bar. {"action":"click","coordinate":[320,75]');
assert.equal(faraTrunc.action, 'click');
assert.deepEqual(faraTrunc.coordinate, [410, 60]);

// Exact Fara1.5-9B 8-bit missing-opening-quote regression + official Fara1.5 tool actions
const faraMissingQuote = parseVisualAction(
  'Click the job card to access its Apply button. <tool_call>{"name":"computer_use","arguments":{action":"click","coordinate":[589, 212]}}</tool_call>',
  { w: 1000, h: 800 },
);
assert.equal(faraMissingQuote.action, 'click');
assert.deepEqual(faraMissingQuote.coordinate, [589, 170]);
assert.ok(faraMissingQuote.thought.includes('Apply button'));

const faraAsk = parseVisualAction('<tool_call>{"name":"computer_use","arguments":{"action":"ask_user_question","question":"Confirm before submitting?"}}</tool_call>');
assert.equal(faraAsk.action, 'pause_for_user');
assert.equal(faraAsk.reason, 'Confirm before submitting?');

const faraTerm = parseVisualAction('<tool_call>{"name":"computer_use","arguments":{"action":"terminate","answer":"Opened 3 recruiter profiles."}}</tool_call>');
assert.equal(faraTerm.action, 'done');
assert.equal(faraTerm.reason, 'Opened 3 recruiter profiles.');

const faraBack = parseVisualAction('<tool_call>{"name":"computer_use","arguments":{"action":"history_back"}}</tool_call>');
assert.equal(faraBack.action, 'history_back');

const faraScrollDown = parseVisualAction('<tool_call>{"name":"computer_use","arguments":{"action":"scroll","pixels":-400}}</tool_call>');
assert.equal(faraScrollDown.action, 'scroll');
assert.equal(faraScrollDown.direction, 'down');
assert.equal(faraScrollDown.amount, 400);

// AI Extraction Normalizer gating assertions
const longJd = 'We are hiring a Senior Backend Engineer to design scalable Java microservices, Kubernetes clusters, and cloud APIs for our global payments platform.';
assert.equal(needsExtractionClean({ source: 'LinkedIn', title: 'Senior Engineer', company: 'Acme', location: 'Remote', description: longJd }), false);
assert.equal(needsExtractionClean({ source: 'Indeed', title: 'Senior Engineer', company: 'Acme', location: 'Bengaluru', description: longJd }), false);
assert.equal(needsExtractionClean({ source: 'structured data', title: 'Senior Engineer', company: 'Acme', location: 'Remote', description: longJd }), false);
assert.equal(needsExtractionClean({ source: 'job description block', title: 'Senior Engineer | Careers at Acme', company: '', location: '', description: longJd }), true);
assert.equal(needsExtractionClean({ source: 'page', title: 'Backend Engineer', company: 'Acme', location: 'Bengaluru', description: longJd }), false);

// GitHub Star & Feedback prompt gating + pre-filled Issue URL builder
const t0 = 1_700_000_000_000;
const h25 = t0 + 25 * 3600 * 1000;
assert.equal(shouldShowFeedbackPrompt({ firstSeenAt: t0, status: 'pending' }, { historyCount: 2 }, t0 + 1000), false);
assert.equal(shouldShowFeedbackPrompt({ firstSeenAt: t0, status: 'pending' }, { historyCount: 5 }, t0 + 3600 * 1000), false);
assert.equal(shouldShowFeedbackPrompt({ firstSeenAt: t0, status: 'pending' }, { historyCount: 5 }, h25), true);
assert.equal(shouldShowFeedbackPrompt({ firstSeenAt: t0, status: 'pending' }, { historyCount: 8 }, t0 + 1000), true);
assert.equal(shouldShowFeedbackPrompt({ firstSeenAt: t0, status: 'pending' }, { tailoredCount: 1 }, t0 + 1000), true);
assert.equal(shouldShowFeedbackPrompt({ firstSeenAt: t0, status: 'pending' }, { appsCount: 1 }, t0 + 1000), true);
assert.equal(shouldShowFeedbackPrompt({ firstSeenAt: t0, status: 'starred' }, { historyCount: 20 }, h25), false);
assert.equal(shouldShowFeedbackPrompt({ firstSeenAt: t0, status: 'dismissed' }, { historyCount: 20 }, h25), false);
assert.equal(shouldShowFeedbackPrompt({ firstSeenAt: t0, status: 'snoozed', snoozeUntil: t0 + SNOOZE_MS }, { historyCount: 20 }, t0 + 1000), false);
assert.equal(shouldShowFeedbackPrompt({ firstSeenAt: t0, status: 'snoozed', snoozeUntil: t0 + SNOOZE_MS }, { historyCount: 20 }, t0 + SNOOZE_MS + 1000), true);

const fbUrl = new URL(buildGitHubFeedbackUrl({ kind: 'bug', title: 'Indeed card issue', message: 'Salary missing', version: '1.0.16', browser: 'Chrome 138' }));
assert.equal(fbUrl.origin + fbUrl.pathname, 'https://github.com/imRahul05/shortliistt/issues/new');
assert.equal(fbUrl.searchParams.get('labels'), 'bug');
assert.equal(fbUrl.searchParams.get('title'), 'Indeed card issue');
assert.ok(fbUrl.searchParams.get('body').includes('Salary missing'));
assert.ok(fbUrl.searchParams.get('body').includes('v1.0.16'));

// ---------- Job reading: content/job-meta.js (classic script, loaded through vm) ----------
const jmCtx = {}; vm.createContext(jmCtx);
vm.runInContext(readFileSync(new URL('../content/job-meta.js', import.meta.url), 'utf8') + '\n;globalThis.JM = __shortlistJobMeta;', jmCtx);
const JM = jmCtx.JM;
const dt = (t, h) => ({ ...JM.splitDocTitle(t, h) });
assert.deepEqual(dt('(3) Senior Backend Engineer | Acme Payments | LinkedIn', 'www.linkedin.com'), { title: 'Senior Backend Engineer', company: 'Acme Payments', location: '' });
assert.deepEqual(dt('Acme hiring Data Engineer in Pune, Maharashtra, India | LinkedIn', 'in.linkedin.com'), { title: 'Data Engineer', company: 'Acme', location: 'Pune, Maharashtra, India' });
assert.deepEqual(dt('Software Engineer II - Acme Corp - Bengaluru, Karnataka | Indeed.com', 'in.indeed.com'), { title: 'Software Engineer II', company: 'Acme Corp', location: 'Bengaluru, Karnataka' });
assert.deepEqual(dt('Frontend Developer - Remote - Indeed.com', 'www.indeed.com'), { title: 'Frontend Developer', company: '', location: 'Remote' });
assert.deepEqual(dt('Job Application for Staff Engineer at Stripe', 'job-boards.greenhouse.io'), { title: 'Staff Engineer', company: 'Stripe', location: '' });
assert.deepEqual(dt('Netflix - Senior Software Engineer, Platform', 'jobs.lever.co'), { title: 'Senior Software Engineer, Platform', company: 'Netflix', location: '' });
assert.deepEqual(dt('Product Designer at Linear | Wellfound', 'wellfound.com'), { title: 'Product Designer', company: 'Linear', location: '' });
assert.equal(dt('Backend Engineer | Zeta Careers', 'careers.zeta.tech').company, 'Zeta');
assert.equal(JM.cleanTitle('Senior Engineer - job post'), 'Senior Engineer');
assert.equal(JM.cleanTitle('Software Engineer (m/w/d)'), 'Software Engineer');
assert.equal(JM.cleanTitle('Data Scientist at Acme', { company: 'Acme' }), 'Data Scientist');
assert.equal(JM.cleanTitle('Add this job to view your Match Score'), '');
assert.equal(JM.cleanTitle('About the job'), '');
assert.equal(JM.cleanTitle('1,234 Software Engineer jobs in India'), '');
assert.equal(JM.cleanTitle('Indeed'), '');
assert.equal(JM.validCompany('Indeed'), '');
assert.equal(JM.validCompany('Naukri.com'), '');
assert.equal(JM.validCompany('at Acme'), 'Acme');
assert.equal(JM.validCompany('Remote'), '');
assert.equal(JM.cleanLocation('Bengaluru, Karnataka, India · 2 weeks ago · Over 100 applicants'), 'Bengaluru, Karnataka, India');
assert.equal(JM.cleanLocation('Hybrid work in Pune, Maharashtra'), 'Pune, Maharashtra (Hybrid)');
assert.equal(JM.cleanLocation('Location: Remote'), 'Remote');
assert.equal(JM.cleanLocation('Berlin - Remote'), 'Berlin (Remote)');
assert.equal(JM.locationFromDescription('About us\nLocation: Hyderabad, India\nWe build things'), 'Hyderabad, India');
assert.equal(JM.locationFromDescription('We build things in many cities.'), '');
assert.deepEqual({ ...JM.pick([['', 'a'], ['About the job', 'b'], ['Platform Engineer', 'c']], v => JM.cleanTitle(v)) }, { value: 'Platform Engineer', from: 'c' });

// ---------- AI refinement of job fields: only weak fields, only values found on the page ----------
assert.equal(needsExtractionClean({ source: 'LinkedIn', title: '', company: 'Acme', description: longJdForMeta(), meta: { weak: ['title'] } }), true);
assert.equal(needsExtractionClean({ source: 'LinkedIn', title: 'Engineer', company: 'Acme', description: longJdForMeta(), meta: { weak: ['location'] } }), false);
assert.equal(needsExtractionClean({ source: 'page heuristic', title: 'Engineer', company: 'Acme', description: longJdForMeta(), meta: { weak: ['location'] } }), true);
assert.equal(needsExtractionClean({ source: 'Indeed', title: 'Engineer', company: 'Acme', location: 'Pune', description: longJdForMeta(), meta: { weak: [] } }), false);
assert.equal(isGrounded('Senior Backend Engineer', 'Apply now: senior backend engineer (Java)'), true);
assert.equal(isGrounded('Staff Engineer', 'senior backend engineer'), false);
const pageJob = { url: 'https://careers.zeta.tech/jobs/backend-engineer', title: 'Join our team', company: '', location: '', description: 'Backend Engineer\nLocation: Bengaluru\nAbout Zeta: we build banking software.', hints: { pageTitle: 'Backend Engineer | Zeta Careers', h1: ['Join our team', 'Backend Engineer'] }, meta: { weak: ['title', 'company', 'location'] } };
assert.deepEqual(groundJobMeta({ title: 'Backend Engineer', company: 'Zeta', location: 'Bengaluru' }, pageJob), { title: 'Backend Engineer', company: 'Zeta', location: 'Bengaluru' });
assert.deepEqual(groundJobMeta({ title: 'Principal Architect', company: 'Google', location: 'Mountain View' }, pageJob), { title: '', company: '', location: '' });
assert.equal(groundJobMeta({ title: 'Backend Engineer', company: 'LinkedIn', location: '' }, pageJob).company, '');
assert.equal(groundJobMeta({ title: 'Backend Engineer' }, { ...pageJob, title: 'Backend Dev', meta: { weak: ['company'] } }).title, '', 'AI must not override a strong title');

// ---------- Form values: Markdown from AI becomes plain text that fits the field ----------
const mdAns = '**Why I fit:** I built *payment* services in `Java`.\n\n- Led migration to **Kafka**\n- Cut latency 40%\n\nSee [my GitHub](https://github.com/x).';
assert.equal(toPlainText(mdAns), 'Why I fit: I built payment services in Java.\n\n• Led migration to Kafka\n• Cut latency 40%\n\nSee my GitHub (https://github.com/x).');
assert.equal(toPlainText(mdAns, { multiline: false }), 'Why I fit: I built payment services in Java. Led migration to Kafka; Cut latency 40%; See my GitHub (https://github.com/x).');
assert.equal(toPlainText(mdAns, { multiline: false, maxLength: 60 }), 'Why I fit: I built payment services in Java.');
assert.equal(toPlainText('React, Node.js, snake_case_name and 5*3'), 'React, Node.js, snake_case_name and 5*3');
assert.equal(toPlainText('## Answer\nYes'), 'Answer\nYes');
const autofillSrc = readFileSync(new URL('../lib/autofill.js', import.meta.url), 'utf8');
assert.ok(autofillSrc.includes("opts.agreeTerms === true"), 'consent boxes are ticked only on an explicit request');
assert.ok(!/agreeTerms:\s*true/.test(readFileSync(new URL('../background.js', import.meta.url), 'utf8') + readFileSync(new URL('../sidepanel/sidepanel.js', import.meta.url), 'utf8') + readFileSync(new URL('../content/widget.js', import.meta.url), 'utf8')), 'no caller ticks consent boxes');

// ---------- Resume writing rules ----------
assert.ok(WRITING_GUIDE.includes('"known for"') && RESUME_RULES.includes('Responsible for'));
assert.equal(scrubCliches('Backend engineer with 5+ years building payment systems in Java. Known for teamwork and communication. Leveraged AWS to cut costs 30%. Passionate about clean code.'), 'Backend engineer with 5+ years building payment systems in Java. Used AWS to cut costs 30%.');
assert.equal(scrubCliches('Results-driven engineer with a proven track record of shipping APIs.'), 'Engineer shipping APIs.');
assert.equal(scrubCliches('Built dynamic programming solvers.'), 'Built dynamic programming solvers.');
assert.deepEqual(findCliches('Known for teamwork, results-driven and detail-oriented.'), ['known for', 'results-driven', 'detail-oriented']);
assert.equal(bulletIsGrounded('Built REST APIs in Java serving 2M users', 'Designed Java REST APIs serving 2M users'), true);
assert.equal(bulletIsGrounded('Built REST APIs in Java serving 2M users', 'Built Java REST APIs serving 2M users with Kafka'), false, 'no new technology');
assert.equal(bulletIsGrounded('Built REST APIs in Java serving 2M users', 'Built Java REST APIs serving 2M users, cutting latency 30%'), false, 'no new number');
assert.equal(bulletIsGrounded('Built REST APIs in Java serving 2M users', 'Built Java REST APIs on Kafka serving 2M users', { allowed: ['Kafka'] }), true);
assert.equal(bulletIsGrounded('Cut p99 latency by 40% for 3 services', 'Cut p99 latency for services', { requireAllNumbers: true }), false);
const tplSum = templateSummary({ profile: {}, match: finalMatch, jobA, model: m90, keywords: finalMatch.keywords.filter(k => !k.found) });
assert.ok(!/known for|excited to|passionate/i.test(tplSum), `Template summary has filler: ${tplSum}`);
assert.ok(findCliches(tplSum).length === 0, `Template summary has clichés: ${tplSum}`);

// ---------- Autofill: name fields. Preferred / middle / other names never get the first or full name ----------
{
  const rulesSrc = autofillSrc.slice(autofillSrc.indexOf('const RULES = ['), autofillSrc.indexOf('];', autofillSrc.indexOf('const RULES = [')) + 2);
  const RULES = vm.runInNewContext(rulesSrc.replace('const RULES =', '(').replace(/;$/, '') + ')');
  const keyFor = label => { for (const [k, re] of RULES) if (re.test(label.toLowerCase())) return k; return null; };
  assert.equal(keyFor('First name'), 'first');
  assert.equal(keyFor('Last name'), 'last');
  assert.equal(keyFor('Full name'), 'full');
  assert.equal(keyFor('Preferred first name'), 'preferred');
  assert.equal(keyFor('preferredname--firstname First Name'), 'preferred', 'Workday preferred-name section');
  assert.equal(keyFor('Preferred Name'), 'preferred');
  assert.equal(keyFor('Middle name'), 'middle');
  assert.equal(keyFor('legalnamesection_middlename Middle Name'), 'middle');
  assert.equal(keyFor('Middle initial'), 'middle');
  assert.equal(keyFor('Nickname'), 'preferred');
  assert.equal(keyFor('Maiden name'), 'otherName');
  assert.equal(keyFor('Preferred work location'), 'location');
  assert.equal((autofillSrc.match(/middle: p\.middleName \|\| '', preferred: p\.preferredName \|\| '', otherName: ''/g) || []).length, 2, 'both injected scripts fill these only from the profile');
  assert.ok(/OWN_NAME_KEYS\.includes\(key\)/.test(autofillSrc), 'screening / AI answers never fill own-name fields');
  assert.ok(/NO_GUESS_KEYS = \['middle', 'preferred', 'otherName', 'skip'\]/.test(readFileSync(new URL('../background.js', import.meta.url), 'utf8')));
}

// ---------- Learning from the user's edits (local only) ----------
{
  // The injected copies must match lib/field-memory.js exactly, or learned fields would never be found again.
  const copies = autofillSrc.match(/const normFieldLabel = l => (.+);\n/g) || [];
  assert.equal(copies.length, 2);
  const injectedNorm = vm.runInNewContext(copies[0].replace('const normFieldLabel = ', '(').replace(/;\n$/, ')'));
  for (const l of ['Preferred First Name *', 'Notice period (in days)', 'Ihr Vorname', 'Q3: Why us?', '']) assert.equal(injectedNorm(l), normFieldLabel(l));
  assert.equal((autofillSrc.match(/const SENSITIVE_FIELD_RE = (\/.+\/i);/g) || []).length, 2);
  assert.ok(autofillSrc.includes(`const SENSITIVE_FIELD_RE = ${SENSITIVE_FIELD_RE.toString()};`), 'injected SENSITIVE_FIELD_RE matches the module');

  const t0 = 1_000_000;
  let mem = {};
  mem = recordCorrection(mem, { host: 'acme.wd5.myworkdayjobs.com', label: 'Preferred First Name', key: 'first', from: 'Rahul', to: '', controlType: 'text' }, t0);
  const e1 = mem['acme.wd5.myworkdayjobs.com|preferred first name'];
  assert.equal(e1.skip, true); assert.equal(e1.kind, 'cleared');
  assert.equal(mem['*|preferred first name'].skip, true, 'a cleared field is skipped on every site');
  mem = recordCorrection(mem, { host: 'jobs.lever.co', label: 'Notice period (days)', key: 'notice', from: '30 days', to: '30', controlType: 'text' }, t0 + 1);
  mem = recordCorrection(mem, { host: 'boards.greenhouse.io', label: 'How did you hear about us?', key: '', from: '', to: 'LinkedIn', controlType: 'select' }, t0 + 2);
  mem = recordCorrection(mem, { host: 'boards.greenhouse.io', label: 'Why do you want to work at Acme?', key: '', from: '', to: 'Because I build payment systems.\nAnd I like Acme.', controlType: 'textarea' }, t0 + 3);
  assert.equal(mem['*|why do you want to work at acme'], undefined, 'long answers stay on their own site');
  assert.equal(recordCorrection(mem, { host: 'x.com', label: 'Password', from: '', to: 'hunter2' }), mem, 'passwords are never learned');
  assert.equal(recordCorrection(mem, { host: 'x.com', label: 'PAN number', from: '', to: 'ABCDE1234F' }), mem, 'ID numbers are never learned');
  assert.equal(recordCorrection(mem, { host: 'x.com', label: 'Date of birth', from: '', to: '01/01/1990' }), mem);
  assert.equal(recordCorrection(mem, { host: 'x.com', label: 'City', from: 'Pune', to: 'Pune' }), mem, 'no change, nothing learned');

  const inj = learnedForInjection(mem);
  assert.deepEqual(lookupLearned(inj, 'acme.wd5.myworkdayjobs.com', 'Preferred First Name *'), { skip: true });
  assert.deepEqual(lookupLearned(inj, 'careers.other.com', 'Preferred first name'), { skip: true });
  assert.deepEqual(lookupLearned(inj, 'boards.greenhouse.io', 'Notice period (days)'), { v: '30' }, 'short answers carry to other sites');
  assert.deepEqual(lookupLearned(inj, 'boards.greenhouse.io', 'Why do you want to work at Acme?'), { v: 'Because I build payment systems.\nAnd I like Acme.' });
  assert.equal(lookupLearned(inj, 'jobs.lever.co', 'Why do you want to work at Acme?'), null);
  assert.equal(lookupLearned(inj, 'jobs.lever.co', 'Portfolio URL'), null);

  // Forget one field
  const m2 = forgetEntry(mem, 'acme.wd5.myworkdayjobs.com|preferred first name');
  assert.equal(m2['*|preferred first name'], undefined);
  assert.ok(m2['jobs.lever.co|notice period days']);

  // The report the user can choose to post: labels and job-board domains only, never values
  assert.equal(reportHost('acme.wd5.myworkdayjobs.com'), 'myworkdayjobs.com');
  assert.equal(reportHost('careers.acme.co.in'), 'acme.co.in');
  const report = buildFieldReport(mem);
  assert.ok(report.includes('myworkdayjobs.com · "Preferred First Name" · Shortlist filled it as first name · I cleared it'), report);
  assert.ok(report.includes('lever.co · "Notice period (days)"'), report);
  assert.ok(!/Rahul|\b30\b|LinkedIn|Acme|acme\./.test(report), `report leaks values or company sites: ${report}`);
  assert.equal(buildFieldReport({}), '');

  // Size cap
  let big = {};
  for (let i = 0; i < 450; i++) big = recordCorrection(big, { host: `s${i}.example.com`, label: `Question number ${'x'.repeat(i % 5)} ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26) % 26)}`, from: '', to: 'a much longer answer that is site specific and not short at all, well over eighty characters in total length', controlType: 'textarea' }, i);
  assert.ok(Object.keys(big).length <= 400);
}

// Background full-JD fetcher (lib/bg-fetch.js) & upgraded autofill invariants
{
  const { normJobUrl, extractJobFromHtml, fetchFullJD } = await import('../lib/bg-fetch.js');
  const { undoAutofill } = await import('../lib/autofill.js');
  assert.equal(typeof undoAutofill, 'function', 'undoAutofill exported');

  // Canonical URL normalization
  assert.equal(normJobUrl('https://www.linkedin.com/jobs/search/?currentJobId=4119480297&trk=abc'), 'https://www.linkedin.com/jobs/view/4119480297');
  assert.equal(normJobUrl('https://www.linkedin.com/jobs/view/4119480297/?refId=xyz&utm_source=li'), 'https://www.linkedin.com/jobs/view/4119480297');
  assert.equal(normJobUrl('https://www.indeed.com/jobs?q=java&vjk=abc123def'), 'https://www.indeed.com/viewjob?jk=abc123def');
  assert.equal(normJobUrl('https://boards.greenhouse.io/stripe/jobs/999/?gh_src=abc&utm_medium=social'), 'https://boards.greenhouse.io/stripe/jobs/999');

  // JSON-LD extraction
  const ldHtml = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@type': 'JobPosting',
    title: 'Staff Backend Engineer',
    hiringOrganization: { name: 'Stripe' },
    description: '<p>Build distributed payment systems in Java, Go, and Kubernetes. 5+ years of experience with PostgreSQL and Kafka required for high-throughput financial APIs.</p>',
  })}</script></head><body></body></html>`;
  const ldJob = extractJobFromHtml(ldHtml);
  assert.equal(ldJob.title, 'Staff Backend Engineer');
  assert.equal(ldJob.company, 'Stripe');
  assert.ok(ldJob.description.includes('Kubernetes') && ldJob.description.includes('Kafka'));

  // LinkedIn guest fragment HTML extraction
  const liHtml = `<div class="show-more-less-html__markup"><p>We are looking for a Senior Java Engineer with Spring Boot, Docker, AWS, Kubernetes, and Kafka to scale our core banking platform globally.</p></div>`;
  const liJob = extractJobFromHtml(liHtml, { title: 'Senior Java Engineer', company: 'FinCo' });
  assert.equal(liJob.title, 'Senior Java Engineer');
  assert.ok(liJob.description.includes('Spring Boot'));

  // Greenhouse public JSON API adapter + deduplicated caching
  let fetchCalls = 0;
  const mockFetch = async url => {
    fetchCalls++;
    assert.ok(url.includes('boards-api.greenhouse.io/v1/boards/stripe/jobs/12345'), url);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        title: 'Backend Engineer',
        content: '&lt;p&gt;Own mission-critical Java and Go microservices running on Kubernetes with PostgreSQL, Redis, and Kafka across multiple AWS regions.&lt;/p&gt;',
      }),
    };
  };
  const gh1 = await fetchFullJD('https://boards.greenhouse.io/stripe/jobs/12345?gh_src=test', { company: 'Stripe' }, mockFetch);
  assert.equal(gh1.source, 'greenhouse-api');
  assert.ok(gh1.description.includes('PostgreSQL'));
  const gh2 = await fetchFullJD('https://boards.greenhouse.io/stripe/jobs/12345', { company: 'Stripe' }, mockFetch);
  assert.equal(gh2.description, gh1.description);
  assert.equal(fetchCalls, 1, 'second lookup served from cache with 0 network calls');
}

function longJdForMeta() { return 'We are hiring a Senior Backend Engineer to design scalable Java microservices, Kubernetes clusters, and cloud APIs for our global payments platform.'; }

console.log('ALL ASSERTIONS PASSED');
