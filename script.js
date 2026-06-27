/* ═══════════════════════════════════════════════════
   QR CODE READER — script.js
   Camera · jsQR scanning · Upload · History · UI
═══════════════════════════════════════════════════ */

/* ============================================
   FAVICON NOTE
   The tab icon lives in assets/favicon.svg and
   is declared in index.html inside <head>.
   No JavaScript is needed for the favicon unless
   you want to dynamically update it (e.g. to show
   a "scanning" indicator in the tab). Example:

   function setFaviconScanning(active) {
     const link = document.querySelector("link[rel~='icon']");
     link.href = active
       ? 'assets/favicon-scanning.svg'
       : 'assets/favicon.svg';
   }
============================================ */

'use strict';

// ══════════════════════════════════════════════════
// 1. DOM REFERENCES
// ══════════════════════════════════════════════════
const $ = id => document.getElementById(id);

const DOM = {
  // Tabs
  tabCamera:        $('tab-camera'),
  tabUpload:        $('tab-upload'),
  panelCamera:      $('panel-camera'),
  panelUpload:      $('panel-upload'),

  // Scanner
  cameraFeed:       $('camera-feed'),
  qrCanvas:         $('qr-canvas'),
  cameraPlaceholder:$('camera-placeholder'),
  scannerStatus:    $('scanner-status'),
  scannerStatusTxt: document.querySelector('.scanner-status__text'),
  scannerFrame:     document.querySelector('.scanner-frame'),
  startCameraBtn:   $('start-camera-btn'),
  stopCameraBtn:    $('stop-camera-btn'),
  flipCameraBtn:    $('flip-camera-btn'),

  // Upload
  uploadZone:       $('upload-zone'),
  fileInput:        $('qr-file-input'),
  uploadPreview:    $('upload-preview'),
  uploadPreviewImg: $('upload-preview-img'),
  clearUploadBtn:   $('clear-upload-btn'),
  scanUploadBtn:    $('scan-upload-btn'),

  // Result
  resultSection:    $('result-section'),
  resultText:       $('result-text'),
  resultTime:       $('result-time'),
  resultBadgeTxt:   $('result-badge-text'),
  copyBtn:          $('copy-btn'),
  openLinkBtn:      $('open-link-btn'),
  shareBtn:         $('share-btn'),

  // History
  historyList:      $('history-list'),
  historyEmpty:     $('history-empty'),
  historyCount:     $('history-count'),
  clearHistoryBtn:  $('clear-history-btn'),

  // Toast
  toast:            $('toast'),
  toastMessage:     $('toast-message'),
};

// ══════════════════════════════════════════════════
// 2. STATE
// ══════════════════════════════════════════════════
let stream        = null;   // MediaStream
let scanning      = false;  // animation frame loop active
let animFrameId   = null;   // requestAnimationFrame ID
let facingMode    = 'environment'; // 'environment' (back) | 'user' (front)
let lastScanned   = '';     // debounce repeated results
let scanHistory   = [];     // in-memory + localStorage
let toastTimer    = null;

const HISTORY_KEY = 'qr_scan_history';
const MAX_HISTORY = 20;

// ══════════════════════════════════════════════════
// 3. TABS
// ══════════════════════════════════════════════════
function switchTab(target) {
  const isCamera = target === 'camera';

  DOM.tabCamera.classList.toggle('tab--active', isCamera);
  DOM.tabUpload.classList.toggle('tab--active', !isCamera);
  DOM.tabCamera.setAttribute('aria-selected', isCamera);
  DOM.tabUpload.setAttribute('aria-selected', !isCamera);

  DOM.panelCamera.classList.toggle('panel--active', isCamera);
  DOM.panelUpload.classList.toggle('panel--active', !isCamera);
  DOM.panelCamera.hidden = !isCamera;
  DOM.panelUpload.hidden = isCamera;

  // Stop camera when switching away
  if (!isCamera && stream) stopCamera();
}

DOM.tabCamera.addEventListener('click', () => switchTab('camera'));
DOM.tabUpload.addEventListener('click', () => switchTab('upload'));

// ══════════════════════════════════════════════════
// 4. CAMERA
// ══════════════════════════════════════════════════

