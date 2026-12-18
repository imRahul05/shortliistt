// Functions injected into pages with chrome.scripting.executeScript({ func }). Each must be self-contained
// (no references to outer scope), so small helpers are repeated inside them on purpose.

/**
 * Look at the page's form: what kind it is, its fillable fields (including native & custom dropdowns),
 * proposed profile values, and its main action buttons.
 */
export function scanForm(profile = null, opts = {}) {
  const queryAll = (sel, root = document, out = []) => {
    try { out.push(...root.querySelectorAll(sel)); } catch {}
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) queryAll(sel, el.shadowRoot, out);
    }
    return out;
  };
  const visible = el => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
  };
  const text = el => (el.innerText || el.value || el.getAttribute('aria-label') || el.title || '').replace(/\s+/g, ' ').trim();
  const PLACEHOLDER_OPT = /^(select(\s+an?\s+option|\s+one|\s+country|\s+state)?|choose(\s+one)?|--+|please\s+select|none|pick\s+one|\s*)$/i;
  const selectIsEmpty = el => {
    if (!el.value || !String(el.value).trim()) return true;
    if (el.selectedIndex <= 0) {
      const opt = el.options?.[el.selectedIndex];
      if (!opt || !opt.value || PLACEHOLDER_OPT.test((opt.text || '').trim())) return true;
    }
    return false;
  };

  const p = profile || {};
  const [first, ...rest] = (p.name || '').trim().split(/\s+/);
  const loc = (p.location || '').split(',').map(s => s.trim());
  const values = {
    first: first || '', last: rest.join(' '), full: p.name || '', email: p.email || '', phone: p.phone || '',
    linkedin: p.linkedin || '', github: p.github || '', website: p.portfolio || p.github || '', location: p.location || '',
    city: loc[0] || '', country: loc[loc.length - 1] && loc.length > 1 ? loc[loc.length - 1] : '',
    title: p.targetTitle || '', company: p.currentCompany || '',
    years: p.yearsExperience != null && p.yearsExperience !== '' ? String(p.yearsExperience) : '', notice: p.noticePeriod || '',
    salary: p.expectedSalary || '', currentSalary: p.currentSalary || '',
    school: p.school || '', degree: p.degree || '', field: p.field || '', gradYear: p.gradYear || '',
    source: p.jobSource || '',
    // Only from the profile's own fields: never derived from the full name.
    middle: p.middleName || '', preferred: p.preferredName || '', otherName: '',
  };
  const RULES = [
    ['school', /school|university|college|institution/], ['degree', /^(?!.*(year|date)).*\b(degree|qualification)\b/], ['field', /field of study|major|discipline|specialization|specialisation/], ['gradYear', /graduation (year|date)|year of (graduation|passing)|passing year/],
    ['email', /e-?mail|username|user name|login id/], ['phone', /phone|mobile|contact number|\btel\b/], ['linkedin', /linkedin/], ['github', /github/],
    ['website', /website|portfolio|personal (site|url)|blog|other url/],
    // Preferred / middle / other names come before first & last, so "Preferred first name" or Workday's
    // "preferredName--firstName" never get the legal first name. They fill only from profile.middleName / preferredName.
    ['middle', /middle[\s_-]*(name|initial)|additional[\s_-]*name/], ['preferred', /preferred[\s_-]*(first[\s_-]*|last[\s_-]*|given[\s_-]*|full[\s_-]*)?name|nick[\s_-]*name|chosen[\s_-]*name|name you go by|known as/],
    ['otherName', /maiden[\s_-]*name|previous[\s_-]*(last[\s_-]*)?names?|former[\s_-]*names?|other[\s_-]*names?|alias/],
    ['first', /first[\s_-]*name|given[\s_-]*name|fname|forename/], ['last', /last[\s_-]*name|surname|family[\s_-]*name|lname/],
    ['full', /^(full[\s_-]*)?name$|your name|full name|candidate name|legal name|^name\b/],
    ['city', /\bcity\b|town/], ['country', /\bcountry\b/], ['location', /preferred (work )?locations?|work locations?|location|address|where are you based|current location/],
    ['title', /current (job )?title|job title|designation|current role|headline/], ['company', /current (company|employer)|employer|company name/],
    ['years', /relevant experience|full[- ]time experience|years of (total |relevant )?experience|total experience|experience \(years\)|how many years/],
    ['notice', /months of notice|notice period|notice\s*\(?(?:days|months)\)?/],
    ['currentSalary', /current (ctc|salary|compensation)/], ['salary', /expected (ctc|salary|compensation)|desired salary|salary expectation/],
    ['source', /where did you (see|hear|find)|how did you hear|referral source|job source/],
  ];
  const ERR_MSG_RE = /^(this (field|question) is required|required\.?$|please (enter|fill|provide|select)|invalid\b)/i;
  // Find adjacent left-column / sibling label text for 2-column grid/flex forms (e.g. Fabric, AntD, MUI, Tailwind).
  const rowLabelOf = el => {
    let cur = el;
    for (let depth = 0; depth < 4 && cur && cur !== document.body; depth++) {
      const parent = cur.parentElement;
      if (!parent) break;
      // Check previous sibling of cur inside parent
      let prev = cur.previousElementSibling;
      while (prev) {
        if (!prev.querySelector('input, textarea, select')) {
          const t = (prev.innerText || prev.textContent || '').replace(/\s+/g, ' ').trim();
          if (t && t.length >= 2 && t.length <= 160 && !ERR_MSG_RE.test(t)) return t;
        }
        prev = prev.previousElementSibling;
      }
      cur = parent;
    }
    return '';
  };
  const labelOf = el => {
    const parts = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('autocomplete'), el.getAttribute('data-automation-id'), el.getAttribute('data-qa'), el.getAttribute('data-testid')];
    if (el.id) { try { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) parts.push(l.textContent); } catch {} }
    const wrap = el.closest('label'); if (wrap) parts.push(wrap.textContent);
    const lb = el.getAttribute('aria-labelledby'); if (lb) lb.split(/\s+/).forEach(id => parts.push(document.getElementById(id)?.textContent));
    const field = el.closest('[data-automation-id^="formField"], .field, .form-group, .application-question, [class*="field"], [class*="question"], li');
    if (field) { const t = field.querySelector('label, legend, .label, [class*="label"]'); if (t) parts.push(t.textContent); }
    const rl = rowLabelOf(el);
    if (rl) parts.push(rl);
    return parts.filter(Boolean).join(' ').toLowerCase().replace(/\s+/g, ' ');
  };
  const niceLabel = el => {
    if (el.id) { try { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l?.textContent?.trim()) return l.textContent.replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim().slice(0, 110); } catch {} }
    const field = el.closest('[data-automation-id^="formField"], .field, .form-group, .application-question, [class*="field"], [class*="question"], li');
    const lbl = field?.querySelector('label, legend, .label, [class*="label"]');
    if (lbl?.textContent?.trim()) return lbl.textContent.replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim().slice(0, 110);
    const rl = rowLabelOf(el);
    if (rl) return rl.split('\n')[0].replace(/\s*\*\s*$/, '').trim().slice(0, 110);
    const raw = el.getAttribute('aria-label') || el.placeholder || el.name || el.id || 'Field';
    return raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 110);
  };
  // Learned from the user's own edits (lib/field-memory.js; copies kept identical, checked by the tests).
  const normFieldLabel = l => String(l || '').toLowerCase().replace(/\*/g, ' ').replace(/[0-9]+/g, ' ').replace(/[^a-z\u00c0-\u024f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const SENSITIVE_FIELD_RE = /password|passcode|\bssn\b|social security|passport|aadhaa?r|\bpan\b|national id|tax id|\btin\b|iban|swift|account (number|no)|routing|card number|credit card|debit card|\bcvv\b|\bcvc\b|security code|\botp\b|one[- ]time|verification code|captcha|date of birth|\bdob\b|birth ?date/i;
  const learnedFor = lbl => {
    const L = opts.learned || {}, sig = normFieldLabel(lbl);
    if (!sig || SENSITIVE_FIELD_RE.test(lbl)) return null;
    return L[`${location.hostname.toLowerCase()}|${sig}`] || L[`*|${sig}`] || null;
  };
  // Name fields that stay empty unless the profile has that exact value; AI and screening answers never fill them.
  const OWN_NAME_KEYS = ['middle', 'preferred', 'otherName'];
  // Workday's preferred-name section reuses "First Name": learn it under its own name so it never feeds the legal first name.
  const sigLabel = (lbl, key) => OWN_NAME_KEYS.includes(key) && !/middle|preferred|maiden|previous|former|other|alias|nick|chosen|known as/i.test(lbl)
    ? `${{ middle: 'Middle', preferred: 'Preferred', otherName: 'Other' }[key]} ${lbl}` : lbl;
  const formatValForLabel = (key, rawVal, label) => {
    if (!rawVal) return '';
    if (key === 'notice' && /\bmonth/i.test(label)) {
      const mDays = String(rawVal).match(/(\d+)\s*day/i);
      if (mDays) return String(Math.max(1, Math.round(+mDays[1] / 30)));
      const mMo = String(rawVal).match(/(\d+)\s*month/i);
      if (mMo) return mMo[1];
      if (/immediate|0/i.test(String(rawVal))) return '0';
    }
    return rawVal;
  };
  const matchKey = (el, type) => {
    const label = labelOf(el);
    let key = null;
    if (type === 'email') key = 'email';
    else if (type === 'tel') key = 'phone';
    else for (const [k, re] of RULES) if (re.test(label)) { key = k; break; }
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (!key && ac) key = { 'given-name': 'first', 'family-name': 'last', 'additional-name': 'middle', nickname: 'preferred', name: 'full', email: 'email', username: 'email', tel: 'phone', 'address-level2': 'city', 'country-name': 'country', url: 'website', 'organization-title': 'title', organization: 'company' }[ac] || null;
    return { key, label };
  };
  const ensureId = el => {
    let id = el.getAttribute('data-shortlist-field');
    if (!id) { id = 'f_' + Math.random().toString(36).slice(2, 9); el.setAttribute('data-shortlist-field', id); }
    return id;
  };

  const rawInputs = queryAll('input, textarea, select').filter(el => !el.disabled && el.type !== 'hidden' && visible(el));
  // Custom dropdown triggers (ARIA combobox, React-Select, Workday selectWidget, etc.)
  const customTriggers = queryAll('[role="combobox"], [aria-haspopup="listbox"], [data-automation-id="selectWidget"], [data-automation-id="multiselectInputContainer"], .select__control, .react-select__control')
    .filter(el => visible(el) && !el.disabled && el.tagName !== 'SELECT');
  const seenEls = new Set();
  const controls = [];
  for (const el of rawInputs) {
    seenEls.add(el);
    controls.push({ el, isCustom: false });
  }
  for (const el of customTriggers) {
    if (seenEls.has(el)) continue;
    const innerInput = el.querySelector('input:not([type=hidden])');
    if (innerInput && seenEls.has(innerInput)) {
      const item = controls.find(c => c.el === innerInput);
      if (item) item.isCustom = true;
      continue;
    }
    seenEls.add(el);
    controls.push({ el, isCustom: true });
  }

  const passwords = rawInputs.filter(el => el.type === 'password');
  const files = queryAll('input[type="file"]').filter(el => !el.disabled);
  const PHOTO_RE = /photo|picture|headshot|avatar|profile (image|pic)|passport size/i;
  const isPhoto = i => PHOTO_RE.test(labelOf(i)) || (/^image\//.test(i.accept || '') && !/pdf|doc/.test(i.accept || ''));

  const fields = [];
  let fillableCount = 0, emptyCount = 0;

  for (const { el, isCustom } of controls) {
    const type = (el.type || (el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : 'text')).toLowerCase();
    if (['submit', 'button', 'image', 'reset', 'checkbox', 'radio', 'file', 'hidden'].includes(type)) continue;
    if (type === 'password') {
      fields.push({
        id: ensureId(el), label: niceLabel(el) || 'Password', controlType: 'password',
        matchedKey: 'password', currentValue: el.value ? '••••••' : '', proposedValue: opts.hasPassword ? 'Saved / generated password' : 'Auto-generated password',
        checked: !el.value, status: el.value ? 'filled' : 'ready',
      });
      continue;
    }
    const controlType = isCustom || el.getAttribute('role') === 'combobox' || el.getAttribute('aria-haspopup') === 'listbox'
      ? 'combobox'
      : el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : 'text';
    if (el.readOnly && controlType !== 'combobox') continue;

    fillableCount++;
    const currentVal = controlType === 'select'
      ? (selectIsEmpty(el) ? '' : (el.options[el.selectedIndex]?.text || el.value || '').trim())
      : controlType === 'combobox'
        ? (el.value || el.querySelector('.select__single-value, .react-select__single-value, [data-automation-id="selectedItem"]')?.textContent || (el.tagName === 'BUTTON' && !PLACEHOLDER_OPT.test(text(el)) ? text(el) : '')).trim()
        : String(el.value || '').trim();
    const isEmpty = !currentVal || PLACEHOLDER_OPT.test(currentVal);
    if (isEmpty) emptyCount++;

    let { key, label } = matchKey(el, type);
    const displayLabel = niceLabel(el);
    const lrn = learnedFor(sigLabel(displayLabel, key));
    if (lrn?.skip) {
      // The user cleared this field last time: leave it empty, and keep AI away from it.
      fields.push({
        id: ensureId(el), label: displayLabel, controlType,
        matchedKey: 'skip', currentValue: isEmpty ? '' : currentVal, proposedValue: '',
        checked: false, status: isEmpty ? 'missing' : 'filled', source: 'learned',
      });
      continue;
    }
    if (lrn?.v) key = 'learned';
    const proposed = lrn?.v ? lrn.v : key ? formatValForLabel(key, values[key] || '', label) : '';
    if (key && proposed) {
      fields.push({
        id: ensureId(el), label: displayLabel, controlType,
        matchedKey: key, currentValue: isEmpty ? '' : currentVal, proposedValue: proposed,
        checked: isEmpty, status: isEmpty ? 'ready' : 'filled', ...(lrn?.v ? { source: 'learned' } : {}),
      });
    } else if (displayLabel && displayLabel !== 'Field') {
      // Surface all visible unmatched fields (both empty -> missing, and manually typed -> filled) so progress reflects the true form on screen.
      fields.push({
        id: ensureId(el), label: displayLabel, controlType,
        matchedKey: key || '', currentValue: isEmpty ? '' : currentVal, proposedValue: '',
        checked: false, status: isEmpty ? 'missing' : 'filled',
      });
    }
  }

  // File inputs (resume / photo / cover letter)
  const COVER_RE = /cover[\s_-]*letter|letter of (interest|motivation|application)|motivation letter/i;
  const isCoverFile = i => COVER_RE.test(labelOf(i));
  let hasCoverText = false, hasCoverFile = false;
  for (const ta of queryAll('textarea').filter(el => !el.disabled && !el.readOnly && visible(el))) {
    if (COVER_RE.test(labelOf(ta))) {
      ta.setAttribute('data-shortlist-cover', 'text');
      hasCoverText = true;
    }
  }
  for (const fEl of files) {
    if (isCoverFile(fEl)) {
      fEl.setAttribute('data-shortlist-cover', 'file');
      hasCoverFile = true;
      continue;
    }
    const photo = isPhoto(fEl);
    if (photo && !opts.hasPhoto) continue;
    if (!photo && !opts.hasResume) continue;
    const hasFile = !!fEl.files?.length;
    fields.push({
      id: ensureId(fEl), label: photo ? 'Profile photo' : 'Resume / CV', controlType: 'file',
      matchedKey: photo ? 'photo' : 'resume', currentValue: hasFile ? fEl.files[0].name : '',
      proposedValue: photo ? (opts.photoName || 'Profile photo') : (opts.resumeName || 'Resume file'),
      checked: !hasFile, status: hasFile ? 'filled' : 'ready',
    });
  }

  const pageText = (document.body?.innerText || '').slice(0, 20000).toLowerCase();
  const ACTION = /^(create (an? |your )?(account|profile)|sign ?up|register|join now|sign ?in|log ?in|next( step| page)?|continue( to .{1,24})?|proceed( to .{1,24})?|save( (and|&) (continue|next|proceed))?|submit( (my |your )?application)?|confirm( (and|&) (continue|submit|apply))?|complete( application)?|finish( application)?|apply( now| manually| for this (job|role|position))?|start (your )?application|begin (your )?application|review( (and|&) submit)?|send( application)?|verify)$/i;
  const SIGNUP_LINK = /^(create (an? |your )?(account|profile)|create one|sign ?up( now| here| below)?|register( now| here| below)?|new (user|candidate|applicant)\??|first[- ]time (user|applicant)|join now|get started|start (your )?application|begin (your )?application|don'?t have an? (account|profile)\??\s*(sign ?up|register|create( an? (account|profile)| one)?)?)$/i;
  const SIGNUP_CTX = /(create (an? |your )?(account|profile)|sign ?up below|register below|don'?t have an? (account|profile)|new (user|candidate|applicant)|first[- ]time (user|applying))/i;
  const NOT_SIGNUP = /^(sign ?in|log ?in|forgot|reset|cancel|back|close|help|privacy|terms)/i;
  const candidates = queryAll('button, input[type=submit], input[type=button], [role=button], a, [data-automation-id$="Button"], [data-automation-id$="SubmitButton"], [data-automation-id*="createAccount" i], [data-automation-id*="signUp" i]').filter(visible);
  const actions = [];
  const seen = new Set();
  let signupAction = null;
  for (const el of candidates) {
    const label = text(el).replace(/\s*[→›>]$/, '');
    if (!label || label.length > 48) continue;
    const isLink = el.tagName === 'A' && el.getAttribute('role') !== 'button';
    let isSignup = SIGNUP_LINK.test(label) || /createAccount|signUp|createProfile/i.test(el.getAttribute('data-automation-id') || '');
    // Contextual detection: e.g. "To apply to Accenture, please create a profile. Sign up below. [START APPLICATION]"
    if (!isSignup && !NOT_SIGNUP.test(label) && (!isLink || ACTION.test(label))) {
      const box = el.closest('section, form, div, article, li');
      const ctx = (box?.innerText || '').trim();
      if (ctx.length > 0 && ctx.length < 300 && SIGNUP_CTX.test(ctx)) isSignup = true;
    }
    if (isLink && !isSignup) continue;
    if (!ACTION.test(label) && !isSignup) continue;
    const lk = label.toLowerCase();
    if (seen.has(lk)) continue;
    seen.add(lk);
    const key = el.getAttribute('data-shortlist-action') || Math.random().toString(36).slice(2, 10);
    el.setAttribute('data-shortlist-action', key);
    const act = { key, label, primary: false, isSignup };
    actions.push(act);
    if (isSignup && !signupAction) signupAction = act;
  }
  const hasResumeFile = files.some(f => !isPhoto(f) && !isCoverFile(f) && (/resume|cv|curriculum/i.test(labelOf(f)) || emptyCount >= 1));
  const signupWords = /(create (an )?account|sign ?up|register|verify (new )?password|confirm password|re-?enter password)/i;
  const PROG_RE = /continue|next|proceed|submit|confirm|complete|finish|save (and|&) (continue|next|proceed)|send application|review/i;
  const filledCount = fields.filter(f => f.status === 'filled').length;
  let kind = 'none';
  if (passwords.length >= 2 || (passwords.length === 1 && signupWords.test(pageText) && !/forgot (your )?password/i.test(pageText))) kind = 'signup';
  else if (passwords.length === 1) kind = 'signin';
  else if (emptyCount >= 2 || hasResumeFile || hasCoverText || hasCoverFile || fields.some(f => f.status === 'ready' && f.controlType !== 'file') || (filledCount >= 2 && actions.some(a => PROG_RE.test(a.label)))) kind = 'application';
  const PRIMARY = { signup: /create|sign ?up|register|join/i, signin: /sign ?in|log ?in/i, application: /continue|next|proceed|submit|apply|save|review|send|confirm|complete|finish/i, none: /continue|next|proceed|submit|apply/i };
  for (const a of actions) a.primary = PRIMARY[kind].test(a.label);
  const rank = a => (kind === 'application' && PROG_RE.test(a.label) ? 2 : a.primary ? 1 : 0);
  actions.sort((a, b) => rank(b) - rank(a));
  const terms = rawInputs.filter(el => el.type === 'checkbox' && !el.checked).some(el => /agree|consent|terms|privacy|i have read/i.test((el.closest('label, div, li')?.innerText || '') + (el.getAttribute('aria-label') || '')));
  return { kind, host: location.hostname, fillable: fillableCount, empty: emptyCount, passwords: passwords.length, files: files.length, actions, signupAction, coverLetter: { text: hasCoverText, file: hasCoverFile }, terms, fields, title: document.title };
}

/** Click one of the page's buttons found by scanForm (Workday puts a "click_filter" overlay over its buttons). */
export function clickAction(key) {
  const findDeep = (sel, root = document) => {
    const hit = root.querySelector(sel);
    if (hit) return hit;
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) { const r = findDeep(sel, el.shadowRoot); if (r) return r; }
    }
    return null;
  };
  const el = findDeep(`[data-shortlist-action="${CSS.escape(key)}"]`);
  if (!el) return false;
  const target = el.querySelector('[data-automation-id="click_filter"]') || el.parentElement?.querySelector(':scope > [data-automation-id="click_filter"]') || el;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
  target.click();
  return true;
}

/** Smoothly scroll to and highlight a specific detected field on the page. */
export function scrollToField(id) {
  const findDeep = (sel, root = document) => {
    const hit = root.querySelector(sel);
    if (hit) return hit;
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) { const r = findDeep(sel, el.shadowRoot); if (r) return r; }
    }
    return null;
  };
  const el = findDeep(`[data-shortlist-field="${CSS.escape(id)}"]`);
  if (!el) return false;
  const target = el.type === 'file' ? (el.closest('[class*="upload"], [class*="drop"], label') || el.parentElement || el) : el;
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const prevTransition = target.style.transition;
  const prevShadow = target.style.boxShadow;
  target.style.transition = 'box-shadow .25s ease';
  target.style.boxShadow = '0 0 0 3px rgba(37,99,235,.45)';
  setTimeout(() => { target.style.boxShadow = prevShadow; target.style.transition = prevTransition; }, 1200);
  return true;
}

