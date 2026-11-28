import {
  BUILTIN_STYLE_PRESETS,
  analyzeScriptTokens,
  analyzeTokenBudget,
  applyRegexRule,
  convertCard,
  estimateTokens,
  exportCardToPng,
  isPngBuffer,
  lintCard,
  parseCardBuffer,
  validateCard,
  type CharacterBookEntry,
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

const SCRIPT_SAMPLES: readonly { code: string; label: string; text: string }[] = [
  {
    code: 'en',
    label: 'English',
    text: 'Rain drums against the glass observatory while Lyra compares the brass astrolabe bearings with an uncatalogued star-map fragment.',
  },
  {
    code: 'zh_TW',
    label: '繁體中文',
    text: '細雨敲打著黃銅觀星台的玻璃穹頂，萊拉低頭比對泛黃的星圖殘頁，準備在潮汐鐘響前揭開遺失的航道祕密。',
  },
  {
    code: 'ja',
    label: '日本語',
    text: '真鍮と硝子の天文台に雨音が響く夜、ライラは古びた星図の断片を広げ、未踏の浮島航路を静かに読み解いていた。',
  },
  {
    code: 'ko',
    label: '한국어',
    text: '빗방울이 유리 천문대 지붕을 두드리는 밤, 라이라는 낡은 성도 조각과 황동 나침반을 대조하며 숨겨진 항로를 추적했다.',
  },
  {
    code: 'th',
    label: 'ไทย',
    text: 'สายฝนโปรยปรายบนโดมแก้วของหอดูดาวทองเหลือง ไลราคลี่เศษแผนที่ดวงดาวโบราณออกเพื่อค้นหาเส้นทางลับสู่หมู่เกาะลอยฟ้า',
  },
  {
    code: 'vi',
    label: 'Tiếng Việt',
    text: 'Mưa rơi đều trên mái vòm kính của đài thiên văn bằng đồng, Lyra cẩn thận đối chiếu mảnh bản đồ sao cổ để mở ra chương truyện mới.',
  },
];

let current: WorkspaceSnapshot = loadSnapshot();

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as T;
}

function clearEl(el: HTMLElement): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function switchTab(tab: string): void {
  const validTabs = ['editor', 'lorebook', 'tokens', 'sandbox'];
  const target = validTabs.includes(tab) ? tab : 'editor';

  document.querySelectorAll<HTMLButtonElement>('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === target);
  });
  document.querySelectorAll<HTMLElement>('.tab-pane').forEach((pane) => {
    pane.classList.toggle('active', pane.id === `pane-${target}`);
  });
}

function syncEditorInputsFromCard(): void {
  const d = current.card.data;
  byId<HTMLInputElement>('fName').value = d.name ?? '';
  byId<HTMLInputElement>('fCreator').value = d.creator ?? '';
  byId<HTMLInputElement>('fVersion').value = d.character_version ?? '';
  byId<HTMLInputElement>('fTags').value = (d.tags ?? []).join(', ');
  byId<HTMLTextAreaElement>('fDescription').value = d.description ?? '';
  byId<HTMLTextAreaElement>('fPersonality').value = d.personality ?? '';
  byId<HTMLTextAreaElement>('fScenario').value = d.scenario ?? '';
  byId<HTMLTextAreaElement>('fFirstMes').value = d.first_mes ?? '';
  byId<HTMLTextAreaElement>('fMesExample').value = d.mes_example ?? '';
  byId<HTMLTextAreaElement>('fSystemPrompt').value = d.system_prompt ?? '';
  byId<HTMLTextAreaElement>('fPostHistory').value = d.post_history_instructions ?? '';
  byId<HTMLTextAreaElement>('fCreatorNotes').value = d.creator_notes ?? '';
  byId<HTMLTextAreaElement>('fAltGreetings').value = (d.alternate_greetings ?? []).join('\n---\n');
}

