import { readFileSync } from 'node:fs';

import QRCode from 'qrcode';

import { escapeHtml } from 'src/engine/core-modules/emailing-domain/utils/escape-html.util';
import {
  NAUKRI_MFA_QR_EXPIRY_SECONDS,
  NAUKRI_MFA_QR_FRAME_DURATION_MS,
  NAUKRI_MFA_STATUS_POLL_INTERVAL_MS,
} from 'src/engine/core-modules/naukri-mfa/constants/naukri-mfa.constants';

const PAGE_STYLE = `*{box-sizing:border-box}body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#fafafa;margin:0;padding:24px 16px;color:#1a1a1a}.card{max-width:460px;margin:0 auto;background:#fff;border:1px solid #ededed;border-radius:16px;padding:24px}h1{font-size:20px;font-weight:700;margin:0 0 8px}p{color:#666;line-height:1.5;margin:0 0 12px}.qr{width:100%;max-width:400px;aspect-ratio:1/1;margin:16px auto;background:#fff;border:1px solid #ededed;border-radius:12px;padding:12px;display:flex;align-items:center;justify-content:center}.qr svg{width:100%;height:100%;display:block}.countdown{text-align:center;font-variant-numeric:tabular-nums;font-weight:600;color:#1a1a1a}.status{text-align:center;font-size:14px;color:#666;margin-top:8px}.status.success{color:#0a7a3d;font-weight:600}.status.error{color:#8a1f1f;font-weight:600}.steps{font-size:13px;color:#666;line-height:1.6;margin:0 0 8px;padding-left:18px}.hidden{display:none}`;

// The launcher re-encodes the QR on every rotation so the timestamp inside the
// code stays current; the phone app rejects a code whose timestamp is older
// than delayTimeoutSeconds. The page does the same, so it needs a QR encoder
// in the browser. uqr is small, dependency-free and already in the tree.
const loadQrEncoderSource = (): string => {
  const source = readFileSync(require.resolve('uqr'), 'utf8');

  return source
    .replace(/^'use strict';\n/, '')
    .replace(/^exports\.[\s\S]*$/m, '');
};

const CLIENT_SCRIPT = `
(function () {
  var frames = __FRAMES__;
  var countdown = document.getElementById('countdown');
  var status = document.getElementById('status');
  var qr = document.getElementById('qr');
  var expiresAt = Number(document.body.getAttribute('data-expires-at'));
  var frameDuration = Number(document.body.getAttribute('data-frame-duration'));
  var pollInterval = Number(document.body.getAttribute('data-poll-interval'));
  var statusUrl = document.body.getAttribute('data-status-url');
  var index = 0;
  var stopped = false;

  var renderSVG = (function () {
    __QR_ENCODER__
    return renderSVG;
  })();

  function showFrame(next) {
    if (frames.length === 0) return;
    var payload = JSON.stringify({
      timestamp: String(Date.now()),
      data: frames[next % frames.length],
    });
    qr.innerHTML = renderSVG(payload, { ecc: 'L', border: 1 });
  }

  if (frames.length > 0) {
    showFrame(0);
    setInterval(function () {
      if (stopped) return;
      index = (index + 1) % frames.length;
      showFrame(index);
    }, frameDuration);
  }

  function stop(message, kind) {
    stopped = true;
    qr.classList.add('hidden');
    countdown.classList.add('hidden');
    status.textContent = message;
    status.className = 'status ' + (kind || '');
  }

  function tick() {
    if (stopped) return;
    var remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
    var minutes = String(Math.floor(remaining / 60)).padStart(2, '0');
    var seconds = String(remaining % 60).padStart(2, '0');
    countdown.textContent = 'QR valid for ' + minutes + ':' + seconds;
    if (remaining <= 0) {
      stop('Code expired. Ask the assistant for a new one.', 'error');
    }
  }

  tick();
  setInterval(tick, 1000);

  function poll() {
    if (stopped) return;
    fetch(statusUrl, { cache: 'no-store' })
      .then(function (response) { return response.json(); })
      .then(function (payload) {
        if (payload.status === 'SUCCESS') {
          stop('Approved. You can close this page.', 'success');
          return;
        }
        if (payload.status === 'EXPIRED' || payload.status === 'SESSION_TIMEOUT') {
          stop('Code expired. Ask the assistant for a new one.', 'error');
          return;
        }
        if (payload.status === 'ERROR' || payload.status === 'LIMIT_EXHAUST') {
          stop('Naukri rejected this code. Ask the assistant for a new one.', 'error');
          return;
        }
        setTimeout(poll, pollInterval);
      })
      .catch(function () {
        setTimeout(poll, pollInterval);
      });
  }

  setTimeout(poll, pollInterval);
})();
`;

// The launcher wraps each frame in { timestamp, data } and refreshes the
// timestamp on every rotation. The phone app reads the outer timestamp as the
// scan time, so the page does the same.
export const buildNaukriMfaFramePayload = (frame: string): string =>
  JSON.stringify({ timestamp: String(Date.now()), data: frame });

const renderFrameSvg = async (frame: string): Promise<string> =>
  QRCode.toString(buildNaukriMfaFramePayload(frame), {
    type: 'svg',
    errorCorrectionLevel: 'L',
    margin: 1,
  });

export const buildNaukriMfaScanPage = async ({
  shareToken,
  frames,
  expiresAt,
}: {
  shareToken: string;
  frames: string[];
  expiresAt: number;
}): Promise<string> => {
  const firstFrameSvg = frames.length > 0 ? await renderFrameSvg(frames[0]) : '';
  const statusUrl = `/naukri-mfa/${encodeURIComponent(shareToken)}/status`;

  const script = CLIENT_SCRIPT.replace(
    '__FRAMES__',
    JSON.stringify(frames).replace(/</g, '\\u003c'),
  ).replace('__QR_ENCODER__', loadQrEncoderSource());

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="referrer" content="no-referrer" />
<meta name="robots" content="noindex, nofollow" />
<title>Scan to approve Naukri login</title>
<style>${PAGE_STYLE}</style>
</head>
<body data-expires-at="${expiresAt}" data-frame-duration="${NAUKRI_MFA_QR_FRAME_DURATION_MS}" data-poll-interval="${NAUKRI_MFA_STATUS_POLL_INTERVAL_MS}" data-status-url="${escapeHtml(statusUrl)}">
<div class="card">
  <h1>Approve Naukri login</h1>
  <ol class="steps">
    <li>Open the Naukri Recruiter app on your phone.</li>
    <li>Log in with the same account.</li>
    <li>Tap Scan and point the camera at this code.</li>
  </ol>
  <div class="qr" id="qr">${firstFrameSvg}</div>
  <div class="countdown" id="countdown">QR valid for ${Math.floor(NAUKRI_MFA_QR_EXPIRY_SECONDS / 60)}:00</div>
  <div class="status" id="status">Waiting for you to scan…</div>
</div>
<script>${script}</script>
</body>
</html>`;
};

export const buildNaukriMfaResultPage = ({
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
<meta name="robots" content="noindex, nofollow" />
<title>${escapeHtml(title)}</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<div class="card">
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(message)}</p>
</div>
</body>
</html>`;
