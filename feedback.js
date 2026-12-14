// The tutor and browser share the bounds and format of marks on a letter page.
import { PW, PH } from './ink.js';

const statuses = ['correct', 'revise', 'empty', 'unclear', 'note'];
const inBounds = (value, max) => Number.isFinite(value) && value >= 0 && value <= max;
const point = (x, y) => inBounds(x, PW) && inBounds(y, PH);

export function validateFeedback(value, allowedParts) {
  const status = statuses.includes(value?.status) ? value.status : 'note';
  const marks = Array.isArray(value?.marks) ? value.marks.slice(0, 6).filter(mark => {
    if (!Array.isArray(mark)) return false;
    const [shape, x, y, a, b] = mark;
    if (!point(x, y)) return false;
    if (shape === 'ellipse') return mark.length === 5 && a > 0 && b > 0 &&
      inBounds(a, 180) && inBounds(b, 140) && point(x - a, y - b) && point(x + a, y + b);
    if (shape === 'line' || shape === 'arrow') return mark.length === 5 && point(a, b);
    return shape === 'text' && mark.length === 4 && typeof a === 'string' &&
      a.length <= 42 && a.trim() && !/[\r\n\u0000-\u001f]/.test(a);
  }) : [];
  const feedback = { status, marks };
  if (value?.parts && typeof value.parts === 'object' && !Array.isArray(value.parts)) {
    feedback.parts = {};
    for (const [part, result] of Object.entries(value.parts)) {
      if (/^[a-z]$/.test(part) && (!allowedParts || allowedParts.includes(part)) &&
          ['correct', 'revise', 'unclear'].includes(result)) feedback.parts[part] = result;
    }
  }
  return feedback;
}

export function parseTutorReply(reply, allowedParts) {
  const lines = reply.trim().split(/\r?\n/);
  const marker = lines.findIndex(line => line.trimStart().startsWith('@worksheet '));
  let feedback;
  if (marker !== -1) {
    try { feedback = JSON.parse(lines[marker].trim().slice(11)); } catch {}
  }
  const visible = (marker === -1 ? lines : lines.slice(0, marker))
    .map(line => line.trim()).filter(line => line && !line.startsWith('```')).join(' ');
  return { answer: visible || 'See the marks.', ...validateFeedback(feedback, allowedParts) };
}
