/* Lightweight scannable QR code renderer using qrcode ESM from jsDelivr.
   Renders onto a crisp <canvas> (100% CSP-compliant, zero inline styles). */

const QR_CDN = 'https://cdn.jsdelivr.net/npm/qrcode@1.5.4/+esm';
let qrModulePromise = null;

function loadQrModule() {
  if (!qrModulePromise) {
    qrModulePromise = import(QR_CDN).catch((err) => {
      qrModulePromise = null;
      throw err;
    });
  }
  return qrModulePromise;
}

/**
 * Creates a festive QR code card element synchronously and paints the scannable
 * QR matrix onto its canvas asynchronously. Hides itself cleanly if loading fails.
 */
export function createQrBlock(text, { caption = 'Scan with your phone', size = 180, compact = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = compact ? 'qr-block qr-block--compact' : 'qr-block';

  const frame = document.createElement('div');
  frame.className = 'qr-block__frame';

  const canvas = document.createElement('canvas');
  canvas.className = 'qr-block__canvas';
  canvas.width = size;
  canvas.height = size;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `${caption}: ${text}`);
  frame.append(canvas);

  const label = document.createElement('div');
  label.className = 'qr-block__caption';
  label.textContent = caption;

  wrap.append(frame, label);

  loadQrModule()
    .then((mod) => {
      const toCanvas = mod.toCanvas || (mod.default && mod.default.toCanvas);
      if (typeof toCanvas !== 'function') throw new Error('QR toCanvas unavailable');
      return toCanvas(canvas, String(text), {
        width: size,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: {
          dark: '#162544',
          light: '#ffffff',
        },
      });
    })
    .catch((err) => {
      console.warn('Could not render QR code:', err);
      wrap.classList.add('d-none');
    });

  return wrap;
}
