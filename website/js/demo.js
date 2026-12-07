/* =============================================================
   Tamnora Harness · demo.js
   Arma el QR del bridge y la URL de acceso remoto.
   ============================================================= */
import { DEMO } from './demo-data.js';

(() => {
  "use strict";

  // QR real del bridge (qrTerminal del producto).
  const qr = document.querySelector("[data-demo-qr]");
  if (qr && DEMO.qr) qr.innerHTML = DEMO.qr;
  const url = document.querySelector("[data-demo-url]");
  if (url) url.textContent = DEMO.bridgeUrl;
})();
