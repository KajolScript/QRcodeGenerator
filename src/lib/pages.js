// Server-rendered pages that visitors see. They work without JavaScript.
import { CONSENT_LABEL } from './privacy.js';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

const STYLE = `
*{box-sizing:border-box}
body{margin:0;padding:24px 16px;font-family:system-ui,sans-serif;background:#162447;color:#fff;line-height:1.5}
main{max-width:420px;margin:0 auto}
h1{color:#F9E795;font-size:22px;margin:0 0 8px}
label{display:block;margin:14px 0 4px;font-size:14px}
input[type=text],input[type=tel],input[type=email]{width:100%;padding:12px;border:1px solid #F9E795;border-radius:8px;font-size:16px;background:#fff;color:#111}
.consent{display:flex;gap:10px;align-items:flex-start;margin:18px 0}
.consent input{width:20px;height:20px;margin:2px 0 0;flex:none}
button{width:100%;padding:14px;border:0;border-radius:8px;background:#F96167;color:#fff;font-size:16px;font-weight:bold;cursor:pointer}
a{color:#F9E795}
.skip{text-align:center;margin:16px 0}
.error{background:#7a1f2b;border-radius:8px;padding:10px 12px}
.hint{font-size:13px;opacity:.85;margin:6px 0 0}
details{margin-top:20px;font-size:14px}
.trap{position:absolute;left:-9999px}`;

const page = (title, body) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title><style>${STYLE}</style></head>
<body><main>${body}</main></body></html>`;

export const messagePage = (title, text) => page(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p>`);

export const unavailablePage = messagePage('Link unavailable', 'This QR code is not active.');

const reportLink = (slug) =>
    `<p class="hint"><a href="/report.html#${escapeHtml(slug)}">Report this QR code</a></p>`;

export const warningPage = ({ slug, url }) => page('Check this link', `
<h1>Check this link before you continue</h1>
<p>This QR code was made by a new account. It leads to:</p>
<p><strong>${escapeHtml(new URL(url).host)}</strong></p>
<p style="overflow-wrap:anywhere;font-size:13px">${escapeHtml(url)}</p>
<p>Only continue if you know and trust this website. Do not enter passwords or payment details if unsure.</p>
<p class="skip"><a href="${escapeHtml(url)}" rel="noreferrer nofollow">Continue to this website</a></p>
${reportLink(slug)}`);

export function leadPage({ slug, token, privacy, skipUrl, host, values = {}, error }) {
    const field = (name, label, type, autocomplete, max, extra = '') => `
<label for="${name}">${label}</label>
<input type="${type}" id="${name}" name="${name}" autocomplete="${autocomplete}" maxlength="${max}" value="${escapeHtml(values[name])}" ${extra}>`;

    return page('Before you continue', `
<h1>Before you continue</h1>
<p>Share your details with the owner of this QR code.</p>
${host ? `<p class="hint">This code was made by a new account and leads to <strong>${escapeHtml(host)}</strong>.</p>` : ''}
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
<form method="post" action="/r/${escapeHtml(slug)}/lead">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<div class="trap" aria-hidden="true"><label>Leave this empty<input type="text" name="hp_check" tabindex="-1" autocomplete="off"></label></div>
${field('name', 'Name', 'text', 'name', 100, 'required')}
${field('phone', 'Phone', 'tel', 'tel', 20)}
${field('email', 'Email', 'email', 'email', 254)}
<p class="hint">Enter a phone number, an email address, or both.</p>
<label class="consent"><input type="checkbox" name="consent" value="yes" required><span>${escapeHtml(CONSENT_LABEL)}</span></label>
<button type="submit">Continue</button>
</form>
${skipUrl ? `<p class="skip"><a href="${escapeHtml(skipUrl)}" rel="noreferrer">Skip and continue</a></p>` : ''}
<details open><summary>Privacy notice</summary>${privacy.notice.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}</details>
${reportLink(slug)}`);
}