/**
 * Fill the page asynchronously (supporting native inputs, native <select>, custom ARIA/React-Select/Workday
 * dropdowns, file uploads, and smooth on-page fill animations + floating checkmarks).
 */
export async function autofillPage(profile, file, opts = {}) {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const queryAll = (sel, root = document, out = []) => {
    try { out.push(...root.querySelectorAll(sel)); } catch {}
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) queryAll(sel, el.shadowRoot, out);
    }
    return out;
  };
  const visible = el => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const PLACEHOLDER_OPT = /^(select(\s+an?\s+option|\s+one|\s+country|\s+state)?|choose(\s+one)?|--+|please\s+select|none|pick\s+one|\s*)$/i;
  const selectIsEmpty = el => {
    if (!el.value || !String(el.value).trim()) return true;
    if (el.selectedIndex <= 0) {
      const opt = el.options?.[el.selectedIndex];
      if (!opt || !opt.value || PLACEHOLDER_OPT.test((opt.text || '').trim())) return true;
    }
    return false;
  };

  // Markdown -> plain text for form fields (inline copy of toPlainText in lib/text.js; this function must stay self-contained).
  const plain = (md, { multiline = true, maxLength = 0 } = {}) => {
    let t = String(md ?? '').replace(/\r\n?/g, '\n');
    t = t.replace(/^[ \t]*```[\w-]*[ \t]*$/gm, '').replace(/`([^`\n]+)`/g, '$1').replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, (m, txt, url) => (txt.trim() === url ? url : `${txt} (${url})`))
      .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '').replace(/^[ \t]{0,3}>[ \t]?/gm, '').replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, '')
      .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2').replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, '$1$2')
      .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2').replace(/~~([^~\n]+)~~/g, '$1')
      .replace(/^[ \t]*[-*+•][ \t]+/gm, '• ').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    if (!multiline) t = t.split('\n').map(l => l.replace(/^•\s+/, '').trim()).filter(Boolean).map((l, i, a) => (i < a.length - 1 && !/[.!?;:,]$/.test(l) ? l + ';' : l)).join(' ');
    if (maxLength > 0 && t.length > maxLength) {
      const cut = t.slice(0, maxLength);
      const sentence = cut.match(/^[\s\S]*[.!?](?=\s|$)/);
      t = (sentence && sentence[0].length >= maxLength * 0.6 ? sentence[0] : cut.replace(/\s+\S*$/, '')).trim();
    }
    return t;
  };
  /** Shape a value for the control it goes into: plain text, the field's length limit, numbers for number inputs. */
  const fitValue = (el, v, controlType) => {
    const max = el.maxLength > 0 ? el.maxLength : 0;
    if (controlType === 'textarea') return plain(v, { multiline: true, maxLength: max });
    let out = plain(v, { multiline: false, maxLength: controlType === 'text' ? max : 0 });
    if (el.type === 'number') {
      const n = out.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
      out = n ? n[0] : '';
      if (out && el.step && !/\./.test(el.step) && el.step !== 'any') out = String(Math.round(+out));
    }
    return out;
  };

  // Inject smooth on-page animation stylesheet once per frame.
  if (!document.getElementById('shortlist-af-style')) {
    const st = document.createElement('style');
    st.id = 'shortlist-af-style';
    st.textContent = `
      @keyframes sl-fill-pop{0%{box-shadow:0 0 0 0 rgba(18,128,74,.45)}50%{box-shadow:0 0 0 4px rgba(18,128,74,.28)}100%{box-shadow:0 0 0 2px rgba(18,128,74,.38)}}
      @keyframes sl-warn-pulse{0%,100%{box-shadow:0 0 0 2px rgba(245,158,11,.5)}50%{box-shadow:0 0 0 5px rgba(245,158,11,.22)}}
      @keyframes sl-badge-in{0%{opacity:0;transform:scale(.5) translateY(3px)}100%{opacity:1;transform:scale(1) translateY(0)}}
      .sl-af-filled{animation:sl-fill-pop .55s cubic-bezier(.22,1,.36,1) forwards!important;border-color:#12804a!important}
      .sl-af-warn{animation:sl-warn-pulse 1.1s ease 2!important}
      .sl-af-badge{position:fixed;z-index:2147483645;pointer-events:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:99px;font:700 11px/1 system-ui,sans-serif;color:#fff;box-shadow:0 2px 6px rgba(0,0,0,.18);animation:sl-badge-in .26s cubic-bezier(.22,1,.36,1);transition:opacity .4s ease}
      .sl-af-badge.ok{background:#12804a}.sl-af-badge.warn{background:#d97706}
      @media (prefers-reduced-motion:reduce){.sl-af-filled,.sl-af-warn,.sl-af-badge{animation:none!important}}
    `;
    (document.head || document.documentElement).appendChild(st);
  }
  const showBadge = (el, kind = 'ok') => {
    try {
      const target = el.type === 'file' ? (el.closest('[class*="upload"], [class*="drop"], label') || el.parentElement || el) : el;
      target.classList.remove('sl-af-filled', 'sl-af-warn');
      void target.offsetWidth;
      target.classList.add(kind === 'ok' ? 'sl-af-filled' : 'sl-af-warn');
      const r = target.getBoundingClientRect();
      if (r.width > 4 && r.height > 4) {
        const b = document.createElement('span');
        b.className = `sl-af-badge ${kind}`;
        b.textContent = kind === 'ok' ? '✓' : '!';
        b.style.top = Math.max(4, r.top - 7) + 'px';
        b.style.left = Math.min(window.innerWidth - 22, r.right - 11) + 'px';
        document.documentElement.appendChild(b);
        setTimeout(() => { b.style.opacity = '0'; setTimeout(() => b.remove(), 420); }, 3200);
      }
    } catch {}
  };

  const p = profile || {};
  const [first, ...rest] = (p.name || '').trim().split(/\s+/);
  const loc = (p.location || '').split(',').map(s => s.trim());
  const values = {
    first: first || '', last: rest.join(' '), full: p.name || '', email: p.email || '', phone: p.phone || '',
    linkedin: p.linkedin || '', github: p.github || '', website: p.portfolio || p.github || '', location: p.location || '',
    city: loc[0] || '', country: loc[loc.length - 1] && loc.length > 1 ? loc[loc.length - 1] : '',
    title: p.targetTitle || '', company: p.currentCompany || '',
    years: p.yearsExperience != null && p.yearsExperience !== '' ? String(p.yearsExperience) : '', notice: p.noticePeriod || '',
    salary: p.expectedSalary || '', currentSalary: p.currentSalary || '',
    school: p.school || '', degree: p.degree || '', field: p.field || '', gradYear: p.gradYear || '',
    source: p.jobSource || '',
    // Only from the profile's own fields: never derived from the full name.
    middle: p.middleName || '', preferred: p.preferredName || '', otherName: '',
  };
  const RULES = [
    ['school', /school|university|college|institution/], ['degree', /^(?!.*(year|date)).*\b(degree|qualification)\b/], ['field', /field of study|major|discipline|specialization|specialisation/], ['gradYear', /graduation (year|date)|year of (graduation|passing)|passing year/],
    ['email', /e-?mail|username|user name|login id/], ['phone', /phone|mobile|contact number|\btel\b/], ['linkedin', /linkedin/], ['github', /github/],
    ['website', /website|portfolio|personal (site|url)|blog|other url/],
    // Preferred / middle / other names come before first & last, so "Preferred first name" or Workday's
    // "preferredName--firstName" never get the legal first name. They fill only from profile.middleName / preferredName.
    ['middle', /middle[\s_-]*(name|initial)|additional[\s_-]*name/], ['preferred', /preferred[\s_-]*(first[\s_-]*|last[\s_-]*|given[\s_-]*|full[\s_-]*)?name|nick[\s_-]*name|chosen[\s_-]*name|name you go by|known as/],
    ['otherName', /maiden[\s_-]*name|previous[\s_-]*(last[\s_-]*)?names?|former[\s_-]*names?|other[\s_-]*names?|alias/],
    ['first', /first[\s_-]*name|given[\s_-]*name|fname|forename/], ['last', /last[\s_-]*name|surname|family[\s_-]*name|lname/],
    ['full', /^(full[\s_-]*)?name$|your name|full name|candidate name|legal name|^name\b/],
    ['city', /\bcity\b|town/], ['country', /\bcountry\b/], ['location', /preferred (work )?locations?|work locations?|location|address|where are you based|current location/],
    ['title', /current (job )?title|job title|designation|current role|headline/], ['company', /current (company|employer)|employer|company name/],
    ['years', /relevant experience|full[- ]time experience|years of (total |relevant )?experience|total experience|experience \(years\)|how many years/],
    ['notice', /months of notice|notice period|notice\s*\(?(?:days|months)\)?/],
    ['currentSalary', /current (ctc|salary|compensation)/], ['salary', /expected (ctc|salary|compensation)|desired salary|salary expectation/],
    ['source', /where did you (see|hear|find)|how did you hear|referral source|job source/],
  ];
  const rowLabelOf = el => {
    let cur = el;
    for (let depth = 0; depth < 4 && cur && cur !== document.body; depth++) {
      const parent = cur.parentElement;
      if (!parent) break;
      let prev = cur.previousElementSibling;
      while (prev) {
        if (!prev.querySelector('input, textarea, select')) {
          const t = (prev.innerText || prev.textContent || '').replace(/\s+/g, ' ').trim();
          if (t && t.length >= 2 && t.length <= 120) return t;
        }
        prev = prev.previousElementSibling;
      }
      cur = parent;
    }
    return '';
  };
  const labelOf = el => {
    const parts = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('autocomplete'), el.getAttribute('data-automation-id'), el.getAttribute('data-qa'), el.getAttribute('data-testid')];
    if (el.id) { try { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) parts.push(l.textContent); } catch {} }
    const wrap = el.closest('label'); if (wrap) parts.push(wrap.textContent);
    const lb = el.getAttribute('aria-labelledby'); if (lb) lb.split(/\s+/).forEach(id => parts.push(document.getElementById(id)?.textContent));
    const field = el.closest('[data-automation-id^="formField"], .field, .form-group, .application-question, [class*="field"], [class*="question"], li');
    if (field) { const t = field.querySelector('label, legend, .label, [class*="label"]'); if (t) parts.push(t.textContent); }
    const rl = rowLabelOf(el);
    if (rl) parts.push(rl);
    return parts.filter(Boolean).join(' ').toLowerCase().replace(/\s+/g, ' ');
  };
  const niceLabel = el => {
    if (el.id) { try { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l?.textContent?.trim()) return l.textContent.replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim().slice(0, 110); } catch {} }
    const field = el.closest('[data-automation-id^="formField"], .field, .form-group, .application-question, [class*="field"], [class*="question"], li');
    const lbl = field?.querySelector('label, legend, .label, [class*="label"]');
    if (lbl?.textContent?.trim()) return lbl.textContent.replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim().slice(0, 110);
    const rl = rowLabelOf(el);
    if (rl) return rl.split('\n')[0].replace(/\s*\*\s*$/, '').trim().slice(0, 110);
    const raw = el.getAttribute('aria-label') || el.placeholder || el.name || el.id || 'Field';
    return raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 110);
  };
  // Learned from the user's own edits (lib/field-memory.js; copies kept identical, checked by the tests).
  const normFieldLabel = l => String(l || '').toLowerCase().replace(/\*/g, ' ').replace(/[0-9]+/g, ' ').replace(/[^a-z\u00c0-\u024f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const SENSITIVE_FIELD_RE = /password|passcode|\bssn\b|social security|passport|aadhaa?r|\bpan\b|national id|tax id|\btin\b|iban|swift|account (number|no)|routing|card number|credit card|debit card|\bcvv\b|\bcvc\b|security code|\botp\b|one[- ]time|verification code|captcha|date of birth|\bdob\b|birth ?date/i;
  const learnedFor = lbl => {
    const L = opts.learned || {}, sig = normFieldLabel(lbl);
    if (!sig || SENSITIVE_FIELD_RE.test(lbl)) return null;
    return L[`${location.hostname.toLowerCase()}|${sig}`] || L[`*|${sig}`] || null;
  };
  // Name fields that stay empty unless the profile has that exact value; AI and screening answers never fill them.
  const OWN_NAME_KEYS = ['middle', 'preferred', 'otherName'];
  // Workday's preferred-name section reuses "First Name": learn it under its own name so it never feeds the legal first name.
  const sigLabel = (lbl, key) => OWN_NAME_KEYS.includes(key) && !/middle|preferred|maiden|previous|former|other|alias|nick|chosen|known as/i.test(lbl)
    ? `${{ middle: 'Middle', preferred: 'Preferred', otherName: 'Other' }[key]} ${lbl}` : lbl;
  const formatValForLabel = (key, rawVal, label) => {
    if (!rawVal) return '';
    if (key === 'notice' && /\bmonth/i.test(label)) {
      const mDays = String(rawVal).match(/(\d+)\s*day/i);
      if (mDays) return String(Math.max(1, Math.round(+mDays[1] / 30)));
      const mMo = String(rawVal).match(/(\d+)\s*month/i);
      if (mMo) return mMo[1];
      if (/immediate|0/i.test(String(rawVal))) return '0';
    }
    return rawVal;
  };

  // Multi-tier option scorer for both native <select> and custom dropdowns.
  const ALIASES = {
    us: ['united states', 'united states of america', 'usa', 'u.s.', 'u.s.a.'],
    usa: ['united states', 'united states of america', 'us'],
    'united states': ['usa', 'us', 'united states of america'],
    uk: ['united kingdom', 'great britain', 'gb'],
    'united kingdom': ['uk', 'great britain', 'gb'],
    in: ['india'], india: ['in', 'bharat'],
    ca: ['canada'], canada: ['ca'],
    bachelor: ["bachelor's", 'bachelors', 'b.tech', 'btech', 'b.e', 'b.s', 'bs', 'bsc', 'b.sc', 'undergraduate'],
    master: ["master's", 'masters', 'm.tech', 'mtech', 'm.s', 'ms', 'msc', 'm.sc', 'graduate'],
    phd: ['ph.d', 'doctorate', 'doctoral'],
    immediate: ['immediately', '0 days', '0 weeks', 'now', 'asap'],
  };
  const expandWant = want => {
    const w = String(want || '').trim().toLowerCase();
    const set = new Set([w]);
    for (const [k, list] of Object.entries(ALIASES)) {
      if (w === k || w.includes(k) || list.some(a => w === a || w.includes(a))) {
        set.add(k);
        list.forEach(a => set.add(a));
      }
    }
    return [...set];
  };
  const scoreOption = (optText, optVal, want, key) => {
    const t = String(optText || '').trim().toLowerCase();
    const v = String(optVal || '').trim().toLowerCase();
    if (!t || PLACEHOLDER_OPT.test(t)) return 0;
    const w = String(want || '').trim().toLowerCase();
    if (!w) return 0;
    if (t === w || (v && v === w)) return 100;
    // Numeric range match for years of experience (e.g. "5" matches "3-5 years" or "5+ years")
    if (key === 'years' && /^\d+(\.\d+)?$/.test(w)) {
      const n = parseFloat(w);
      const rng = t.match(/(\d+)\s*[-–to]+\s*(\d+)/);
      if (rng && n >= +rng[1] && n <= +rng[2]) return 92;
      const plus = t.match(/(\d+)\s*\+/);
      if (plus && n >= +plus[1]) return 88;
      if (new RegExp(`\\b${Math.floor(n)}\\b`).test(t)) return 85;
    }
    const alts = expandWant(w);
    for (const a of alts) {
      if (t === a || (v && v === a)) return 95;
    }
    for (const a of alts) {
      if (a.length >= 2 && (t.startsWith(a) || t.includes(a))) return 75;
    }
    if (w.length > 3 && w.includes(t) && t.length > 2) return 65;
    return 0;
  };

  // Watch a field Shortlist filled (or left empty) for the user's own edits, and report them to the background,
  // which keeps them in chrome.storage.local (lib/field-memory.js). Only trusted user typing counts, so a site
  // reformatting a value never looks like a correction. Secrets, ids and card numbers are never watched.
  const watchEdits = (el, key, filledValue, controlType, lbl) => {
    if (opts.learn === false || !lbl || lbl === 'Field' || SENSITIVE_FIELD_RE.test(lbl) || SENSITIVE_FIELD_RE.test(labelOf(el))) return;
    el.dataset.shortlistFilled = filledValue;
    el.dataset.shortlistKey = key || '';
    if (el.dataset.shortlistWatch) return;
    el.dataset.shortlistWatch = '1';
    let dirty = false;
    const mark = e => { if (e.isTrusted) dirty = true; };
    const report = () => {
      if (!dirty) return;
      dirty = false;
      const now = controlType === 'select'
        ? (selectIsEmpty(el) ? '' : (el.options[el.selectedIndex]?.text || '').trim())
        : String(el.value || '').trim();
      const was = el.dataset.shortlistFilled || '';
      if (now === was) return;
      el.dataset.shortlistFilled = now;
      try { chrome.runtime.sendMessage({ type: 'field-correction', host: location.hostname, label: lbl, key: el.dataset.shortlistKey || '', from: was, to: now.slice(0, 2000), controlType }).catch?.(() => {}); } catch {}
    };
    el.addEventListener('input', mark, true);
    el.addEventListener('change', e => { mark(e); report(); }, true);
    el.addEventListener('blur', report, true);
  };
  const setVal = (el, v, doBlur = true) => {
    el.focus();
    try {
      const tracker = el._valueTracker;
      if (tracker) tracker.setValue('');
    } catch {}
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, v); else el.value = v;
    try { el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: String(v) })); }
    catch { el.dispatchEvent(new Event('input', { bubbles: true })); }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    if (doBlur) el.dispatchEvent(new Event('blur', { bubbles: true }));
  };
  const clickMouse = el => {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
    el.click();
  };

  // Async custom dropdown filler (ARIA combobox, React-Select, Workday selectWidget/searchBox)
  const fillCustomDropdown = async (el, want, key) => {
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const trigger = el.closest('.select__control, .react-select__control, [data-automation-id="selectWidget"]') || el;
    clickMouse(trigger);
    if (el.tagName === 'INPUT' && !el.readOnly) {
      setVal(el, want, false);
    } else {
      el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    }
    // Wait up to 480ms for listbox/options portal to appear
    const OPT_SEL = '[role="option"], [data-automation-id="promptOption"], [id*="react-select"][id*="-option-"], [class*="select__option"], [role="listbox"] li, [role="menu"] [role="menuitem"]';
    let optsList = [];
    for (let attempt = 0; attempt < 8; attempt++) {
      await sleep(65);
      optsList = queryAll(OPT_SEL).filter(visible);
      if (optsList.length) break;
    }
    if (!optsList.length) {
      document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      return false;
    }
    let best = null, bestScore = 0;
    for (const o of optsList) {
      const sc = scoreOption(o.innerText || o.textContent, o.getAttribute('data-value') || '', want, key);
      if (sc > bestScore) { bestScore = sc; best = o; }
    }
    if (!best || bestScore < 65) {
      document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      return false;
    }
    best.scrollIntoView({ block: 'nearest' });
    clickMouse(best);
    await sleep(60);
    return true;
  };

  const selectedSet = Array.isArray(opts.selectedIds) ? new Set(opts.selectedIds) : null;
  const overwrite = !!opts.overwrite;
  let filled = 0, attached = 0, passwordFilled = 0, photoAttached = 0;
  const results = [];

  const rawInputs = queryAll('input, textarea, select').filter(el => !el.disabled && el.type !== 'hidden' && visible(el));
  const customTriggers = queryAll('[role="combobox"], [aria-haspopup="listbox"], [data-automation-id="selectWidget"], [data-automation-id="multiselectInputContainer"], .select__control, .react-select__control')
    .filter(el => visible(el) && !el.disabled && el.tagName !== 'SELECT');
  const seenEls = new Set();
  const controls = [];
  for (const el of rawInputs) { seenEls.add(el); controls.push({ el, isCustom: false }); }
  for (const el of customTriggers) {
    if (seenEls.has(el)) continue;
    const inner = el.querySelector('input:not([type=hidden])');
    if (inner && seenEls.has(inner)) { const it = controls.find(c => c.el === inner); if (it) it.isCustom = true; continue; }
    seenEls.add(el);
    controls.push({ el, isCustom: true });
  }

  for (const { el, isCustom } of controls) {
    const id = el.getAttribute('data-shortlist-field') || '';
    if (selectedSet && (!id || !selectedSet.has(id))) continue;

    const type = (el.type || (el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : 'text')).toLowerCase();
    if (type === 'password') {
      if (opts.password && (!el.value || overwrite)) {
        setVal(el, opts.password);
        showBadge(el, 'ok');
        passwordFilled++;
        results.push({ id, key: 'password', label: niceLabel(el) || 'Password', controlType: 'password', status: 'filled' });
        await sleep(45);
      }
      continue;
    }
    if (['submit', 'button', 'checkbox', 'radio', 'file', 'image', 'reset'].includes(type)) continue;
    const controlType = isCustom || el.getAttribute('role') === 'combobox' || el.getAttribute('aria-haspopup') === 'listbox'
      ? 'combobox'
      : el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : 'text';
    if (el.readOnly && controlType !== 'combobox') continue;

    if (!overwrite) {
      if (controlType === 'select' && !selectIsEmpty(el)) continue;
      if (controlType !== 'select' && controlType !== 'combobox' && el.value && String(el.value).trim()) continue;
    }

    const label = labelOf(el);
    let key = null;
    if (type === 'email') key = 'email';
    else if (type === 'tel') key = 'phone';
    else for (const [k, re] of RULES) if (re.test(label)) { key = k; break; }
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (!key && ac) key = { 'given-name': 'first', 'family-name': 'last', 'additional-name': 'middle', nickname: 'preferred', name: 'full', email: 'email', username: 'email', tel: 'phone', 'address-level2': 'city', 'country-name': 'country', url: 'website', 'organization-title': 'title', organization: 'company' }[ac] || null;
    const fieldLabel = sigLabel(niceLabel(el), key);
    const lrn = learnedFor(fieldLabel);
    if (lrn?.skip) continue; // the user cleared this field last time
    let val = lrn?.v ? lrn.v : key ? formatValForLabel(key, values[key], label) : '';
    if (lrn?.v) key = 'learned';
    if ((!key || !val) && !OWN_NAME_KEYS.includes(key) && id && opts.customAnswers && opts.customAnswers[id]) {
      key = 'screening';
      val = String(opts.customAnswers[id]);
    }
    if (!key || !val) {
      // Left empty: if the user types an answer here, remember it for next time.
      if (controlType !== 'combobox' && (controlType === 'select' ? selectIsEmpty(el) : !String(el.value || '').trim())) watchEdits(el, key || '', '', controlType, fieldLabel);
      continue;
    }
    val = fitValue(el, val, controlType);
    if (!val) continue;

    if (controlType === 'select') {
      let best = null, bestScore = 0;
      for (const o of [...el.options]) {
        const sc = scoreOption(o.text, o.value, val, key);
        if (sc > bestScore) { bestScore = sc; best = o; }
      }
      if (!best || bestScore < 65) {
        showBadge(el, 'warn');
        results.push({ id, key, label: niceLabel(el), controlType: 'select', status: 'review', value: val });
        continue;
      }
      best.selected = true;
      setVal(el, best.value);
      filled++;
      showBadge(el, 'ok');
      watchEdits(el, key, best.text.trim(), 'select', fieldLabel);
      results.push({ id, key, label: niceLabel(el), controlType: 'select', status: 'filled', value: best.text.trim() });
    } else if (controlType === 'combobox') {
      const ok = await fillCustomDropdown(el, val, key);
      if (ok) {
        filled++;
        showBadge(el, 'ok');
        results.push({ id, key, label: niceLabel(el), controlType: 'combobox', status: 'filled', value: val });
      } else {
        showBadge(el, 'warn');
        results.push({ id, key, label: niceLabel(el), controlType: 'combobox', status: 'review', value: val });
      }
    } else {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      setVal(el, val);
      filled++;
      showBadge(el, 'ok');
      watchEdits(el, key, String(el.value || '').trim(), controlType, fieldLabel);
      results.push({ id, key, label: niceLabel(el), controlType, status: 'filled', value: val });
    }
    await sleep(45);
  }

  // Files: resume -> resume/CV upload, photo -> photo/headshot upload. Never mix them up.
  const PHOTO_RE = /photo|picture|headshot|avatar|profile (image|pic)|passport size/i;
  const attach = (target, f) => {
    const [meta, b64] = f.dataURL.split(',');
    const bin = atob(b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const fileObj = new File([u8], f.name || 'file', { type: meta.match(/data:([^;]+)/)?.[1] || 'application/octet-stream' });
    const dt = new DataTransfer(); dt.items.add(fileObj); target.files = dt.files;
    target.dispatchEvent(new Event('input', { bubbles: true })); target.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const fileInputs = queryAll('input[type="file"]').filter(i => (!i.files?.length || overwrite));
  const COVER_FILE_RE = /cover[\s_-]*letter|letter of (interest|motivation|application)|motivation letter/i;
  const isPhoto = i => PHOTO_RE.test(labelOf(i)) || (/^image\//.test(i.accept || '') && !/pdf|doc/.test(i.accept || ''));
  const isCover = i => COVER_FILE_RE.test(labelOf(i)) || i.getAttribute('data-shortlist-cover') === 'file';
  if (file && file.dataURL) {
    const docs = fileInputs.filter(i => !isPhoto(i) && !isCover(i) && (!selectedSet || selectedSet.has(i.getAttribute('data-shortlist-field') || '')));
    const target = docs.find(i => /resume|cv|curriculum/i.test(labelOf(i))) || (docs.length === 1 ? docs[0] : null);
    if (target) {
      try {
        attach(target, file);
        attached++;
        showBadge(target, 'ok');
        results.push({ id: target.getAttribute('data-shortlist-field') || '', key: 'resume', label: 'Resume / CV', controlType: 'file', status: 'filled', value: file.name });
      } catch {}
    }
  }
  if (opts.photo && opts.photo.dataURL) {
    const target = fileInputs.find(i => isPhoto(i) && (!i.files?.length || overwrite) && (!selectedSet || selectedSet.has(i.getAttribute('data-shortlist-field') || '')));
    if (target) {
      try {
        attach(target, opts.photo);
        photoAttached++;
        showBadge(target, 'ok');
        results.push({ id: target.getAttribute('data-shortlist-field') || '', key: 'photo', label: 'Profile photo', controlType: 'file', status: 'filled', value: opts.photo.name });
      } catch {}
    }
  }
  // Terms / privacy / consent checkboxes are the user's to tick: highlight them and report the count.
  // Only an explicit opts.agreeTerms === true (never a default) ticks them.
  const termsEls = queryAll('input[type=checkbox]').filter(el => !el.checked && visible(el) && /agree|consent|terms|privacy|i have read|acknowledge/i.test((el.closest('label, div, li')?.innerText || '') + (el.getAttribute('aria-label') || '')));
  let termsTicked = 0;
  for (const el of termsEls) {
    const id = el.getAttribute('data-shortlist-field') || '';
    if (opts.agreeTerms === true && (!selectedSet || !id || selectedSet.has(id))) {
      clickMouse(el);
      if (!el.checked) { el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); }
      showBadge(el.closest('label, div') || el, 'ok');
      filled++; termsTicked++;
      results.push({ id, key: 'terms', label: niceLabel(el) || 'Agree to Privacy / Terms', controlType: 'checkbox', status: 'filled', value: 'Checked' });
    } else {
      showBadge(el.closest('label, div') || el, 'warn');
    }
  }
  return { filled, attached, photoAttached, fields: results, passwordFilled, terms: Math.max(0, termsEls.length - termsTicked), termsTicked, host: location.hostname };
}

/**
 * Fill a detected cover letter textarea and/or attach a generated cover letter DOCX file on the page.
 * Self-contained for chrome.scripting.executeScript.
 */
export function fillCoverLetter(body, fileObj) {
  const queryAll = (sel, root = document, out = []) => {
    try { out.push(...root.querySelectorAll(sel)); } catch {}
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) queryAll(sel, el.shadowRoot, out);
    }
    return out;
  };
  let textFilled = 0, fileAttached = 0;
  if (body) {
    const tas = queryAll('textarea[data-shortlist-cover="text"]');
    for (const el of tas) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      el.focus();
      try { if (el._valueTracker) el._valueTracker.setValue(''); } catch {}
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(el, body); else el.value = body;
      try { el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: body })); }
      catch { el.dispatchEvent(new Event('input', { bubbles: true })); }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('blur', { bubbles: true }));
      el.style.transition = 'box-shadow .25s ease';
      el.style.boxShadow = '0 0 0 2px rgba(18,128,74,.45)';
      textFilled++;
    }
  }
  if (fileObj && fileObj.dataURL) {
    const inputs = queryAll('input[type="file"][data-shortlist-cover="file"]');
    for (const target of inputs) {
      try {
        const [meta, b64] = fileObj.dataURL.split(',');
        const bin = atob(b64); const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        const f = new File([u8], fileObj.name || 'Cover_Letter.docx', { type: meta.match(/data:([^;]+)/)?.[1] || 'application/octet-stream' });
        const dt = new DataTransfer(); dt.items.add(f); target.files = dt.files;
        target.dispatchEvent(new Event('input', { bubbles: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
        const box = target.closest('[class*="upload"], [class*="drop"], label') || target.parentElement || target;
        box.style.transition = 'box-shadow .25s ease';
        box.style.boxShadow = '0 0 0 2px rgba(18,128,74,.45)';
        fileAttached++;
      } catch {}
    }
  }
  return { textFilled, fileAttached };
}

/** Strong password that satisfies common ATS rules (upper, lower, digit, symbol, 16 chars). */
export function generatePassword(len = 16) {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%^&*-_=+?'];
  const pick = s => s[crypto.getRandomValues(new Uint32Array(1))[0] % s.length];
  const chars = sets.map(pick);
  const all = sets.join('');
  while (chars.length < len) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

/**
 * Self-contained page executor for Visual Computer-Use actions (Fara1.5-9B / Vision VLMs).
 * Never auto-clicks final Submit buttons; draws a brief emerald ripple where it clicks.
 */
export function executeVisualAction(act) {
  const SUBMIT_RE = /^(submit|submit\s+application|send\s+application|confirm\s+and\s+submit|complete\s+application|apply\s+now)$/i;
  const ripple = (x, y) => {
    try {
      const dot = document.createElement('div');
      dot.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;border:2.5px solid #10b981;background:rgba(16,185,129,.22);z-index:2147483647;pointer-events:none;transition:transform .45s ease,opacity .45s ease;transform:scale(.6);opacity:1`;
      document.documentElement.appendChild(dot);
      requestAnimationFrame(() => { dot.style.transform = 'scale(1.9)'; dot.style.opacity = '0'; });
      setTimeout(() => dot.remove(), 500);
    } catch {}
  };
  const labelOf = el => {
    if (!el) return '';
    return String(el.innerText || el.value || el.getAttribute?.('aria-label') || el.getAttribute?.('placeholder') || el.tagName || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  };
  const setInputVal = (el, text) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    try { if (el._valueTracker) el._valueTracker.setValue(''); } catch {}
    if (setter) setter.call(el, text); else el.value = text;
    try { el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text })); }
    catch { el.dispatchEvent(new Event('input', { bubbles: true })); }
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const deepElementAt = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  };
  const vp = { w: window.innerWidth, h: window.innerHeight };
  if (!act || !act.action) return { ok: false, error: 'Missing action', viewport: vp };

  if (act.action === 'scroll') {
    const dy = (act.direction === 'up' ? -1 : 1) * (Number(act.amount) || 420);
    const modal = document.querySelector('[role="dialog"], .artdeco-modal__content, .jobs-easy-apply-modal__content');
    if (modal && modal.scrollHeight > modal.clientHeight + 20) modal.scrollBy({ top: dy, behavior: 'smooth' });
    else window.scrollBy({ top: dy, behavior: 'smooth' });
    return { ok: true, action: 'scroll', label: `Scrolled ${act.direction === 'up' ? 'up' : 'down'}`, viewport: vp };
  }

  const hasCoord = Array.isArray(act.coordinate) && act.coordinate.length >= 2;
  const x = hasCoord ? Math.max(2, Math.min(vp.w - 2, Math.round(act.coordinate[0]))) : null;
  const y = hasCoord ? Math.max(2, Math.min(vp.h - 2, Math.round(act.coordinate[1]))) : null;

  if (act.action === 'click' && x != null && y != null) {
    const raw = deepElementAt(x, y);
    const target = raw?.closest?.('button, a, input, select, textarea, label, [role="button"], [role="option"], [role="radio"], [role="checkbox"], [role="combobox"], [tabindex]') || raw;
    if (!target) return { ok: false, error: `No element at (${x}, ${y})`, viewport: vp };
    const lbl = labelOf(target);
    if (SUBMIT_RE.test(lbl)) {
      return { ok: true, action: 'click', pausedForSubmit: true, label: lbl, viewport: vp };
    }
    // Agreeing to terms or consent is the user's step: never click those boxes or their labels.
    const box = target.matches?.('input[type="checkbox"], [role="checkbox"]') ? target : target.querySelector?.('input[type="checkbox"], [role="checkbox"]') || (target.tagName === 'LABEL' && target.control) || null;
    const boxText = box ? `${lbl} ${(box.closest?.('label, div, li')?.innerText || '')} ${box.getAttribute?.('aria-label') || ''}` : '';
    if (box && /agree|consent|terms|privacy|i have read|acknowledge|certify|declare/i.test(boxText)) {
      return { ok: true, action: 'click', pausedForConsent: true, label: lbl || 'Consent checkbox', viewport: vp };
    }
    ripple(x, y);
    try { target.focus?.(); } catch {}
    const evOpts = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 };
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      try { target.dispatchEvent(new MouseEvent(type, evOpts)); } catch {}
    }
    return { ok: true, action: 'click', label: lbl || `(${x}, ${y})`, viewport: vp };
  }

  if (act.action === 'type') {
    let target = null;
    if (x != null && y != null) {
      const raw = deepElementAt(x, y);
      target = raw?.closest?.('input, textarea, [contenteditable="true"], [role="textbox"], [role="combobox"]') || raw;
      ripple(x, y);
      try { target?.focus?.(); target?.click?.(); } catch {}
    } else {
      target = document.activeElement;
    }
    if (!target) return { ok: false, error: 'No input element to type into', viewport: vp };
    const txt = String(act.text ?? '');
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
      setInputVal(target, txt);
    } else if (target.isContentEditable) {
      target.textContent = txt;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (act.pressEnter) {
      for (const t of ['keydown', 'keypress', 'keyup']) {
        target.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
      }
    }
    return { ok: true, action: 'type', label: labelOf(target) || txt.slice(0, 30), viewport: vp };
  }

  if (act.action === 'press_key' && act.key) {
    const target = document.activeElement || document.body;
    const key = String(act.key);
    for (const t of ['keydown', 'keypress', 'keyup']) {
      try { target.dispatchEvent(new KeyboardEvent(t, { key, bubbles: true, cancelable: true })); } catch {}
    }
    return { ok: true, action: 'press_key', label: `Key ${key}`, viewport: vp };
  }

  return { ok: false, error: `Unsupported action: ${act.action}`, viewport: vp };
}
