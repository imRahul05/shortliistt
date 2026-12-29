// Inline ✨ AI Answer Copilot for application form textareas.
// Classic IIFE content script (zero bundler). Runs only on ATS, job-board apply modals, career/apply URLs, and hiring forms.
(() => {
  if (window.__shortlistInlineAI) return;
  window.__shortlistInlineAI = true;

  const NON_JOB_HOST = /(^|\.)(chatgpt\.com|openai\.com|claude\.ai|gemini\.google\.com|perplexity\.ai|poe\.com|mail\.google\.com|docs\.google\.com|drive\.google\.com|sheets\.google\.com|calendar\.google\.com|meet\.google\.com|outlook\.|github\.com|gitlab\.com|stackoverflow\.com|slack\.com|discord\.com|notion\.so|figma\.com|linear\.app|youtube\.com|twitter\.com|x\.com|reddit\.com|instagram\.com|facebook\.com|whatsapp\.com|telegram\.org|amazon\.|flipkart\.|netflix\.com|spotify\.com|vercel\.com|netlify\.com)$/i;
  const ATS_HOST = /myworkdayjobs|workday|greenhouse|lever\.co|ashbyhq|ashby|icims|taleo|smartrecruiters|successfactors|jobvite|bamboohr|workable|recruitee|teamtailor|personio|jazzhr|applytojob|breezy|zohorecruit|rippling|pinpointhq|dover\.com/i;
  const JOB_BOARD = /(^|\.)(linkedin\.com|indeed\.|naukri\.com|glassdoor\.|foundit\.in|monster\.|dice\.com|wellfound\.com|angel\.co|instahyre\.com|hirist\.|iimjobs\.com|cutshort\.io|internshala\.com|shine\.com|apna\.co)/i;
  const FORM_PLATFORM_HOST = /(^|\.)(forms\.gle|typeform\.com|tally\.so|airtable\.com|notion\.site|forms\.office\.com|jotform\.com)$/i;
  const APPLY_URL_RE = /apply|application|career|jobs?|candidate|recruit/i;
  const QUESTION_RE = /\b(why|tell us|describe|experience|project|cover letter|interest|additional|motivation|challenge|proud|summary|about yourself|background|achieve|accomplish|fit|passion|goal|contribute|strength|weakness|example|share|explain|anything else|note to|message to|hiring manager|relevant|tech stack|skills)\b/i;

  const isMultiPurposeForm = () =>
    (location.hostname === 'docs.google.com' && /^\/forms\//.test(location.pathname))
    || FORM_PLATFORM_HOST.test(location.hostname);

  // Bail out immediately on non-job hosts (except Google Forms).
  if (NON_JOB_HOST.test(location.hostname) && !isMultiPurposeForm()) return;

  let alive = true;
  let enabled = true;
  let themePref = '';

  const send = msg => new Promise(res => {
    try {
      chrome.runtime.sendMessage(msg, r => {
        if (chrome.runtime.lastError) res(null);
        else res(r);
      });
    } catch {
      alive = false;
      res(null);
    }
  });

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- Host & hiring-form gating ---------- */
  function hasHiringFormSignals() {
    const headingText = [
      document.title,
      ...[...document.querySelectorAll('h1, h2, [role="heading"], .freebirdFormviewerViewHeaderTitle, .F9yp7e')].slice(0, 8).map(el => el.innerText || el.textContent || ''),
    ].join(' ').slice(0, 1200);
    const labelText = [
      ...[...document.querySelectorAll('label, legend, [role="listitem"] [role="heading"], .Qr7Oae, .freebirdFormviewerComponentsQuestionBaseTitle')].slice(0, 45).map(el => el.innerText || el.textContent || ''),
      ...[...document.querySelectorAll('input, textarea, select')].slice(0, 35).map(el => [el.name, el.placeholder, el.getAttribute('aria-label')].filter(Boolean).join(' ')),
    ].join(' ').slice(0, 4000);
    let signals = 0;
    if (/\b(job application|apply for|hiring|careers?|internship|open (role|position)|software engineer|developer|product manager|designer|analyst|candidate application|join our team)\b/i.test(headingText)) signals++;
    if (/\b(resume|cv|curriculum vitae|upload.*cv|attach.*resume|resume link)\b/i.test(labelText)) signals++;
    if (/\b(linkedin|github|portfolio|behance|dribbble)\b/i.test(labelText)) signals++;
    if (/\b(ctc|salary|compensation|expected pay|stipend|notice period|years of experience|work experience|cover letter)\b/i.test(labelText)) signals++;
    return signals >= 2;
  }

  function isJobBoardModalOpen(ta) {
    if (/apply|application/i.test(location.pathname + location.search)) return true;
    const modal = ta.closest('[role="dialog"], .artdeco-modal, [class*="apply" i], [class*="application" i], [data-test-modal]');
    if (!modal) return false;
    const txt = (modal.textContent || '').slice(0, 1500);
    return /\b(apply|application|resume|cv|cover letter|submit application|next|review)\b/i.test(txt);
  }

  function isEligibleContext(ta) {
    const host = location.hostname;
    if (NON_JOB_HOST.test(host) && !isMultiPurposeForm()) return false;
    if (ATS_HOST.test(host)) return true;
    if (isMultiPurposeForm()) return hasHiringFormSignals();
    if (JOB_BOARD.test(host)) return isJobBoardModalOpen(ta);
    return APPLY_URL_RE.test(location.pathname + location.search);
  }

  /* ---------- Question extraction & textarea matching ---------- */
  function cleanLabel(s) {
    return String(s || '').replace(/\s+/g, ' ').replace(/\s*\*+\s*$/, '').trim().slice(0, 260);
  }

  function getQuestionText(ta) {
    // 1. Explicit <label for="id">
    if (ta.id) {
      try {
        const lbl = document.querySelector(`label[for="${CSS.escape(ta.id)}"]`);
        const t = cleanLabel(lbl?.innerText || lbl?.textContent);
        if (t.length >= 3) return t;
      } catch {}
    }
    // 2. aria-labelledby
    const labelledBy = ta.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts = labelledBy.split(/\s+/).map(id => document.getElementById(id)?.innerText || '').filter(Boolean);
      const t = cleanLabel(parts.join(' '));
      if (t.length >= 3) return t;
    }
    // 3. Wrapping <label>
    const wrapLabel = ta.closest('label');
    if (wrapLabel) {
      const clone = wrapLabel.cloneNode(true);
      clone.querySelectorAll('textarea, input, select, button').forEach(n => n.remove());
      const t = cleanLabel(clone.innerText || clone.textContent);
      if (t.length >= 3) return t;
    }
    // 4. aria-label
    const aria = cleanLabel(ta.getAttribute('aria-label'));
    if (aria.length >= 4) return aria;
    // 5. Question container heading/label/legend (Greenhouse, Lever, Workday, Ashby, Google Forms, Typeform)
    const box = ta.closest('[role="listitem"], fieldset, .field, .form-group, .application-question, [class*="question" i], [class*="field" i], [data-automation-id]');
    if (box) {
      const head = box.querySelector('label, legend, [role="heading"], .Qr7Oae, .freebirdFormviewerComponentsQuestionBaseTitle, h3, h4, p');
      if (head && !head.contains(ta)) {
        const t = cleanLabel(head.innerText || head.textContent);
        if (t.length >= 4) return t;
      }
    }
    // 6. Placeholder or name/id fallback
    const ph = cleanLabel(ta.placeholder);
    if (ph.length >= 4) return ph;
    const rawName = cleanLabel((ta.name || ta.id || '').replace(/[_\-\[\].]+/g, ' '));
    return rawName;
  }

  function isMatchingTextarea(ta) {
    if (!ta || ta.tagName !== 'TEXTAREA') return false;
    if (ta.disabled || ta.readOnly) return false;
    const r = ta.getBoundingClientRect();
    if (r.width < 120 || r.height < 40) return false;
    const cs = getComputedStyle(ta);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') return false;
    if (!isEligibleContext(ta)) return false;

    const q = getQuestionText(ta);
    const meta = [q, ta.placeholder, ta.getAttribute('aria-label'), ta.name].filter(Boolean).join(' ');
    if (QUESTION_RE.test(meta)) return true;
    const rows = Number(ta.getAttribute('rows') || ta.rows || 0);
    if (rows >= 2 || r.height >= 56) return true;
    return false;
  }

  /* ---------- Native value insertion (React / Angular / Workday compatible) ---------- */
  function setTextareaValue(ta, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) setter.call(ta, value);
    else ta.value = value;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /* ---------- Floating Shadow DOM Copilot UI ---------- */
  const host = document.createElement('shortlist-inline-ai');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483645;pointer-events:none;display:none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    :host{--bg:#fff;--fg:#0a0a0b;--mut:#6b6b74;--line:#e4e4e9;--soft:#f4f4f6;--accent:#2563eb;--accent-h:#1d4ed8;--good:#12804a;--goodbg:#e9f7ef;--warn:#b25e09;--shadow:0 2px 6px rgba(0,0,0,.08),0 8px 22px rgba(0,0,0,.14)}
    @media (prefers-color-scheme:dark){:host(:not([data-theme=light])){--bg:#18181d;--fg:#f2f2f5;--mut:#9b9ba6;--line:#2d2d36;--soft:#23232b;--accent:#3b82f6;--accent-h:#2563eb;--good:#3ccf86;--goodbg:#12301f;--warn:#f0a542;--shadow:0 2px 8px rgba(0,0,0,.45),0 10px 26px rgba(0,0,0,.55)}}
    :host([data-theme=dark]){--bg:#18181d;--fg:#f2f2f5;--mut:#9b9ba6;--line:#2d2d36;--soft:#23232b;--accent:#3b82f6;--accent-h:#2563eb;--good:#3ccf86;--goodbg:#12301f;--warn:#f0a542;--shadow:0 2px 8px rgba(0,0,0,.45),0 10px 26px rgba(0,0,0,.55)}
    *{box-sizing:border-box;margin:0}
    .bar{pointer-events:auto;display:inline-flex;align-items:center;gap:4px;padding:3px;border-radius:99px;background:var(--bg);border:1px solid var(--line);box-shadow:var(--shadow);font:500 11.5px/1 "Shortlist Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg);-webkit-font-smoothing:antialiased;animation:pop .16s cubic-bezier(.22,1,.36,1)}
    @keyframes pop{from{opacity:0;transform:translateY(3px) scale(.96)}to{opacity:1;transform:none}}
    .btn{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 9px;border-radius:99px;font-weight:600;font-size:11.5px;white-space:nowrap;transition:background .14s,color .14s,opacity .14s,transform .1s}
    .btn:active{transform:scale(.97)}
    .btn.primary{background:var(--accent);color:#fff}
    .btn.primary:hover{background:var(--accent-h)}
    .btn.ghost{color:var(--fg);background:transparent}
    .btn.ghost:hover{background:var(--soft)}
    .btn.ok{color:var(--good);background:var(--goodbg);padding:0 8px}
    .btn.ok:hover{opacity:.85}
    .sep{width:1px;height:12px;background:var(--line)}
    .msg{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;font-size:11.5px;color:var(--mut);white-space:nowrap}
    .msg.err{color:var(--warn)}
    .spin{width:11px;height:11px;border:1.6px solid currentColor;border-right-color:transparent;border-radius:50%;display:inline-block;animation:sp .65s linear infinite}
    @keyframes sp{to{transform:rotate(360deg)}}
    @media (prefers-reduced-motion:reduce){.bar{animation:none!important}}
  </style><div id="slot"></div>`;
  const slot = root.getElementById('slot');

  let activeTa = null;
  let uiMode = 'idle'; // 'idle' | 'loading' | 'done' | 'error'
  let errMsg = '';
  let hoveringBar = false;
  let hideTimer = null;

  function applyTheme() {
    if (themePref === 'light' || themePref === 'dark') host.dataset.theme = themePref;
    else delete host.dataset.theme;
  }

  function renderUI() {
    if (uiMode === 'loading') {
      slot.innerHTML = `<div class="bar"><span class="msg"><span class="spin"></span>Drafting…</span></div>`;
    } else if (uiMode === 'done') {
      slot.innerHTML = `<div class="bar">
        <button class="btn ghost" data-m="shorter" title="Make this answer shorter">Shorter</button>
        <span class="sep"></span>
        <button class="btn ghost" data-m="technical" title="Make this answer more technical">More technical</button>
        <span class="sep"></span>
        <button class="btn ok" data-m="dismiss" title="Done">✓</button>
      </div>`;
    } else if (uiMode === 'error') {
      slot.innerHTML = `<div class="bar"><span class="msg err">${esc(errMsg || 'Could not draft answer')}</span></div>`;
    } else {
      slot.innerHTML = `<div class="bar"><button class="btn primary" data-m="default" title="Draft answer with Shortlist AI">✨ Draft</button></div>`;
    }
    positionUI();
  }

  function positionUI() {
    if (!activeTa || !activeTa.isConnected || !host.isConnected) return;
    const r = activeTa.getBoundingClientRect();
    if (r.width < 60 || r.height < 30 || r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) {
      host.style.display = 'none';
      return;
    }
    host.style.display = 'block';
    const bar = slot.firstElementChild;
    const bw = bar ? bar.offsetWidth : 78;
    const bh = bar ? bar.offsetHeight : 32;
    let left = r.right - bw - 8;
    let top = r.bottom - bh - 8;
    // Clamp inside viewport so it never clips off-screen.
    left = Math.max(8, Math.min(window.innerWidth - bw - 8, left));
    top = Math.max(8, Math.min(window.innerHeight - bh - 8, top));
    host.style.left = `${Math.round(left)}px`;
    host.style.top = `${Math.round(top)}px`;
  }

  function showFor(ta) {
    if (!alive || !enabled) return;
    clearTimeout(hideTimer);
    if (activeTa !== ta) {
      activeTa = ta;
      uiMode = 'idle';
      errMsg = '';
    }
    if (!host.isConnected) document.documentElement.appendChild(host);
    applyTheme();
    renderUI();
    requestAnimationFrame(positionUI);
  }

  function hideUI(immediate = false) {
    clearTimeout(hideTimer);
    if (immediate) {
      activeTa = null;
      uiMode = 'idle';
      host.style.display = 'none';
      return;
    }
    hideTimer = setTimeout(() => {
      if (hoveringBar || uiMode === 'loading') return;
      if (activeTa && document.activeElement === activeTa) return;
      activeTa = null;
      uiMode = 'idle';
      host.style.display = 'none';
    }, 180);
  }

  async function requestDraft(mode) {
    if (!activeTa || !alive || uiMode === 'loading') return;
    const ta = activeTa;
    const question = getQuestionText(ta) || 'Why are you a great fit for this role?';
    const currentText = (ta.value || '').trim();
    const maxLength = ta.maxLength > 0 && ta.maxLength < 10000 ? ta.maxLength : 0;
    uiMode = 'loading';
    renderUI();
    const res = await send({ type: 'inline-draft-answer', question, currentText, mode, maxLength });
    if (activeTa !== ta) return;
    if (res?.ok && res.answer) {
      setTextareaValue(ta, res.answer);
      try { ta.focus(); } catch {}
      uiMode = 'done';
      renderUI();
    } else {
      errMsg = res?.error || 'Could not draft answer';
      uiMode = 'error';
      renderUI();
      setTimeout(() => {
        if (activeTa === ta && uiMode === 'error') {
          uiMode = 'idle';
          renderUI();
        }
      }, 2600);
    }
  }

  // Prevent textarea blur when clicking inside the floating bar.
  root.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) e.preventDefault();
  });
  root.addEventListener('pointerenter', () => { hoveringBar = true; clearTimeout(hideTimer); });
  root.addEventListener('pointerleave', () => { hoveringBar = false; hideUI(false); });
  root.addEventListener('click', e => {
    const btn = e.target.closest('[data-m]');
    if (!btn) return;
    const m = btn.dataset.m;
    if (m === 'dismiss') { hideUI(true); return; }
    requestDraft(m);
  });

  /* ---------- Page event listeners ---------- */
  document.addEventListener('focusin', e => {
    if (!alive || !enabled) return;
    const ta = e.target;
    if (ta?.tagName === 'TEXTAREA' && isMatchingTextarea(ta)) showFor(ta);
  }, true);

  document.addEventListener('focusout', e => {
    if (!alive) return;
    if (e.target === activeTa) hideUI(false);
  }, true);

  document.addEventListener('pointerover', e => {
    if (!alive || !enabled || uiMode === 'loading') return;
    const ta = e.target;
    if (ta?.tagName === 'TEXTAREA' && isMatchingTextarea(ta)) {
      if (activeTa !== ta || host.style.display === 'none') showFor(ta);
    }
  }, true);

  document.addEventListener('pointerout', e => {
    if (!alive) return;
    if (e.target === activeTa && document.activeElement !== activeTa) hideUI(false);
  }, true);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && activeTa && host.style.display !== 'none') hideUI(true);
  }, true);

  const onViewportChange = () => { if (activeTa && host.style.display !== 'none') positionUI(); };
  window.addEventListener('scroll', onViewportChange, true);
  window.addEventListener('resize', onViewportChange);

  /* ---------- Settings sync ---------- */
  try {
    chrome.storage.local.get('settings', ({ settings: s }) => {
      enabled = s?.inlineDraft !== false;
      themePref = s?.theme || '';
      applyTheme();
      if (!enabled) hideUI(true);
    });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local' || !alive || !ch.settings) return;
      const s = ch.settings.newValue || {};
      enabled = s.inlineDraft !== false;
      themePref = s.theme || '';
      applyTheme();
      if (!enabled) hideUI(true);
    });
  } catch {}
})();