/** Start the camera stream and begin QR scanning loop */
async function startCamera() {
  setStatus('Requesting camera access…', '');

  try {
    const constraints = {
      video: {
        facingMode,
        width:  { ideal: 1280 },
        height: { ideal: 720 },
      }
    };

    stream = await navigator.mediaDevices.getUserMedia(constraints);
    DOM.cameraFeed.srcObject = stream;
    DOM.cameraFeed.classList.add('active');
    DOM.cameraPlaceholder.style.display = 'none';
    DOM.scannerFrame.classList.add('visible');

    DOM.startCameraBtn.style.display = 'none';
    DOM.stopCameraBtn.style.display  = 'flex';
    DOM.flipCameraBtn.style.display  = 'flex';

    setStatus('Camera active — point at a QR code', 'active');
    scanning = true;
    requestAnimationFrame(scanFrame);

  } catch (err) {
    const msg = err.name === 'NotAllowedError'
      ? 'Camera permission denied. Please allow camera access.'
      : `Camera error: ${err.message}`;
    setStatus(msg, '');
    showToast('⚠️ ' + msg, 5000);
  }
}

/** Stop camera stream */
function stopCamera() {
  scanning = false;
  cancelAnimationFrame(animFrameId);

  if (stream) {
    stream.getTracks().forEach(t => t.stop());
    stream = null;
  }

  DOM.cameraFeed.srcObject = null;
  DOM.cameraFeed.classList.remove('active');
  DOM.cameraPlaceholder.style.display = '';
  DOM.scannerFrame.classList.remove('visible');

  DOM.startCameraBtn.style.display = 'flex';
  DOM.stopCameraBtn.style.display  = 'none';
  DOM.flipCameraBtn.style.display  = 'none';

  setStatus('Camera stopped', '');
}

/** Toggle front / back camera */
async function flipCamera() {
  facingMode = facingMode === 'environment' ? 'user' : 'environment';
  stopCamera();
  await startCamera();
}

/** Core QR detection loop — runs on every animation frame */
function scanFrame() {
  if (!scanning) return;

  const video = DOM.cameraFeed;
  if (video.readyState !== video.HAVE_ENOUGH_DATA) {
    animFrameId = requestAnimationFrame(scanFrame);
    return;
  }

  const canvas = DOM.qrCanvas;
  const ctx    = canvas.getContext('2d', { willReadFrequently: true });

  canvas.width  = video.videoWidth;
  canvas.height = video.videoHeight;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const code      = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'dontInvert',
  });

  if (code && code.data && code.data !== lastScanned) {
    lastScanned = code.data;
    setStatus('✓ QR code detected!', 'found');
    displayResult(code.data);
    // Brief pause then resume
    setTimeout(() => {
      lastScanned = '';
      if (scanning) setStatus('Camera active — point at a QR code', 'active');
    }, 3000);
  }

  animFrameId = requestAnimationFrame(scanFrame);
}

DOM.startCameraBtn.addEventListener('click', startCamera);
DOM.stopCameraBtn.addEventListener('click', stopCamera);
DOM.flipCameraBtn.addEventListener('click', flipCamera);

// ══════════════════════════════════════════════════
// 5. IMAGE UPLOAD SCANNING
// ══════════════════════════════════════════════════
let uploadedFile = null;

DOM.fileInput.addEventListener('change', e => {
  const file = e.target.files[0];
  if (file) handleFileSelect(file);
});

// Drag and drop
DOM.uploadZone.addEventListener('dragover', e => {
  e.preventDefault();
  DOM.uploadZone.classList.add('drag-over');
});

DOM.uploadZone.addEventListener('dragleave', () => {
  DOM.uploadZone.classList.remove('drag-over');
});

DOM.uploadZone.addEventListener('drop', e => {
  e.preventDefault();
  DOM.uploadZone.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file && file.type.startsWith('image/')) handleFileSelect(file);
  else showToast('⚠️ Please drop an image file', 3000);
});

function handleFileSelect(file) {
  uploadedFile = file;
  const url = URL.createObjectURL(file);
  DOM.uploadPreviewImg.src = url;
  DOM.uploadPreview.hidden = false;
  DOM.scanUploadBtn.disabled = false;
  DOM.uploadPreviewImg.alt = `Preview of ${file.name}`;
}

DOM.clearUploadBtn.addEventListener('click', e => {
  e.stopPropagation();
  clearUpload();
});

