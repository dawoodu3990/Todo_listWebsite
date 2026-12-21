import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { SMTP_URL, MAIL_FROM, DATA_DIR, isProd } from './config.js';

const transport = SMTP_URL ? nodemailer.createTransport(SMTP_URL) : null;
export const outbox = []; // last messages, used by the tests

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function sendMail({ to, subject, intro, rows = [], button }) {
  const plain = [intro, ...rows.map((r) => `- ${r.title}\n  ${r.detail}`), button && `${button.label}: ${button.url}`].filter(Boolean).join('\n\n');
  const html = `<div style="background:#000;padding:32px 16px;font-family:Helvetica,Arial,sans-serif;color:#f4f4f4">
<div style="max-width:520px;margin:0 auto">
<p style="font-size:20px;font-weight:700;margin:0 0 20px">Daydial</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 20px">${esc(intro)}</p>
${rows.map((r) => `<div style="border-left:4px solid ${r.color};padding:4px 0 4px 14px;margin:0 0 16px"><div style="font-size:16px;font-weight:700">${esc(r.title)}</div><div style="font-size:14px;color:#a6a6a6;margin-top:4px">${esc(r.detail)}</div></div>`).join('')}
${button ? `<p style="margin:28px 0 0"><a href="${esc(button.url)}" style="background:#fff;color:#000;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px;display:inline-block">${esc(button.label)}</a></p>` : ''}
</div></div>`;
  outbox.push({ to, subject, plain });
  if (outbox.length > 50) outbox.shift();
  if (transport) return transport.sendMail({ from: MAIL_FROM, to, subject, text: plain, html });
  if (isProd || process.env.NODE_ENV === 'test') return;
  // No mail service on a laptop: keep a copy on disk so links can still be opened.
  const dir = path.join(DATA_DIR, 'outbox');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${Date.now()}.txt`), `To: ${to}\nSubject: ${subject}\n\n${plain}\n`);
  console.log(`\n[email not sent, SMTP_URL is empty] To: ${to}\nSubject: ${subject}\n${plain}\n`);
}