function renderSidebarAndMetrics(): void {
  const card = current.card;
  const validation = validateCard(card);
  const lint = lintCard(card);
  const budget = analyzeTokenBudget(card);
  const fit24k = budget.windows.find((w) => w.windowTokens === 24576) ?? budget.windows[0]!;

  byId<HTMLImageElement>('wsPortrait').src =
    current.portraitDataUrl ??
    createPlaceholderCoverDataUrl(card.data.name, card.spec === 'chara_card_v3' ? 'V3' : 'V2');

  byId('wsCardName').textContent = card.data.name || 'Untitled Character';
  byId('wsSpecBadge').textContent = card.spec;

  const validBadge = byId('wsValidBadge');
  validBadge.textContent = validation.valid
    ? t('statusValid', 'VALID')
    : `${t('statusErrors', 'NEEDS FIX')} (${validation.errors.length})`;
  validBadge.className = `pill ${validation.valid ? 'pill-ok' : 'pill-err'}`;

  const tagsRow = byId('wsTags');
  clearEl(tagsRow);
  for (const tag of (card.data.tags ?? []).slice(0, 8)) {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    chip.textContent = `#${tag}`;
    tagsRow.appendChild(chip);
  }

  byId('wsLintVal').textContent = `${lint.score}/100`;
  byId('wsPermVal').textContent = `${budget.permanentTokens}`;
  byId('ws24kLabel').textContent = `${fit24k.permanentSharePercent}%`;

  const bar = byId('ws24kBar');
  bar.style.width = `${Math.min(100, Math.max(4, fit24k.permanentSharePercent))}%`;
  bar.className = `bar-fill ${
    fit24k.status === 'optimal' ? 'ok' : fit24k.status === 'tight' ? 'warn' : 'err'
  }`;

  // Per-field inline token badges in editor
  byId('tokDescription').textContent = `${estimateTokens(card.data.description)} tok`;
  byId('tokPersonality').textContent = `${estimateTokens(card.data.personality)} tok`;
  byId('tokScenario').textContent = `${estimateTokens(card.data.scenario)} tok`;
  byId('tokFirstMes').textContent = `${estimateTokens(card.data.first_mes)} tok`;
  byId('tokMesExample').textContent = `${estimateTokens(card.data.mes_example)} tok`;

  // Sidebar nav counts
  const totalFindings = validation.errors.length + validation.warnings.length + lint.issues.length;
  const diagPill = byId('navDiagCount');
  diagPill.textContent = String(totalFindings);
  diagPill.className = `pill ${validation.errors.length > 0 ? 'pill-err' : totalFindings > 0 ? 'pill-warn' : 'pill-ok'}`;

  byId('navLoreCount').textContent = String(card.data.character_book?.entries.length ?? 0);
  byId('navTokBadge').textContent = `${fit24k.permanentSharePercent}%`;

  renderDiagnostics(validation, lint);
  renderTokenTab(budget);
}

function renderDiagnostics(
  validation: ReturnType<typeof validateCard>,
  lint: ReturnType<typeof lintCard>,
): void {
  const pill = byId('diagSummaryPill');
  pill.textContent = `${lint.score}/100`;
  pill.className = `pill ${lint.score >= 85 && validation.valid ? 'pill-ok' : validation.valid ? 'pill-warn' : 'pill-err'}`;

  const container = byId('diagList');
  clearEl(container);

  const allIssues = [...validation.errors, ...validation.warnings, ...validation.infos, ...lint.issues];
  if (allIssues.length === 0) {
    const clean = document.createElement('div');
    clean.className = 'diag-item';
    clean.style.borderColor = 'rgba(52, 211, 153, 0.35)';
    clean.style.background = 'rgba(52, 211, 153, 0.08)';
    clean.textContent = t('diagClean', 'All checks passed.');
    container.appendChild(clean);
    return;
  }

  for (const issue of allIssues) {
    const box = document.createElement('div');
    box.className = `diag-item ${issue.severity}`;

    const head = document.createElement('div');
    head.className = 'diag-head';
    const codeSpan = document.createElement('span');
    codeSpan.className = 'mono';
    codeSpan.textContent = issue.code;
    const fieldSpan = document.createElement('span');
    fieldSpan.className = 'mono';
    fieldSpan.style.color = 'var(--text-muted)';
    fieldSpan.textContent = issue.field;
    head.append(codeSpan, fieldSpan);

    const msg = document.createElement('div');
    msg.className = 'diag-msg';
    msg.textContent = issue.message;

    box.append(head, msg);
    if (issue.suggestion) {
      const tip = document.createElement('div');
      tip.className = 'diag-tip';
      tip.textContent = `→ ${issue.suggestion}`;
      box.appendChild(tip);
    }
    container.appendChild(box);
  }
}

