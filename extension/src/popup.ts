import {
  analyzeTokenBudget,
  convertCard,
  exportCardToPng,
  isPngBuffer,
  lintCard,
  parseCardBuffer,
  validateCard,
} from '../../src/index.js';
import { detectInitialLocale, setLocale, t, type SupportedLocale } from './i18n.js';
import {
  bytesToDataUrl,
  createDefaultSnapshot,
  createPlaceholderCoverDataUrl,
  dataUrlToBytes,
  loadSnapshot,
  safeFileStem,
  saveSnapshot,
  showToast,
  triggerDownload,
  type WorkspaceSnapshot,
} from './state.js';

let current: WorkspaceSnapshot = loadSnapshot();

function renderSummary(): void {
  const card = current.card;
  const validation = validateCard(card);
  const lint = lintCard(card);
  const budget = analyzeTokenBudget(card);
  const fit24k = budget.windows.find((w) => w.windowTokens === 24576) ?? budget.windows[0]!;

  const portrait = document.getElementById('popupPortrait') as HTMLImageElement | null;
  if (portrait) {
    portrait.src =
      current.portraitDataUrl ??
      createPlaceholderCoverDataUrl(card.data.name, card.spec === 'chara_card_v3' ? 'V3' : 'V2');
  }

  const nameEl = document.getElementById('popupName');
  if (nameEl) nameEl.textContent = card.data.name || 'Untitled Character';

  const specEl = document.getElementById('popupSpec');
  if (specEl) {
    const specTag = card.spec === 'chara_card_v3' ? 'V3' : 'V2';
    const srcTag = current.pngChunkKey ? `PNG ${current.pngChunkKey}` : current.sourceFormat.toUpperCase();
    specEl.textContent = `${specTag} · ${srcTag}`;
  }

  const validEl = document.getElementById('popupValid');
  if (validEl) {
    validEl.textContent = validation.valid
      ? t('statusValid', 'VALID')
      : `${t('statusErrors', 'NEEDS FIX')} (${validation.errors.length})`;
    validEl.className = `pill ${validation.valid ? 'pill-ok' : 'pill-err'}`;
  }

  const lintEl = document.getElementById('popupLint');
  if (lintEl) lintEl.textContent = `${lint.score}/100`;

  const tokEl = document.getElementById('popupTokens');
  if (tokEl) tokEl.textContent = `${budget.permanentTokens}`;

  const shareEl = document.getElementById('popup24k');
  if (shareEl) shareEl.textContent = `${fit24k.permanentSharePercent}%`;

  const barEl = document.getElementById('popup24kBar');
  if (barEl) {
    const widthPct = Math.min(100, Math.max(4, fit24k.permanentSharePercent));
    barEl.style.width = `${widthPct}%`;
    barEl.className = `bar-fill ${
      fit24k.status === 'optimal' ? 'ok' : fit24k.status === 'tight' ? 'warn' : 'err'
    }`;
  }
}

async function handleFile(file: File): Promise<void> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const parsed = parseCardBuffer(bytes);
    current = {
      card: parsed.card,
      sourceFormat: parsed.sourceFormat,
      sourceVersion: parsed.version,
      pngChunkKey: parsed.pngChunkKey,
      portraitDataUrl: isPngBuffer(bytes) ? bytesToDataUrl(bytes, 'image/png') : undefined,
    };
    saveSnapshot(current);
    renderSummary();
    showToast(`${t('toastImported', 'Loaded card')}: ${parsed.card.data.name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : t('toastError', 'Parse error');
    showToast(`${t('toastError', 'Parse error')}: ${msg}`);
  }
}

async function init(): Promise<void> {
  const initialLocale = detectInitialLocale();
  const langSelect = document.getElementById('langSelect') as HTMLSelectElement | null;
  if (langSelect) {
    langSelect.value = initialLocale;
    langSelect.addEventListener('change', async () => {
      await setLocale(langSelect.value as SupportedLocale);
      renderSummary();
    });
  }

  await setLocale(initialLocale);
  renderSummary();

  const fileInput = document.getElementById('fileInput') as HTMLInputElement | null;
  const dropzone = document.getElementById('dropzone');
  const btnPick = document.getElementById('btnPickFile');
  const btnDemo = document.getElementById('btnLoadDemo');
  const btnQuickV2 = document.getElementById('btnQuickV2');
  const btnQuickPng = document.getElementById('btnQuickPng');

  btnPick?.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput?.click();
  });

  dropzone?.addEventListener('click', () => fileInput?.click());

  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag-over');
  });

  dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));

  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) void handleFile(file);
  });

  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) void handleFile(file);
    fileInput.value = '';
  });

  btnDemo?.addEventListener('click', (e) => {
    e.stopPropagation();
    current = createDefaultSnapshot();
    saveSnapshot(current);
    renderSummary();
    showToast(`${t('toastImported', 'Loaded card')}: ${current.card.data.name}`);
  });

  btnQuickV2?.addEventListener('click', () => {
    const { card: v2 } = convertCard(current.card, 'v2');
    const stem = safeFileStem(v2.data.name);
    triggerDownload(JSON.stringify(v2, null, 2) + '\n', `${stem}-v2.json`, 'application/json');
    showToast(`${t('toastExported', 'Exported')}: ${stem}-v2.json`);
  });

  btnQuickPng?.addEventListener('click', () => {
    const baseDataUrl =
      current.portraitDataUrl ??
      createPlaceholderCoverDataUrl(current.card.data.name, current.card.spec === 'chara_card_v3' ? 'V3' : 'V2');
    const baseBytes = dataUrlToBytes(baseDataUrl);
    const outPng = exportCardToPng(baseBytes, current.card, { includeV2Fallback: true });
    const stem = safeFileStem(current.card.data.name);
    triggerDownload(outPng, `${stem}-card.png`, 'image/png');
    showToast(`${t('toastExported', 'Exported')}: ${stem}-card.png`);
  });
}

void init();
