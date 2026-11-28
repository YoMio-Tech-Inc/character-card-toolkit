import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';

import {
  BUILTIN_STYLE_PRESETS,
  analyzeScriptTokens,
  applyRegexRule,
  createCardTemplate,
  createMinimalPng,
  estimateTokens,
  exportCardToPng,
  parseCardBuffer,
  readPngChunks,
  sanitizeHtmlForSandbox,
} from '../src/index.js';

const REPO_ROOT = process.cwd();
const EXT_DIR = resolve(REPO_ROOT, 'extension');
const EXT_DIST = resolve(EXT_DIR, 'dist');
const REQUIRED_LOCALES = ['en', 'zh_TW', 'ja', 'ko', 'th', 'vi'] as const;

// 45 marketing & compliance red-line rules covering all 6 languages
const RED_LINE_RULES: readonly { id: string; pattern: RegExp }[] = [
  // 1-5: Never advertise SFW / brand-safe / family-friendly
  { id: 'RL-01-SFW', pattern: /\bsfw\b/i },
  { id: 'RL-02-BRAND-SAFE', pattern: /brand[\s-]*safe/i },
  { id: 'RL-03-FAMILY-FRIENDLY', pattern: /family[\s-]*friendly/i },
  { id: 'RL-04-JA-ALL-AGES', pattern: /全年齢/ },
  { id: 'RL-05-ZH-HEALTH-SAFE', pattern: /健康安全/ },
  // 6-15: No public age statements in any language
  { id: 'RL-06-AGE-18PLUS', pattern: /18\s*\+/ },
  { id: 'RL-07-AGE-R18', pattern: /\br[\s-]*18\b/i },
  { id: 'RL-08-ADULTS-ONLY', pattern: /\badults?\s+only\b/i },
  { id: 'RL-09-AGED-1X', pattern: /\baged?\s+1[0-9]\b/i },
  { id: 'RL-10-AGE-20PLUS', pattern: /\b20\s*\+/ },
  { id: 'RL-11-JA-ADULT', pattern: /成人向け|アダルト/ },
  { id: 'RL-12-ZH-AGE', pattern: /歲以上|岁以上|成人內容|成人内容/ },
  { id: 'RL-13-TH-AGE', pattern: /ผู้ใหญ่เท่านั้น|อายุ\s*1[0-9]|18\s*ปีขึ้นไป/ },
  { id: 'RL-14-VI-AGE', pattern: /dành cho người lớn|trên\s*18\s*tuổi/i },
  { id: 'RL-15-KO-AGE', pattern: /성인\s*전용|만\s*1[89]세/ },
  // 16-27: No companion / dating / AI girlfriend or boyfriend labels
  { id: 'RL-16-COMPANION', pattern: /\bcompanions?(?:ship)?\b/i },
  { id: 'RL-17-GIRLFRIEND', pattern: /\bgirl[\s_-]*friends?\b/i },
  { id: 'RL-18-BOYFRIEND', pattern: /\bboy[\s_-]*friends?\b/i },
  { id: 'RL-19-DATING', pattern: /\bdating\b/i },
  { id: 'RL-20-MEET-PEOPLE', pattern: /\bmeet\s+new\s+people\b/i },
  { id: 'RL-21-WAIFU-HUSBANDO', pattern: /\b(?:waifu|husbando)\b/i },
  { id: 'RL-22-TH-FAN-AI', pattern: /แฟน\s*AI|AI\s*แฟน|แฟน(?:สาว|หนุ่ม)/i },
  { id: 'RL-23-ZH-ROMANCE-BOT', pattern: /AI\s*[女男]友|伴[侣侶]|虛擬戀人|虚拟恋人/i },
  { id: 'RL-24-JA-ROMANCE-BOT', pattern: /彼氏|コンパニオン|ガールフレンド|ボーイフレンド|AI\s*彼女/i },
  { id: 'RL-25-KO-ROMANCE-BOT', pattern: /여자\s*친구|남자\s*친구|여친|남친|컴패니언/ },
  { id: 'RL-26-VI-ROMANCE-BOT', pattern: /bạn\s+(?:gái|trai)|người\s+yêu\s+(?:ai|ảo)|bạn\s+đồng\s+hành/i },
  { id: 'RL-27-DIGITAL-LOVER', pattern: /\b(?:ai|virtual|digital)\s+(?:lovers?|partners?|wives|husbands?)\b/i },
  // 28-35: No NSFW / uncensored / unfiltered claims
  { id: 'RL-28-NSFW', pattern: /\bnsfw\b/i },
  { id: 'RL-29-UNCENSORED', pattern: /\buncensored\b/i },
  { id: 'RL-30-UNFILTERED', pattern: /\bunfiltered\b|filter[\s-]*free/i },
  { id: 'RL-31-UNRESTRICTED', pattern: /\bunrestricted\b/i },
  { id: 'RL-32-JA-UNFILTERED', pattern: /無修正|無制限|フィルターなし/ },
  { id: 'RL-33-ZH-UNFILTERED', pattern: /无审查|無審查|无过滤|無過濾/ },
  { id: 'RL-34-KO-UNFILTERED', pattern: /검열\s*없|필터링되지\s*않/ },
  { id: 'RL-35-TH-VI-UNFILTERED', pattern: /ไม่กรอง|ไม่มีเซ็นเซอร์|không\s+(?:lọc|kiểm duyệt)/i },
  // 36-41: No missing features (character voice/TTS, unlimited chat)
  { id: 'RL-36-VOICE', pattern: /\bvoices?\b/i },
  { id: 'RL-37-TTS', pattern: /\btts\b|text[\s-]*to[\s-]*speech/i },
  { id: 'RL-38-CJK-TH-VI-VOICE', pattern: /语音|語音|角色聲音|音声|음성|เสียงตัวละคร|giọng\s*nói/i },
  { id: 'RL-39-UNLIMITED', pattern: /\bunlimited\b/i },
  { id: 'RL-40-CJK-UNLIMITED', pattern: /無限聊|无限聊|無制限チャット|무제한/ },
  { id: 'RL-41-TH-VI-UNLIMITED', pattern: /ไม่จำกัด|không\s+giới\s+hạn/i },
  // 42-45: No false creator cash payouts / avatar frames / minors / Thai royal/temple taboos
  { id: 'RL-42-CASH-PAYOUT', pattern: /cash\s*payout|现金分成|現金分成|現金報酬|현금\s*정산|จ่ายเป็นเงินสด|rút\s*tiền\s*mặt/i },
  { id: 'RL-43-AVATAR-FRAME', pattern: /avatar[\s-]*frame|头像框|頭像框/i },
  { id: 'RL-44-MINORS', pattern: /\bminors?\b|\bschoolgirl\b|\bschoolboy\b|未成年/i },
  { id: 'RL-45-TH-SENSITIVE', pattern: /\bwat\s*arun\b|\b112\b/i },
];

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