function renderLorebookTab(): void {
  const card = current.card;
  if (!card.data.character_book) {
    card.data.character_book = {
      name: `${card.data.name || 'Character'} Worldbook`,
      scan_depth: 4,
      token_budget: 512,
      recursive_scanning: false,
      extensions: {},
      entries: [],
    };
  }
  const book = card.data.character_book;
  byId<HTMLInputElement>('lbName').value = book.name ?? '';
  byId<HTMLInputElement>('lbScanDepth').value = String(book.scan_depth ?? 4);
  byId<HTMLInputElement>('lbBudget').value = String(book.token_budget ?? 512);

  const list = byId('loreEntriesList');
  clearEl(list);

  if (book.entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'panel';
    empty.style.color = 'var(--text-muted)';
    empty.textContent = t('emptyLore', 'No Lorebook entries yet.');
    list.appendChild(empty);
    return;
  }

  book.entries.forEach((entry, idx) => {
    const cardEl = document.createElement('div');
    cardEl.className = 'lore-entry';

    const head = document.createElement('div');
    head.className = 'lore-entry-head';

    const leftMeta = document.createElement('div');
    leftMeta.style.display = 'flex';
    leftMeta.style.alignItems = 'center';
    leftMeta.style.gap = '8px';

    const idxBadge = document.createElement('span');
    idxBadge.className = 'pill';
    idxBadge.textContent = `#${idx + 1}`;

    const tokBadge = document.createElement('span');
    tokBadge.className = 'pill pill-cyan mono';
    tokBadge.textContent = `${estimateTokens(entry.content)} tok`;

    leftMeta.append(idxBadge, tokBadge);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger btn-sm';
    delBtn.textContent = t('btnDelete', 'Remove');
    delBtn.addEventListener('click', () => {
      book.entries.splice(idx, 1);
      saveSnapshot(current);
      renderLorebookTab();
      renderSidebarAndMetrics();
    });

    head.append(leftMeta, delBtn);

    const row1 = document.createElement('div');
    row1.className = 'form-grid-2';

    const titleWrap = document.createElement('div');
    const titleLbl = document.createElement('label');
    titleLbl.className = 'field-label';
    titleLbl.textContent = t('lblEntryTitle', 'Entry Name');
    const titleIn = document.createElement('input');
    titleIn.className = 'input';
    titleIn.value = entry.name ?? '';
    titleIn.addEventListener('input', () => {
      entry.name = titleIn.value;
      saveSnapshot(current);
    });
    titleWrap.append(titleLbl, titleIn);

    const keysWrap = document.createElement('div');
    const keysLbl = document.createElement('label');
    keysLbl.className = 'field-label';
    keysLbl.textContent = t('lblEntryKeys', 'Trigger Keys');
    const keysIn = document.createElement('input');
    keysIn.className = 'input mono';
    keysIn.value = (entry.keys ?? []).join(', ');
    keysIn.addEventListener('input', () => {
      entry.keys = keysIn.value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      saveSnapshot(current);
      renderSidebarAndMetrics();
    });
    keysWrap.append(keysLbl, keysIn);
    row1.append(titleWrap, keysWrap);

    const contentWrap = document.createElement('div');
    const contentLbl = document.createElement('label');
    contentLbl.className = 'field-label';
    contentLbl.textContent = t('lblEntryContent', 'Lore Content');
    const contentArea = document.createElement('textarea');
    contentArea.className = 'textarea';
    contentArea.rows = 3;
    contentArea.value = entry.content ?? '';
    contentArea.addEventListener('input', () => {
      entry.content = contentArea.value;
      tokBadge.textContent = `${estimateTokens(entry.content)} tok`;
      saveSnapshot(current);
      renderSidebarAndMetrics();
    });
    contentWrap.append(contentLbl, contentArea);

    const controls = document.createElement('div');
    controls.className = 'check-row';

    const makeToggle = (labelText: string, checked: boolean, onChange: (val: boolean) => void) => {
      const lbl = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = checked;
      cb.addEventListener('change', () => {
        onChange(cb.checked);
        saveSnapshot(current);
        renderSidebarAndMetrics();
      });
      lbl.append(cb, document.createTextNode(labelText));
      return lbl;
    };

    controls.append(
      makeToggle(t('lblEntryEnabled', 'Enabled'), entry.enabled, (v) => {
        entry.enabled = v;
      }),
      makeToggle(t('lblEntryConstant', 'Always Active'), Boolean(entry.constant), (v) => {
        entry.constant = v;
      }),
      makeToggle(t('lblEntryRegex', 'Regex Keys'), Boolean(entry.use_regex), (v) => {
        entry.use_regex = v;
      }),
    );

    const posSel = document.createElement('select');
    posSel.className = 'lang-select';
    for (const pos of ['before_char', 'after_char']) {
      const opt = document.createElement('option');
      opt.value = pos;
      opt.textContent = pos;
      posSel.appendChild(opt);
    }
    posSel.value = entry.position === 'after_char' ? 'after_char' : 'before_char';
    posSel.addEventListener('change', () => {
      entry.position = posSel.value;
      saveSnapshot(current);
    });
    controls.appendChild(posSel);

    cardEl.append(head, row1, contentWrap, controls);
    list.appendChild(cardEl);
  });
}

