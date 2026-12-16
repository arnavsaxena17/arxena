import {
  ARXENA_GABARITO_WOFF2_DATA_URI,
  ARXENA_INTER_WOFF2_DATA_URI,
} from 'src/engine/core-modules/credential-vault/constants/arxena-brand-fonts.const';
import { ARXENA_ICON_DATA_URI } from 'src/engine/core-modules/credential-vault/constants/arxena-brand-icon.const';
import { escapeHtml } from 'src/engine/core-modules/emailing-domain/utils/escape-html.util';
import {
  CREDENTIAL_VAULT_FIELD_LABELS,
  CREDENTIAL_VAULT_SECRET_FIELDS,
  type CredentialVaultFieldName,
} from 'src/engine/core-modules/credential-vault/types/credential-vault.types';

const PAGE_STYLE = `@font-face{font-family:'Arxena Gabarito';font-style:normal;font-weight:400 700;font-display:swap;src:url(${ARXENA_GABARITO_WOFF2_DATA_URI}) format('woff2')}@font-face{font-family:'Arxena Inter';font-style:normal;font-weight:400 700;font-display:swap;src:url(${ARXENA_INTER_WOFF2_DATA_URI}) format('woff2')}*{box-sizing:border-box}body{font-family:'Arxena Gabarito',system-ui,sans-serif;background:#fafafa;margin:0;padding:32px 16px;color:#141414;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}.card{max-width:460px;margin:0 auto;background:#fff;border:1px solid rgba(20,20,20,0.08);border-radius:12px;padding:32px}.brand{display:flex;align-items:center;gap:10px;margin-bottom:24px}.brand img{width:36px;height:36px;border-radius:9px;display:block}.brand span{font-size:16px;font-weight:600;letter-spacing:-0.01em;color:#141414}h1{font-size:24px;font-weight:600;line-height:1.2;margin:0 0 8px;color:#141414}p{font-family:'Arxena Inter',system-ui,sans-serif;font-size:14px;color:#474747;line-height:1.6;margin:0 0 12px}label{display:block;font-family:'Arxena Inter',system-ui,sans-serif;font-size:13px;font-weight:500;color:#141414;margin:16px 0 6px}input{width:100%;padding:10px 12px;border:1px solid rgba(20,20,20,0.16);border-radius:8px;font-family:'Arxena Inter',system-ui,sans-serif;font-size:15px;color:#141414;background:#fff}input:focus{outline:2px solid #141414;outline-offset:1px;border-color:#141414}button{margin-top:24px;width:100%;padding:12px;border:0;border-radius:8px;background:#000;color:#fff;font-family:'Arxena Gabarito',system-ui,sans-serif;font-size:15px;font-weight:600;cursor:pointer;transition:background 0.15s ease}button:hover{background:#141414}button:disabled{background:#b3b3b3;cursor:not-allowed}.hint{font-family:'Arxena Inter',system-ui,sans-serif;font-size:12px;color:#818181;margin-top:8px}.error{background:#fdecec;border:1px solid #f5c2c2;color:#8a1f1f;padding:10px 12px;border-radius:8px;font-family:'Arxena Inter',system-ui,sans-serif;font-size:13px;margin-bottom:12px}.expiry{display:flex;align-items:center;justify-content:space-between;gap:12px;background:#fafafa;border:1px solid rgba(20,20,20,0.08);border-radius:8px;padding:10px 12px;font-family:'Arxena Inter',system-ui,sans-serif;font-size:13px;color:#474747;margin:16px 0 0}.expiry strong{font-variant-numeric:tabular-nums;font-weight:600;color:#141414}.expiry.expired{background:#fdecec;border-color:#f5c2c2;color:#8a1f1f}.expiry.expired strong{color:#8a1f1f}.meta{font-family:'Arxena Inter',system-ui,sans-serif;font-size:12px;font-weight:500;letter-spacing:0.04em;text-transform:uppercase;color:#818181;margin:0 0 16px}.steps{font-family:'Arxena Inter',system-ui,sans-serif;font-size:13px;color:#474747;line-height:1.6;margin:16px 0 0;padding-left:18px}.steps li{margin-bottom:4px}`;