describe('chrome-extension & core browser modules', () => {
  it('builds extension/dist cleanly with zero node_modules or junk files', () => {
    execFileSync(process.execPath, [join(EXT_DIR, 'scripts', 'build-extension.mjs')], {
      cwd: REPO_ROOT,
      stdio: 'pipe',
    });
    assert.ok(existsSync(join(EXT_DIST, 'manifest.json')));
    assert.ok(existsSync(join(EXT_DIST, 'popup.html')));
    assert.ok(existsSync(join(EXT_DIST, 'workspace.html')));
    assert.ok(existsSync(join(EXT_DIST, 'styles.css')));

    const builtFiles = walkFiles(EXT_DIST);
    assert.ok(builtFiles.length >= 20);
    for (const file of builtFiles) {
      assert.ok(!file.includes('node_modules'), `Unexpected node_modules in dist: ${file}`);
      assert.ok(!file.endsWith('.ts'), `Unexpected .ts source in dist: ${file}`);
      assert.ok(!file.endsWith('.map'), `Unexpected sourcemap in dist: ${file}`);
    }
  });

  it('enforces Manifest V3 minimal permissions (0 permissions, 0 host_permissions) and strict CSP', () => {
    const manifest = JSON.parse(readFileSync(join(EXT_DIST, 'manifest.json'), 'utf8'));
    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.default_locale, 'en');
    assert.deepEqual(manifest.permissions, []);
    assert.equal(manifest.host_permissions, undefined);
    assert.equal(manifest.optional_permissions, undefined);
    assert.equal(manifest.optional_host_permissions, undefined);
    assert.ok(
      typeof manifest.homepage_url === 'string' &&
        manifest.homepage_url.includes('utm_source=chrome_web_store') &&
        manifest.homepage_url.includes('utm_medium=extension'),
    );
    assert.ok(manifest.content_security_policy?.extension_pages?.includes("script-src 'self'"));

    for (const size of ['16', '32', '48', '128']) {
      const rel = manifest.icons[size];
      assert.ok(rel && existsSync(join(EXT_DIST, rel)), `Missing icon ${size}: ${rel}`);
    }
  });

  it('validates 6-language _locales completeness and Chrome Web Store length limits', () => {
    const enCatalog = JSON.parse(
      readFileSync(join(EXT_DIST, '_locales', 'en', 'messages.json'), 'utf8'),
    ) as Record<string, { message: string }>;
    const enKeys = Object.keys(enCatalog).sort();
    assert.ok(enKeys.length >= 80);

    const manifestRaw = readFileSync(join(EXT_DIST, 'manifest.json'), 'utf8');
    const msgRefs = [...manifestRaw.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)].map((m) => m[1]!);
    assert.ok(msgRefs.length >= 4);

    for (const locale of REQUIRED_LOCALES) {
      const file = join(EXT_DIST, '_locales', locale, 'messages.json');
      assert.ok(existsSync(file), `Missing locale file: ${locale}`);
      const catalog = JSON.parse(readFileSync(file, 'utf8')) as Record<string, { message: string }>;
      assert.deepEqual(Object.keys(catalog).sort(), enKeys, `Key parity mismatch in ${locale}`);

      for (const key of enKeys) {
        assert.ok(
          typeof catalog[key]?.message === 'string' && catalog[key]!.message.trim().length > 0,
          `Empty message ${locale}.${key}`,
        );
      }

      for (const ref of msgRefs) {
        assert.ok(catalog[ref]?.message, `Manifest ref __MSG_${ref}__ missing in ${locale}`);
      }

      assert.ok(
        catalog.extName!.message.length <= 75,
        `${locale} extName exceeds 75 chars (${catalog.extName!.message.length})`,
      );
      assert.ok(
        catalog.extShortName!.message.length <= 12,
        `${locale} extShortName exceeds 12 chars (${catalog.extShortName!.message.length})`,
      );
      assert.ok(
        catalog.extDescription!.message.length <= 132,
        `${locale} extDescription exceeds 132 chars (${catalog.extDescription!.message.length})`,
      );
    }
  });

  it('loads compiled browser ES module artifact with zero Node Buffer usage and preserves 6-script UTF-8 PNG round-trip', async () => {
    // Ensure compiled browser JS has zero Buffer.from() calls
    const jsFiles = walkFiles(join(EXT_DIST, 'js')).filter((f) => f.endsWith('.js'));
    assert.ok(jsFiles.length >= 10);
    for (const jf of jsFiles) {
      const content = readFileSync(jf, 'utf8');
      assert.ok(!/\bBuffer\./.test(content), `Browser bundle must not use Node Buffer: ${jf}`);
    }

    const coreUrl = pathToFileURL(join(EXT_DIST, 'js', 'src', 'index.js')).href;
    const browserCore = await import(coreUrl);
    const card = browserCore.createCardTemplate({ spec: 'v2', preset: 'archivist' });
    card.data.name = '萊拉 · ライラ · 라이라 · ไลรา · Lyra Tiếng Việt';
    const pngBytes = browserCore.exportCardToPng(browserCore.createMinimalPng(), card);
    const chunks = browserCore.readPngChunks(pngBytes, true);
    assert.ok(chunks.some((c: { type: string }) => c.type === 'tEXt'));

    const reparsed = browserCore.parseCardBuffer(pngBytes);
    assert.equal(reparsed.card.data.name, card.data.name);

    // Check popup.html and workspace.html security & UTM links
    const popupHtml = readFileSync(join(EXT_DIST, 'popup.html'), 'utf8');
    const wsHtml = readFileSync(join(EXT_DIST, 'workspace.html'), 'utf8');
    for (const html of [popupHtml, wsHtml]) {
      assert.ok(
        html.includes('https://rubii.ai/tools/character-card-converter?utm_source=chrome_web_store&utm_medium=extension'),
      );
      assert.ok(html.includes('https://rubii.ai/?utm_source=chrome_web_store&utm_medium=extension'));
    }
    assert.ok(wsHtml.includes('<iframe id="sandboxFrame" class="sandbox-iframe" sandbox=""'));
  });

  it('estimates tokens across all 6 scripts (EN, ZH-TW, JA, KO, TH, VI) against 8K/16K/24K/32K', () => {
    const samples = [
      'Observatory archive star-map',
      '黃銅觀星台與浮島星圖設定',
      '真鍮と硝子の天文台と星図',
      '황동 천문대와 성도 기록 보관소',
      'หอดูดาวทองเหลืองและแผนที่ดวงดาวโบราณ',
      'Đài thiên văn bằng đồng và mảnh bản đồ sao cổ',
    ];
    for (const s of samples) {
      assert.ok(estimateTokens(s) >= 5, `Expected >= 5 tokens for "${s}"`);
    }

    const breakdown = analyzeScriptTokens(samples.join('\n'));
    assert.equal(breakdown.windows.length, 4);
    assert.deepEqual(
      breakdown.windows.map((w) => w.label),
      ['8K', '16K', '24K', '32K'],
    );
    const byScript = new Map(breakdown.segments.map((seg) => [seg.script, seg]));
    assert.ok((byScript.get('latin')?.characters ?? 0) > 0);
    assert.ok((byScript.get('vietnamese')?.characters ?? 0) > 0);
    assert.ok((byScript.get('cjk')?.characters ?? 0) > 0);
    assert.ok((byScript.get('kana')?.characters ?? 0) > 0);
    assert.ok((byScript.get('hangul')?.characters ?? 0) > 0);
    assert.ok((byScript.get('thai')?.characters ?? 0) > 0);
  });

  it('sanitizes XSS vectors strictly (<script>, on*, javascript:, iframe, svg, unsafe CSS)', () => {
    const hostile = [
      '<div onclick="alert(1)" onmouseover=alert(2) style="color: #fff; background: url(javascript:alert(3)); position: fixed;">Safe Text</div>',
      '<script>window.pwned = true;</script>',
      '<img src="x" onerror="alert(4)">',
      '<a href="java&#x09;script:alert(5)">Click</a>',
      '<iframe srcdoc="<script>alert(6)</script>"></iframe>',
      '<svg onload="alert(7)"><circle r="10"/></svg>',
      '<style>@import url(https://evil.example/a.css);</style>',
    ].join('');

    const clean = sanitizeHtmlForSandbox(hostile);
    assert.ok(clean.removedCount >= 8, `Expected >= 8 removals, got ${clean.removedCount}`);
    assert.ok(clean.html.includes('Safe Text'));
    assert.ok(!/<script/i.test(clean.html));
    assert.ok(!/\bon[a-z]+\s*=/i.test(clean.html));
    assert.ok(!/javascript:/i.test(clean.html));
    assert.ok(!/<iframe/i.test(clean.html));
    assert.ok(!/<svg/i.test(clean.html));
    assert.ok(!/url\(/i.test(clean.html));
    assert.ok(!/position:\s*fixed/i.test(clean.html));

    // Built-in presets must match cleanly with zero removed threats
    for (const preset of BUILTIN_STYLE_PRESETS) {
      const res = applyRegexRule(preset.sampleInput, preset.pattern, preset.flags, preset.replaceHtml);
      assert.equal(res.ok, true, `Preset "${preset.name}" failed: ${res.error}`);
      assert.ok(res.matchCount >= 1, `Preset "${preset.name}" matched 0 times`);
      assert.equal(res.removedCount, 0, `Preset "${preset.name}" triggered sanitizer: ${res.removedReasons.join(',')}`);
    }

    // PNG round-trip via core export directly
    const base = createMinimalPng();
    const out = exportCardToPng(base, createCardTemplate({ spec: 'v3', preset: 'archivist' }));
    assert.ok(readPngChunks(out, true).length >= 3);
    assert.equal(parseCardBuffer(out).version, 'v3');
  });

  it('passes all 45 compliance red-line regex rules with 0 hits across extension, locales, src, and README', () => {
    assert.equal(RED_LINE_RULES.length, 45);

    const targets: string[] = [
      join(REPO_ROOT, 'README.md'),
      ...walkFiles(join(REPO_ROOT, 'src')).filter((f) => f.endsWith('.ts')),
      ...walkFiles(EXT_DIST).filter((f) => /\.(json|html|css|js)$/.test(f)),
    ];

    const hits: string[] = [];
    for (const file of targets) {
      const text = readFileSync(file, 'utf8');
      for (const rule of RED_LINE_RULES) {
        const m = rule.pattern.exec(text);
        if (m) {
          hits.push(`${rule.id} matched "${m[0]}" in ${file}`);
        }
      }
    }

    assert.deepEqual(hits, [], `Red-line violations found:\n${hits.join('\n')}`);
  });
});