function statusLabel(status: 'optimal' | 'tight' | 'overloaded'): string {
  if (status === 'optimal') return t('statusOptimal', 'Optimal');
  if (status === 'tight') return t('statusTight', 'Tight');
  return t('statusOverloaded', 'Overloaded');
}

function renderTokenTab(budget: ReturnType<typeof analyzeTokenBudget>): void {
  const grid = byId('windowCardsGrid');
  clearEl(grid);

  for (const w of budget.windows) {
    const card = document.createElement('div');
    card.className = 'window-card';

    const head = document.createElement('div');
    head.className = 'window-head';
    const lbl = document.createElement('span');
    lbl.className = 'window-label';
    lbl.textContent = w.label;
    const st = document.createElement('span');
    st.className = `pill ${w.status === 'optimal' ? 'pill-ok' : w.status === 'tight' ? 'pill-warn' : 'pill-err'}`;
    st.textContent = statusLabel(w.status);
    head.append(lbl, st);

    const pct = document.createElement('div');
    pct.className = 'window-pct';
    pct.textContent = `${w.permanentSharePercent}%`;

    const track = document.createElement('div');
    track.className = 'bar-track';
    const fill = document.createElement('div');
    fill.className = `bar-fill ${w.status === 'optimal' ? 'ok' : w.status === 'tight' ? 'warn' : 'err'}`;
    fill.style.width = `${Math.min(100, Math.max(3, w.permanentSharePercent))}%`;
    track.appendChild(fill);

    const sub = document.createElement('div');
    sub.className = 'window-sub';
    sub.textContent = `${w.remainingForHistoryTokens.toLocaleString()} tok ${t('tokRemaining', 'remaining')} · ~${w.estimatedHistoryTurns} ${t('tokEstTurns', 'turns')}`;

    card.append(head, pct, track, sub);
    grid.appendChild(card);
  }

  const tbody = byId('fieldTokenRows');
  clearEl(tbody);
  for (const f of budget.fields) {
    const tr = document.createElement('tr');
    const tdField = document.createElement('td');
    tdField.className = 'mono';
    tdField.textContent = f.field;
    const tdChars = document.createElement('td');
    tdChars.className = 'mono';
    tdChars.textContent = f.characters.toLocaleString();
    const tdTok = document.createElement('td');
    tdTok.className = 'mono';
    tdTok.textContent = f.estimatedTokens.toLocaleString();
    const tdScope = document.createElement('td');
    const scopePill = document.createElement('span');
    scopePill.className = `pill ${f.alwaysInContext ? '' : 'pill-cyan'}`;
    scopePill.textContent = f.alwaysInContext ? t('tokAlways', 'Permanent') : t('tokDynamic', 'Dynamic');
    tdScope.appendChild(scopePill);
    tr.append(tdField, tdChars, tdTok, tdScope);
    tbody.appendChild(tr);
  }
}