const BRAND_HEADER = `<div class="brand"><img src="${ARXENA_ICON_DATA_URI}" alt="Arxena" width="36" height="36" /><span>Arxena</span></div>`;

const EXPIRY_SCRIPT = `<script>
(function () {
  var expiry = document.getElementById('expiry');
  var expiresAt = Number(document.body.getAttribute('data-expires-at'));
  var form = document.getElementById('vault-form');
  var submit = form ? form.querySelector('button[type="submit"]') : null;
  var localTime = document.getElementById('expires-local');
  if (localTime) {
    localTime.textContent = new Date(expiresAt).toLocaleString();
  }
  function tick() {
    var remaining = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
    if (remaining <= 0) {
      expiry.className = 'expiry expired';
      expiry.innerHTML = '<span>This link has expired. Ask AI for a new link.</span>';
      if (submit) { submit.disabled = true; }
      return;
    }
    var minutes = Math.floor(remaining / 60);
    var seconds = remaining % 60;
    expiry.innerHTML = '<span>Link expires in</span><strong>' + minutes + ':' + String(seconds).padStart(2, '0') + '</strong>';
    setTimeout(tick, 1000);
  }
  tick();
})();
</script>`;

const renderField = (field: CredentialVaultFieldName): string => {
  const label = escapeHtml(CREDENTIAL_VAULT_FIELD_LABELS[field] ?? field);
  const isSecret = CREDENTIAL_VAULT_SECRET_FIELDS.has(field);
  const inputType = isSecret ? 'password' : 'text';
  const autocomplete = isSecret ? 'new-password' : 'off';
  const hint =
    field === 'cookie'
      ? '<div class="hint">Paste the full cookie header value. It is encrypted before storage.</div>'
      : '';

  return `<label for="field-${escapeHtml(field)}">${label}</label><input id="field-${escapeHtml(field)}" name="${escapeHtml(field)}" type="${inputType}" autocomplete="${autocomplete}" autocapitalize="off" spellcheck="false" required />${hint}`;
};

export const buildCredentialVaultFormPage = ({
  token,
  service,
  label,
  fields,
  reason,
  expiresAt,
  errorMessage,
}: {
  token: string;
  service: string;
  label: string;
  fields: CredentialVaultFieldName[];
  reason: string | null;
  expiresAt: Date;
  errorMessage?: string;
}): string => {
  const action = `/credential-vault/request/${encodeURIComponent(token)}`;
  const inputs = fields.map(renderField).join('');
  const errorBlock = errorMessage
    ? `<div class="error">${escapeHtml(errorMessage)}</div>`
    : '';
  const reasonBlock = reason
    ? `<p>${escapeHtml(reason)}</p>`
    : `<p>Ask AI needs this credential to act on your behalf for ${escapeHtml(service)}.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="referrer" content="no-referrer" />
<title>${escapeHtml(label)} · Arxena</title>
<style>${PAGE_STYLE}</style>
</head>
<body data-expires-at="${expiresAt.getTime()}">
<div class="card">
  ${BRAND_HEADER}
  <h1>${escapeHtml(label)}</h1>
  <p class="meta">${escapeHtml(service)}</p>
  ${reasonBlock}
  ${errorBlock}
  <form id="vault-form" method="POST" action="${escapeHtml(action)}" autocomplete="off">
    ${inputs}
    <button type="submit">Save securely</button>
  </form>
  <div class="expiry" id="expiry" aria-live="polite"><span>Link expires in</span><strong>--:--</strong></div>
  <p class="hint">Expires at <span id="expires-local">${escapeHtml(expiresAt.toISOString())}</span>. This link can be used once. The value is encrypted before it is stored and is never shown in chat.</p>
  <ol class="steps">
    <li>Enter the credential above and press Save securely.</li>
    <li>You can close this tab once you see the confirmation.</li>
    <li>Ask AI can then use it without ever seeing the value.</li>
  </ol>
</div>
${EXPIRY_SCRIPT}
</body>
</html>`;
};

export const buildCredentialVaultResultPage = ({
  title,
  message,
}: {
  title: string;
  message: string;
}): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="referrer" content="no-referrer" />
<title>${escapeHtml(title)} · Arxena</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<div class="card">
  ${BRAND_HEADER}
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(message)}</p>
</div>
</body>
</html>`;
