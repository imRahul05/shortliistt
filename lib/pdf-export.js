// Zero-dependency ATS-parseable PDF 1.4 writer: builds a clean multi-page PDF from a ResumeModel.
import { splitEntry, SKILL_LINE } from './resume-model.js';
import { stripRich } from './resume-parser.js';

const ascii = s => String(s || '')
  .replace(/[\u2018\u2019]/g, "'")
  .replace(/[\u201C\u201D]/g, '"')
  .replace(/[\u2013\u2014]/g, '-')
  .replace(/\u2022/g, '-')
  .replace(/\u00A0/g, ' ')
  .replace(/[^\x20-\x7E]/g, ' ');

const pdfEsc = s => ascii(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

function wrapText(text, maxChars) {
  const words = ascii(text).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) { cur = w; continue; }
    if (cur.length + 1 + w.length <= maxChars) cur += ' ' + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * Render a ResumeModel into an ATS-parseable PDF Blob (application/pdf).
 * Uses built-in Type1 Helvetica (F1) and Helvetica-Bold (F2) with valid xref table.
 */
export function modelToPdf(m) {
  const isA4 = m?.pageSize === 'A4';
  const pageW = isA4 ? 595 : 612;
  const pageH = isA4 ? 842 : 792;
  const marginX = 46;
  const marginTop = 48;
  const marginBottom = 46;
  const usableW = pageW - marginX * 2;

  const pages = [[]];
  let y = pageH - marginTop;

  const curPage = () => pages[pages.length - 1];
  const ensureSpace = need => {
    if (y - need < marginBottom) {
      pages.push([]);
      y = pageH - marginTop;
    }
  };
  const drawText = (text, { x = marginX, size = 10, bold = false } = {}) => {
    const clean = pdfEsc(text);
    if (!clean) return;
    curPage().push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)} Tm (${clean}) Tj ET`);
  };
  const drawRule = () => {
    curPage().push(`0.6 w ${marginX} ${(y - 3).toFixed(1)} m ${(pageW - marginX).toFixed(1)} ${(y - 3).toFixed(1)} l S`);
  };
  const charsPerLine = size => Math.max(40, Math.floor(usableW / (size * 0.52)));

  // Header
  if (m?.name) {
    ensureSpace(22);
    drawText(stripRich(m.name), { size: 17, bold: true });
    y -= 20;
  }
  if (m?.headline) {
    for (const line of wrapText(stripRich(m.headline), charsPerLine(10.5))) {
      ensureSpace(14);
      drawText(line, { size: 10.5 });
      y -= 13.5;
    }
  }
  if (m?.contact) {
    const contactStr = m.contact.split(/\s*\|\s*/).map(c => stripRich(c)).filter(Boolean).join('  |  ');
    for (const line of wrapText(contactStr, charsPerLine(9.5))) {
      ensureSpace(13);
      drawText(line, { size: 9.5 });
      y -= 13;
    }
  }
  y -= 6;

  // Sections
  for (const s of (m?.sections || [])) {
    if (!s?.body?.trim()) continue;
    ensureSpace(26);
    y -= 6;
    drawText(String(s.title || '').toUpperCase(), { size: 11, bold: true });
    drawRule();
    y -= 14;

    let afterBreak = true;
    for (const raw of s.body.split('\n')) {
      const line = raw.trim();
      if (!line) { afterBreak = true; y -= 4; continue; }

      if (/^[-•*]\s+/.test(line)) {
        const body = stripRich(line.replace(/^[-•*]\s+/, ''));
        const wrapped = wrapText(body, charsPerLine(9.8) - 3);
        wrapped.forEach((wl, idx) => {
          ensureSpace(13);
          drawText(idx === 0 ? `- ${wl}` : `  ${wl}`, { x: marginX + 10, size: 9.8 });
          y -= 12.8;
        });
        afterBreak = true;
        continue;
      }

      if (s.kind === 'skills') {
        const mm = line.match(SKILL_LINE);
        const flat = mm ? `${stripRich(mm[1]).trim().replace(/:$/, '')}: ${stripRich(mm[2])}` : stripRich(line);
        for (const wl of wrapText(flat, charsPerLine(9.8))) {
          ensureSpace(13);
          drawText(wl, { x: marginX + 6, size: 9.8 });
          y -= 12.8;
        }
        continue;
      }

      if (s.kind === 'summary') {
        for (const wl of wrapText(stripRich(line), charsPerLine(9.8))) {
          ensureSpace(13);
          drawText(wl, { size: 9.8 });
          y -= 12.8;
        }
        continue;
      }

      const [left, rt] = splitEntry(line);
      const combined = rt ? `${stripRich(left)}  |  ${stripRich(rt)}` : stripRich(left);
      for (const wl of wrapText(combined, charsPerLine(10))) {
        ensureSpace(14);
        drawText(wl, { x: marginX + 4, size: 10, bold: afterBreak });
        y -= 13.2;
      }
      afterBreak = false;
    }
  }

  // Assemble PDF 1.4 objects
  const enc = new TextEncoder();
  const objects = [];
  const addObj = body => { objects.push(body); return objects.length; };

  const catalogId = addObj(''); // 1
  const pagesId = addObj('');   // 2
  const font1Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const font2Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  const pageIds = [];
  for (const ops of pages) {
    const stream = ops.join('\n');
    const streamBytes = enc.encode(stream).length;
    const contentId = addObj(`<< /Length ${streamBytes} >>\nstream\n${stream}\nendstream`);
    const pid = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageW} ${pageH}] ` +
      `/Resources << /Font << /F1 ${font1Id} 0 R /F2 ${font2Id} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pid);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks = [];
  const pushStr = s => chunks.push(enc.encode(s));
  let offset = 0;
  const pushCounted = s => { const b = enc.encode(s); chunks.push(b); offset += b.length; };

  pushCounted('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(offset);
    pushCounted(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`);
  }
  const xrefPos = offset;
  pushCounted(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= objects.length; i++) {
    pushCounted(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  return new Blob(chunks, { type: 'application/pdf' });
}