function renderScriptScratchpad(): void {
  const input = byId<HTMLTextAreaElement>('scratchInput');
  const analysis = analyzeScriptTokens(input.value);
  byId('scratchTotalBadge').textContent = `${analysis.totalTokens} tok · ${analysis.totalCharacters} chars`;

  const scriptLabels: Record<string, string> = {
    latin: 'EN / Latin',
    vietnamese: 'Tiếng Việt',
    cjk: '中文 / 漢字',
    kana: '日本語 Kana',
    hangul: '한국어',
    thai: 'ภาษาไทย',
  };

  const metricsGrid = byId('scriptMetricsGrid');
  clearEl(metricsGrid);
  for (const seg of analysis.segments) {
    if (seg.script === 'symbols') continue;
    const box = document.createElement('div');
    box.className = 'kpi-box';
    const lbl = document.createElement('div');
    lbl.className = 'kpi-label';
    lbl.textContent = scriptLabels[seg.script] ?? seg.script;
    const val = document.createElement('div');
    val.className = 'kpi-val';
    val.textContent = `${seg.estimatedTokens} tok`;
    const sub = document.createElement('div');
    sub.className = 'brand-sub';
    sub.textContent = `${seg.characters} chars`;
    box.append(lbl, val, sub);
    metricsGrid.appendChild(box);
  }

  const winGrid = byId('scratchWindowsGrid');
  clearEl(winGrid);
  for (const w of analysis.windows) {
    const box = document.createElement('div');
    box.className = 'kpi-box';
    const top = document.createElement('div');
    top.style.display = 'flex';
    top.style.justifyContent = 'space-between';
    const wl = document.createElement('span');
    wl.className = 'mono';
    wl.style.fontWeight = '700';
    wl.textContent = w.label;
    const wp = document.createElement('span');
    wp.className = 'mono';
    wp.style.color = 'var(--cyan)';
    wp.textContent = `${w.sharePercent}%`;
    top.append(wl, wp);

    const track = document.createElement('div');
    track.className = 'bar-track';
    track.style.marginTop = '6px';
    const fill = document.createElement('div');
    fill.className = `bar-fill ${w.status === 'optimal' ? 'ok' : w.status === 'tight' ? 'warn' : 'err'}`;
    fill.style.width = `${Math.min(100, Math.max(2, w.sharePercent))}%`;
    track.appendChild(fill);

    box.append(top, track);
    winGrid.appendChild(box);
  }
}