function clearUpload() {
  uploadedFile = null;
  DOM.fileInput.value = '';
  DOM.uploadPreview.hidden = true;
  DOM.uploadPreviewImg.src = '';
  DOM.scanUploadBtn.disabled = true;
  if (DOM.uploadPreviewImg.src) URL.revokeObjectURL(DOM.uploadPreviewImg.src);
}

DOM.scanUploadBtn.addEventListener('click', async () => {
  if (!uploadedFile) return;

  DOM.scanUploadBtn.innerHTML = `<span class="loading-spinner"></span> Scanning…`;
  DOM.scanUploadBtn.disabled = true;

  // Small delay lets spinner render
  await new Promise(r => setTimeout(r, 60));

  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width  = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);

    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(imageData.data, canvas.width, canvas.height, {
      inversionAttempts: 'attemptBoth',
    });

    if (code && code.data) {
      displayResult(code.data);
      showToast('✅ QR code found!');
    } else {
      showToast('❌ No QR code found in this image', 4000);
    }

    DOM.scanUploadBtn.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
      </svg> Scan Image`;
    DOM.scanUploadBtn.disabled = false;
  };

  img.onerror = () => {
    showToast('❌ Failed to load image', 3000);
    DOM.scanUploadBtn.textContent = 'Scan Image';
    DOM.scanUploadBtn.disabled = false;
  };

  img.src = URL.createObjectURL(uploadedFile);
});

// ══════════════════════════════════════════════════
// 6. DISPLAY RESULT
// ══════════════════════════════════════════════════
function displayResult(text) {
  const isURL   = /^https?:\/\//i.test(text);
  const isEmail = /^mailto:/i.test(text) || /^[^@]+@[^@]+\.[^@]+$/.test(text);

  // Update badge
  if (isURL) {
    DOM.resultBadgeTxt.textContent = 'URL';
  } else if (isEmail) {
    DOM.resultBadgeTxt.textContent = 'Email';
  } else {
    DOM.resultBadgeTxt.textContent = 'Text';
  }

  // Show result text
  DOM.resultText.textContent = text;

  // Timestamp
  const now = new Date();
  DOM.resultTime.textContent  = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  DOM.resultTime.dateTime     = now.toISOString();

  // Toggle open link button
  if (isURL) {
    DOM.openLinkBtn.style.display = 'inline-flex';
    DOM.openLinkBtn.onclick = () => window.open(text, '_blank', 'noopener,noreferrer');
  } else {
    DOM.openLinkBtn.style.display = 'none';
  }

  // Share button (Web Share API)
  if (navigator.share) {
    DOM.shareBtn.style.display = 'flex';
    DOM.shareBtn.onclick = () => navigator.share({ text }).catch(() => {});
  }

  // Show result card
  DOM.resultSection.hidden = false;
  DOM.resultSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  // Add to history
  addToHistory(text, isURL);
}

// ══════════════════════════════════════════════════
// 7. COPY BUTTON
// ══════════════════════════════════════════════════
DOM.copyBtn.addEventListener('click', async () => {
  const text = DOM.resultText.textContent;
  if (!text) return;

  try {
    await navigator.clipboard.writeText(text);
    DOM.copyBtn.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
        <polyline points="20 6 9 17 4 12"/>
      </svg> Copied!`;
    showToast('✅ Copied to clipboard!');
    setTimeout(() => {
      DOM.copyBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
        </svg> Copy`;
    }, 2000);
  } catch {
    showToast('⚠️ Copy failed — please select and copy manually');
  }
});

// ══════════════════════════════════════════════════
// 8. SCAN HISTORY
// ══════════════════════════════════════════════════
function loadHistory() {
  try {
    const stored = localStorage.getItem(HISTORY_KEY);
    scanHistory = stored ? JSON.parse(stored) : [];
  } catch {
    scanHistory = [];
  }
  renderHistory();
}

function saveHistory() {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(scanHistory));
  } catch { /* storage unavailable */ }
}

function addToHistory(text, isURL) {
  // Avoid duplicate consecutive entries
  if (scanHistory.length > 0 && scanHistory[0].text === text) return;

  const entry = {
    id:    Date.now(),
    text,
    isURL,
    time:  new Date().toISOString(),
  };

  scanHistory.unshift(entry);
  if (scanHistory.length > MAX_HISTORY) scanHistory.pop();
  saveHistory();
  renderHistory();
}

function deleteHistoryItem(id) {
  scanHistory = scanHistory.filter(e => e.id !== id);
  saveHistory();
  renderHistory();
}

function renderHistory() {
  const count = scanHistory.length;
  DOM.historyCount.textContent = count;
  DOM.historyEmpty.style.display = count === 0 ? '' : 'none';
  DOM.historyList.innerHTML = '';

  scanHistory.forEach((entry, idx) => {
    const li = document.createElement('li');
    li.className = 'history-item';
    li.style.animationDelay = `${idx * 30}ms`;

    const isURL = entry.isURL;
    const timeAgo = formatTimeAgo(new Date(entry.time));
    const shortText = entry.text.length > 50
      ? entry.text.slice(0, 50) + '…'
      : entry.text;

    li.innerHTML = `
      <div class="history-item__icon history-item__icon--${isURL ? 'url' : 'text'}" aria-hidden="true">
        ${isURL
          ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
               <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
               <polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
             </svg>`
          : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
               <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
               <polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/>
               <line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>
             </svg>`}
      </div>
      <div class="history-item__body">
        <span class="history-item__text">${escapeHTML(shortText)}</span>
        <span class="history-item__meta">${timeAgo}</span>
      </div>
      <div class="history-item__actions">
        <button class="history-item__btn" aria-label="Copy this result" title="Copy" data-action="copy" data-text="${escapeHTML(entry.text)}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
          </svg>
        </button>
        <button class="history-item__btn history-item__btn--delete" aria-label="Delete this entry" title="Delete" data-action="delete" data-id="${entry.id}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>
          </svg>
        </button>
      </div>
    `;

    // Click item body → load result
    li.querySelector('.history-item__body').addEventListener('click', () => {
      displayResult(entry.text);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // Action buttons
    li.querySelector('[data-action="copy"]').addEventListener('click', async e => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(entry.text);
        showToast('✅ Copied!');
      } catch { showToast('⚠️ Copy failed'); }
    });

    li.querySelector('[data-action="delete"]').addEventListener('click', e => {
      e.stopPropagation();
      li.style.transition = 'opacity 0.2s, transform 0.2s';
      li.style.opacity    = '0';
      li.style.transform  = 'translateX(10px)';
      setTimeout(() => deleteHistoryItem(entry.id), 200);
    });

    DOM.historyList.appendChild(li);
  });
}

DOM.clearHistoryBtn.addEventListener('click', () => {
  if (scanHistory.length === 0) return;
  scanHistory = [];
  saveHistory();
  renderHistory();
  showToast('🗑️ History cleared');
});

// ══════════════════════════════════════════════════
// 9. STATUS HELPER
// ══════════════════════════════════════════════════
function setStatus(message, state) {
  DOM.scannerStatusTxt.textContent = message;
  DOM.scannerStatus.className = 'scanner-status';
  if (state) DOM.scannerStatus.classList.add(`scanner-status--${state}`);
}

// ══════════════════════════════════════════════════
// 10. TOAST HELPER
// ══════════════════════════════════════════════════
function showToast(message, duration = 2800) {
  clearTimeout(toastTimer);
  DOM.toastMessage.textContent = message;
  DOM.toast.hidden = false;
  // Force reflow so animation restarts
  DOM.toast.offsetHeight;
  DOM.toast.classList.add('show');

  toastTimer = setTimeout(() => {
    DOM.toast.classList.remove('show');
    setTimeout(() => { DOM.toast.hidden = true; }, 350);
  }, duration);
}

// ══════════════════════════════════════════════════
// 11. UTILITY HELPERS
// ══════════════════════════════════════════════════
function escapeHTML(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatTimeAgo(date) {
  const seconds = Math.floor((Date.now() - date) / 1000);
  if (seconds < 60)  return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

// ══════════════════════════════════════════════════
// 12. INIT
// ══════════════════════════════════════════════════
function init() {
  loadHistory();

  // Check camera support
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setStatus('Camera not supported in this browser', '');
    DOM.startCameraBtn.disabled = true;
    DOM.startCameraBtn.title = 'Camera not supported';
  }

  // Set initial tab
  switchTab('camera');
}

// Stop camera on page hide (tab switch / navigation)
document.addEventListener('visibilitychange', () => {
  if (document.hidden && stream) stopCamera();
});

// Cleanup on page unload
window.addEventListener('pagehide', () => {
  if (stream) stream.getTracks().forEach(t => t.stop());
});

init();