// Camera barcode scanning. Uses the phone's built-in detector where available (Android Chrome),
// otherwise the bundled html5-qrcode library (works on iPhone Safari too).
/* global Html5Qrcode, Html5QrcodeSupportedFormats */
let cam = null;

export async function startScanner(elementId, onCode) {
  await stopScanner();
  const F = Html5QrcodeSupportedFormats;
  cam = new Html5Qrcode(elementId, {
    formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128],
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
    verbose: false,
  });
  let done = false;
  await cam.start(
    { facingMode: 'environment' },
    { fps: 12, qrbox: (w, h) => ({ width: Math.min(w * 0.85, 340), height: Math.min(h * 0.45, 160) }), aspectRatio: 1.333 },
    text => {
      if (done) return;
      done = true;
      if (navigator.vibrate) navigator.vibrate(60);
      stopScanner().finally(() => onCode(text.trim()));
    },
    () => {},
  );
}

export async function stopScanner() {
  if (!cam) return;
  const c = cam; cam = null;
  try { if (c.isScanning) await c.stop(); c.clear(); } catch { /* already stopped */ }
}