function renderSandboxPreview(): void {
  const pattern = byId<HTMLInputElement>('rxPattern').value;
  const flags = byId<HTMLInputElement>('rxFlags').value;
  const replaceHtml = byId<HTMLTextAreaElement>('rxReplace').value;
  const sample = byId<HTMLTextAreaElement>('rxSample').value;

  const result = applyRegexRule(sample, pattern, flags, replaceHtml);
  const matchBadge = byId('rxMatchBadge');
  const auditPill = byId('xssAuditPill');
  const outCode = byId('sanitizedOut');
  const frame = byId<HTMLIFrameElement>('sandboxFrame');

  if (!result.ok) {
    matchBadge.className = 'pill pill-err';
    matchBadge.textContent = result.error ?? 'Regex error';
    outCode.textContent = '';
    frame.srcdoc = '';
    return;
  }

  matchBadge.className = 'pill pill-cyan';
  matchBadge.textContent = `${result.matchCount} match${result.matchCount === 1 ? '' : 'es'}`;

  if (result.removedCount > 0) {
    auditPill.className = 'pill pill-warn';
    auditPill.textContent = `${t('xssBlocked', 'Blocked unsafe vectors')}: ${result.removedCount} (${result.removedReasons.slice(0, 3).join(', ')})`;
  } else {
    auditPill.className = 'pill pill-ok';
    auditPill.textContent = t('xssClean', 'Zero threats detected');
  }

  outCode.textContent = result.sanitizedHtml;
  const srcdoc =
    '<!doctype html><html><head><meta charset="utf-8"><style>' +
    'body{margin:0;padding:14px;background:#0F1117;color:#E5E7EB;font-family:system-ui,-apple-system,sans-serif;font-size:13.5px;line-height:1.6;}' +
    '</style></head><body>' +
    result.sanitizedHtml.replace(/\n/g, '<br>') +
    '</body></html>';
  frame.srcdoc = srcdoc;
}

