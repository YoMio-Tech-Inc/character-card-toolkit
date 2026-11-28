import {
  createCardTemplate,
  createMinimalPng,
  type CharacterCardV2,
  type CharacterCardV3,
} from '../../src/index.js';

export interface WorkspaceSnapshot {
  card: CharacterCardV2 | CharacterCardV3;
  sourceFormat: 'json' | 'png';
  sourceVersion: 'v1' | 'v2' | 'v3' | 'unknown';
  pngChunkKey?: 'chara' | 'ccv3';
  portraitDataUrl?: string;
}

const STATE_KEY = 'cct_ext_workspace_v1';

export function createDefaultSnapshot(): WorkspaceSnapshot {
  return {
    card: createCardTemplate({ spec: 'v2', preset: 'archivist' }),
    sourceFormat: 'json',
    sourceVersion: 'v2',
  };
}

export function saveSnapshot(snapshot: WorkspaceSnapshot): void {
  try {
    const serialized = JSON.stringify(snapshot);
    // Keep within safe localStorage budget (~2.5 MB); omit huge portrait data URLs if needed
    if (serialized.length < 2_500_000) {
      window.localStorage.setItem(STATE_KEY, serialized);
    } else {
      const compact: WorkspaceSnapshot = { ...snapshot, portraitDataUrl: undefined };
      window.localStorage.setItem(STATE_KEY, JSON.stringify(compact));
    }
  } catch {
    // Fallback without portrait if storage quota is tight
    try {
      const compact: WorkspaceSnapshot = { ...snapshot, portraitDataUrl: undefined };
      window.localStorage.setItem(STATE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage errors
    }
  }
}

export function loadSnapshot(): WorkspaceSnapshot {
  try {
    const raw = window.localStorage.getItem(STATE_KEY);
    if (!raw) return createDefaultSnapshot();
    const parsed = JSON.parse(raw) as Partial<WorkspaceSnapshot>;
    if (
      parsed &&
      parsed.card &&
      typeof parsed.card === 'object' &&
      'data' in parsed.card &&
      parsed.card.data &&
      typeof parsed.card.data.name === 'string'
    ) {
      return {
        card: parsed.card,
        sourceFormat: parsed.sourceFormat === 'png' ? 'png' : 'json',
        sourceVersion: parsed.sourceVersion ?? (parsed.card.spec === 'chara_card_v3' ? 'v3' : 'v2'),
        pngChunkKey: parsed.pngChunkKey,
        portraitDataUrl: typeof parsed.portraitDataUrl === 'string' ? parsed.portraitDataUrl : undefined,
      };
    }
  } catch {
    // Fall back cleanly
  }
  return createDefaultSnapshot();
}

export function bytesToDataUrl(bytes: Uint8Array, mime = 'image/png'): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return createMinimalPng();
  const b64 = dataUrl.slice(comma + 1);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

/**
 * Render a clean, brand-aligned dark editorial cover card PNG locally via Canvas
 * when exporting a JSON card that does not yet have a custom PNG portrait.
 */
export function createPlaceholderCoverDataUrl(characterName: string, specLabel: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 270;
  const ctx = canvas.getContext('2d');
  if (!ctx) return bytesToDataUrl(createMinimalPng());

  const bg = ctx.createLinearGradient(0, 0, 480, 270);
  bg.addColorStop(0, '#1B1829');
  bg.addColorStop(0.55, '#12141C');
  bg.addColorStop(1, '#0C0E14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 480, 270);

  // Subtle cyan & lavender radial halos
  const halo1 = ctx.createRadialGradient(390, 52, 10, 390, 52, 160);
  halo1.addColorStop(0, 'rgba(192, 160, 255, 0.24)');
  halo1.addColorStop(1, 'rgba(192, 160, 255, 0)');
  ctx.fillStyle = halo1;
  ctx.fillRect(0, 0, 480, 270);

  const halo2 = ctx.createRadialGradient(90, 230, 10, 90, 230, 150);
  halo2.addColorStop(0, 'rgba(92, 225, 230, 0.20)');
  halo2.addColorStop(1, 'rgba(92, 225, 230, 0)');
  ctx.fillStyle = halo2;
  ctx.fillRect(0, 0, 480, 270);

  // Frame border
  const strokeGrad = ctx.createLinearGradient(20, 20, 460, 250);
  strokeGrad.addColorStop(0, 'rgba(92, 225, 230, 0.65)');
  strokeGrad.addColorStop(1, 'rgba(192, 160, 255, 0.65)');
  ctx.strokeStyle = strokeGrad;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(18, 18, 444, 234, 18);
  ctx.stroke();

  // Four-point star crest
  ctx.save();
  ctx.translate(240, 94);
  const starGrad = ctx.createLinearGradient(-30, -30, 30, 30);
  starGrad.addColorStop(0, '#5CE1E6');
  starGrad.addColorStop(1, '#C0A0FF');
  ctx.fillStyle = starGrad;
  ctx.beginPath();
  ctx.moveTo(0, -30);
  ctx.lineTo(9, -9);
  ctx.lineTo(30, 0);
  ctx.lineTo(9, 9);
  ctx.lineTo(0, 30);
  ctx.lineTo(-9, 9);
  ctx.lineTo(-30, 0);
  ctx.lineTo(-9, -9);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Character name
  const title = (characterName || 'Untitled Character').slice(0, 28);
  ctx.fillStyle = '#F4F5F8';
  ctx.font = '700 24px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 240, 168);

  // Spec caption
  ctx.fillStyle = '#5CE1E6';
  ctx.font = '600 13px ui-monospace, monospace';
  ctx.fillText(`CHARACTER CARD ${specLabel.toUpperCase()} · LOCAL PNG`, 240, 198);

  ctx.fillStyle = 'rgba(156, 163, 175, 0.85)';
  ctx.font = '500 12px system-ui, -apple-system, sans-serif';
  ctx.fillText('Character Card & Story Toolkit (MIT)', 240, 228);

  return canvas.toDataURL('image/png');
}

export function triggerDownload(bytes: Uint8Array | string, filename: string, mime: string): void {
  const blobPart: BlobPart = typeof bytes === 'string' ? bytes : new Uint8Array(bytes);
  const blob = new Blob([blobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function safeFileStem(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'character-card';
}

export function showToast(message: string): void {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  window.setTimeout(() => el.classList.remove('show'), 2200);
}