function bindEditorFields(): void {
  const bindInput = (id: string, setter: (v: string) => void) => {
    byId<HTMLInputElement | HTMLTextAreaElement>(id).addEventListener('input', (e) => {
      setter((e.target as HTMLInputElement | HTMLTextAreaElement).value);
      saveSnapshot(current);
      renderSidebarAndMetrics();
    });
  };

  bindInput('fName', (v) => {
    current.card.data.name = v;
  });
  bindInput('fCreator', (v) => {
    current.card.data.creator = v;
  });
  bindInput('fVersion', (v) => {
    current.card.data.character_version = v;
  });
  bindInput('fTags', (v) => {
    current.card.data.tags = v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  });
  bindInput('fDescription', (v) => {
    current.card.data.description = v;
  });
  bindInput('fPersonality', (v) => {
    current.card.data.personality = v;
  });
  bindInput('fScenario', (v) => {
    current.card.data.scenario = v;
  });
  bindInput('fFirstMes', (v) => {
    current.card.data.first_mes = v;
  });
  bindInput('fMesExample', (v) => {
    current.card.data.mes_example = v;
  });
  bindInput('fSystemPrompt', (v) => {
    current.card.data.system_prompt = v;
  });
  bindInput('fPostHistory', (v) => {
    current.card.data.post_history_instructions = v;
  });
  bindInput('fCreatorNotes', (v) => {
    current.card.data.creator_notes = v;
  });
  bindInput('fAltGreetings', (v) => {
    current.card.data.alternate_greetings = v
      .split(/\n---\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  });
}

async function importFile(file: File): Promise<void> {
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
    syncEditorInputsFromCard();
    renderLorebookTab();
    renderSidebarAndMetrics();
    showToast(`${t('toastImported', 'Loaded card')}: ${parsed.card.data.name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : t('toastError', 'Parse error');
    showToast(`${t('toastError', 'Parse error')}: ${msg}`);
  }
}

async function init(): Promise<void> {
  const initialLocale = detectInitialLocale();
  const langSelect = byId<HTMLSelectElement>('langSelect');
  langSelect.value = initialLocale;

  await setLocale(initialLocale);

  // Sync placeholder for scratchpad
  const scratchInput = byId<HTMLTextAreaElement>('scratchInput');
  scratchInput.placeholder = t('tokScratchPlaceholder', 'Paste text in any language...');
  scratchInput.value = SCRIPT_SAMPLES.map((s) => `[${s.label}] ${s.text}`).join('\n');

  langSelect.addEventListener('change', async () => {
    await setLocale(langSelect.value as SupportedLocale);
    scratchInput.placeholder = t('tokScratchPlaceholder', 'Paste text in any language...');
    renderLorebookTab();
    renderSidebarAndMetrics();
    renderSandboxPreview();
  });

  // Tab navigation + hash support
  document.querySelectorAll<HTMLButtonElement>('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab ?? 'editor';
      switchTab(tab);
      window.location.hash = tab;
    });
  });
  const initialHash = window.location.hash.replace(/^#/, '');
  if (initialHash) switchTab(initialHash);

  // Bind core inputs & Lorebook meta
  bindEditorFields();

  byId<HTMLInputElement>('lbName').addEventListener('input', (e) => {
    if (current.card.data.character_book) {
      current.card.data.character_book.name = (e.target as HTMLInputElement).value;
      saveSnapshot(current);
    }
  });
  byId<HTMLInputElement>('lbScanDepth').addEventListener('input', (e) => {
    if (current.card.data.character_book) {
      current.card.data.character_book.scan_depth = Number((e.target as HTMLInputElement).value) || 0;
      saveSnapshot(current);
    }
  });
  byId<HTMLInputElement>('lbBudget').addEventListener('input', (e) => {
    if (current.card.data.character_book) {
      current.card.data.character_book.token_budget = Number((e.target as HTMLInputElement).value) || 0;
      saveSnapshot(current);
    }
  });

  byId('btnAddLore').addEventListener('click', () => {
    if (!current.card.data.character_book) {
      current.card.data.character_book = { name: 'Worldbook', extensions: {}, entries: [] };
    }
    const entries = current.card.data.character_book.entries;
    const newEntry: CharacterBookEntry = {
      id: entries.length + 1,
      name: `New Entry ${entries.length + 1}`,
      keys: ['keyword'],
      content: 'Describe an artifact, location, faction, or rule in this story world.',
      enabled: true,
      constant: false,
      insertion_order: 100 + entries.length * 10,
      position: 'before_char',
      extensions: {},
    };
    entries.push(newEntry);
    saveSnapshot(current);
    renderLorebookTab();
    renderSidebarAndMetrics();
  });

  // Script sample pills
  const pillsWrap = byId('scriptSamplePills');
  for (const sample of SCRIPT_SAMPLES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm';
    btn.textContent = sample.label;
    btn.addEventListener('click', () => {
      scratchInput.value = sample.text;
      renderScriptScratchpad();
    });
    pillsWrap.appendChild(btn);
  }
  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'btn btn-accent btn-sm';
  allBtn.textContent = 'All 6 Scripts';
  allBtn.addEventListener('click', () => {
    scratchInput.value = SCRIPT_SAMPLES.map((s) => `[${s.label}] ${s.text}`).join('\n');
    renderScriptScratchpad();
  });
  pillsWrap.appendChild(allBtn);
  scratchInput.addEventListener('input', renderScriptScratchpad);

  // Sandbox presets & controls
  const presetWrap = byId('sandboxPresets');
  const applyPreset = (idx: number) => {
    const preset = BUILTIN_STYLE_PRESETS[idx] ?? BUILTIN_STYLE_PRESETS[0]!;
    byId<HTMLInputElement>('rxPattern').value = preset.pattern;
    byId<HTMLInputElement>('rxFlags').value = preset.flags;
    byId<HTMLTextAreaElement>('rxReplace').value = preset.replaceHtml;
    byId<HTMLTextAreaElement>('rxSample').value = preset.sampleInput;
    renderSandboxPreview();
  };

  BUILTIN_STYLE_PRESETS.forEach((preset, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = idx === 0 ? 'btn btn-accent btn-sm' : 'btn btn-sm';
    btn.textContent = preset.name;
    btn.addEventListener('click', () => applyPreset(idx));
    presetWrap.appendChild(btn);
  });

  for (const id of ['rxPattern', 'rxFlags', 'rxReplace', 'rxSample']) {
    byId(id).addEventListener('input', renderSandboxPreview);
  }

  byId('btnTestXss').addEventListener('click', () => {
    const replaceEl = byId<HTMLTextAreaElement>('rxReplace');
    replaceEl.value +=
      '\n<script>window.__xss=1</script><img src="x" onerror="alert(1)"><a href="javascript:alert(2)">probe</a>';
    renderSandboxPreview();
  });

  byId('btnCopyHtml').addEventListener('click', async () => {
    const html = byId('sanitizedOut').textContent ?? '';
    await navigator.clipboard?.writeText(html).catch(() => {});
    showToast(t('toastCopied', 'Copied'));
  });

  byId('btnCopyRule').addEventListener('click', async () => {
    const rule = {
      pattern: byId<HTMLInputElement>('rxPattern').value,
      flags: byId<HTMLInputElement>('rxFlags').value,
      replaceHtml: byId<HTMLTextAreaElement>('rxReplace').value,
    };
    await navigator.clipboard?.writeText(JSON.stringify(rule, null, 2)).catch(() => {});
    showToast(t('toastCopied', 'Copied'));
  });

  // File import / drag-and-drop / cover swap / exports
  const fileInput = byId<HTMLInputElement>('fileInput');
  const coverInput = byId<HTMLInputElement>('coverInput');

  byId('btnImport').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    if (f) void importFile(f);
    fileInput.value = '';
  });

  byId('btnSwapCover').addEventListener('click', () => coverInput.click());
  coverInput.addEventListener('change', async () => {
    const f = coverInput.files?.[0];
    if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (!isPngBuffer(bytes)) {
      showToast(t('toastError', 'PNG file required'));
      return;
    }
    current.portraitDataUrl = bytesToDataUrl(bytes, 'image/png');
    saveSnapshot(current);
    renderSidebarAndMetrics();
    showToast(t('toastImported', 'Updated PNG cover'));
    coverInput.value = '';
  });

  const dropTarget = byId('workspaceDropTarget');
  dropTarget.addEventListener('dragover', (e) => e.preventDefault());
  dropTarget.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) void importFile(f);
  });

  byId('btnDemo').addEventListener('click', () => {
    current = createDefaultSnapshot();
    saveSnapshot(current);
    syncEditorInputsFromCard();
    renderLorebookTab();
    renderSidebarAndMetrics();
    showToast(`${t('toastImported', 'Loaded')}: ${current.card.data.name}`);
  });

  byId('btnExportV2').addEventListener('click', () => {
    const { card: v2 } = convertCard(current.card, 'v2');
    const stem = safeFileStem(v2.data.name);
    triggerDownload(JSON.stringify(v2, null, 2) + '\n', `${stem}-v2.json`, 'application/json');
    showToast(`${t('toastExported', 'Exported')}: ${stem}-v2.json`);
  });

  byId('btnExportV3').addEventListener('click', () => {
    const { card: v3 } = convertCard(current.card, 'v3');
    const stem = safeFileStem(v3.data.name);
    triggerDownload(JSON.stringify(v3, null, 2) + '\n', `${stem}-v3.json`, 'application/json');
    showToast(`${t('toastExported', 'Exported')}: ${stem}-v3.json`);
  });

  byId('btnExportPng').addEventListener('click', () => {
    const baseDataUrl =
      current.portraitDataUrl ??
      createPlaceholderCoverDataUrl(current.card.data.name, current.card.spec === 'chara_card_v3' ? 'V3' : 'V2');
    const baseBytes = dataUrlToBytes(baseDataUrl);
    const outPng = exportCardToPng(baseBytes, current.card, { includeV2Fallback: true });
    const stem = safeFileStem(current.card.data.name);
    triggerDownload(outPng, `${stem}-card.png`, 'image/png');
    showToast(`${t('toastExported', 'Exported')}: ${stem}-card.png`);
  });

  // Initial renders
  syncEditorInputsFromCard();
  renderLorebookTab();
  renderSidebarAndMetrics();
  renderScriptScratchpad();
  applyPreset(0);
}

void init();
