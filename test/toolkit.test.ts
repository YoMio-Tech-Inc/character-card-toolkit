import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';

import {
  analyzeTokenBudget,
  convertCard,
  createCardTemplate,
  createMinimalPng,
  detectCardVersion,
  embedCardPayloadsInPng,
  estimateTokens,
  exportCardToPng,
  extractCardPayloadsFromPng,
  lintCard,
  parseCardBuffer,
  parseCardJson,
  readPngChunks,
  validateCard,
  type CharacterCardV1,
} from '../src/index.js';

describe('character-card-toolkit', () => {
  describe('templates & validation', () => {
    it('built-in archivist V2 and V3 templates pass strict validation and lint cleanly', () => {
      const v2 = createCardTemplate({ spec: 'v2', preset: 'archivist' });
      const v3 = createCardTemplate({ spec: 'v3', preset: 'archivist' });

      const v2Report = validateCard(v2);
      assert.equal(v2Report.valid, true);
      assert.equal(v2Report.version, 'v2');
      assert.equal(v2Report.errors.length, 0);
      assert.equal(v2Report.warnings.length, 0);

      const v2Lint = lintCard(v2);
      assert.equal(v2Lint.score, 100);
      assert.equal(v2Lint.issues.length, 0);

      const v3Report = validateCard(v3);
      assert.equal(v3Report.valid, true);
      assert.equal(v3Report.version, 'v3');
      assert.equal(v3Report.errors.length, 0);
      assert.equal(v3Report.warnings.length, 0);
    });

    it('detects missing required fields and invalid Lorebook regex', () => {
      const broken = {
        spec: 'chara_card_v2',
        spec_version: '2.0',
        data: {
          name: '',
          description: '',
          first_mes: '',
          tags: 'not-an-array',
          character_book: {
            entries: [
              {
                keys: ['[unclosed-regex'],
                content: 'Lore text',
                enabled: true,
                use_regex: true,
                insertion_order: 10,
                extensions: {},
              },
            ],
            extensions: {},
          },
        },
      };

      const report = validateCard(broken);
      assert.equal(report.valid, false);
      const codes = report.errors.map((e) => e.code);
      assert.ok(codes.includes('MISSING_NAME'));
      assert.ok(codes.includes('MISSING_DESCRIPTION'));
      assert.ok(codes.includes('INVALID_ARRAY_TYPE'));
      assert.ok(codes.includes('INVALID_LOREBOOK_REGEX'));
    });
  });

  describe('PNG tEXt metadata round-trip', () => {
    it('embeds and extracts V2 (chara) and V3 (ccv3) cards with valid CRC-32', () => {
      const basePng = createMinimalPng();
      const v3Card = createCardTemplate({ spec: 'v3', preset: 'archivist' });

      const exportedPng = exportCardToPng(basePng, v3Card, { includeV2Fallback: true });
      // Verify every chunk CRC strictly
      const chunks = readPngChunks(exportedPng, true);
      assert.ok(chunks.some((c) => c.type === 'IHDR'));
      assert.ok(chunks.some((c) => c.type === 'IEND'));

      const payloads = extractCardPayloadsFromPng(exportedPng);
      assert.ok(payloads.ccv3, 'should contain ccv3 chunk');
      assert.ok(payloads.chara, 'should contain backward-compatible chara chunk');

      const parsedV3 = parseCardBuffer(exportedPng);
      assert.equal(parsedV3.sourceFormat, 'png');
      assert.equal(parsedV3.pngChunkKey, 'ccv3');
      assert.equal(parsedV3.version, 'v3');
      assert.equal(parsedV3.card.data.name, 'Lyra Vance');

      const parsedV2 = parseCardBuffer(exportedPng, { preferV2: true });
      assert.equal(parsedV2.pngChunkKey, 'chara');
      assert.equal(parsedV2.version, 'v2');
      assert.equal(parsedV2.card.data.name, 'Lyra Vance');
    });

    it('replaces existing chara chunks without duplicating them', () => {
      const basePng = createMinimalPng();
      const png1 = embedCardPayloadsInPng(basePng, { charaJson: '{"name":"First"}' });
      const png2 = embedCardPayloadsInPng(png1, { charaJson: '{"name":"Second"}' });

      const textChunks = readPngChunks(png2, true).filter((c) => c.type === 'tEXt');
      assert.equal(textChunks.length, 1);
      const extracted = extractCardPayloadsFromPng(png2);
      assert.equal(extracted.chara, '{"name":"Second"}');
    });

    it('rejects non-PNG buffers cleanly when reading PNG chunks', () => {
      assert.throws(() => readPngChunks(Buffer.from('not a png')), /Invalid PNG signature/);
    });
  });

  describe('V1 / V2 / V3 conversions', () => {
    it('upgrades V1 -> V2 -> V3 and downgrades V3 -> V2 with notes', () => {
      const v1: CharacterCardV1 = {
        name: 'Kael',
        description: '{{char}} is a lighthouse keeper on a storm-wracked cape.',
        personality: 'Steady, observant',
        scenario: 'A signal flare rises over the rocky shoals.',
        first_mes: '*{{char}} steadies the brass lens and checks the harbor log.*',
        mes_example: '<START>\n{{user}}: Anyone out there?\n{{char}}: "A brigantine drifting too close to the reef."',
      };

      assert.equal(detectCardVersion(v1), 'v1');
      const toV2 = convertCard(v1, 'v2');
      assert.equal(toV2.card.spec, 'chara_card_v2');
      assert.equal(toV2.card.data.name, 'Kael');

      const toV3 = convertCard(toV2.card, 'v3');
      assert.equal(toV3.card.spec, 'chara_card_v3');
      assert.ok(typeof toV3.card.data.creation_date === 'number');
      toV3.card.data.nickname = 'Keeper Kael';

      const backToV2 = convertCard(toV3.card, 'v2');
      assert.equal(backToV2.card.spec, 'chara_card_v2');
      assert.ok(backToV2.notes.some((n) => n.includes('nickname')));
    });
  });

  describe('token estimation & context window budgeting', () => {
    it('estimates English, CJK, and Thai scripts deterministically', () => {
      assert.equal(estimateTokens(''), 0);
      const en = estimateTokens('Hello world, this is a character card description.');
      assert.ok(en >= 8 && en <= 20, `expected reasonable EN estimate, got ${en}`);

      const cjk = estimateTokens('这是一段中文角色设定描述文本');
      assert.ok(cjk >= 14 && cjk <= 25, `expected reasonable CJK estimate, got ${cjk}`);

      const th = estimateTokens('ตัวละครนี้เป็นนักสำรวจแผนที่โบราณ');
      assert.ok(th >= 15 && th <= 40, `expected reasonable TH estimate, got ${th}`);
    });

    it('computes 8K / 16K / 24K / 32K fit metrics', () => {
      const card = createCardTemplate({ spec: 'v2', preset: 'archivist' });
      const report = analyzeTokenBudget(card);
      assert.equal(report.windows.length, 4);
      assert.deepEqual(
        report.windows.map((w) => w.label),
        ['8K', '16K', '24K', '32K'],
      );
      assert.equal(report.windows[0]!.status, 'optimal');
      assert.ok(report.permanentTokens > 50);
      assert.ok(report.lorebookTriggeredTokens > 20);
    });
  });

  describe('linter diagnostics', () => {
    it('flags macro mistakes, missing <START>, user god-moding, and broad Lorebook keys', () => {
      const messy = createCardTemplate({ spec: 'v2', preset: 'blank' });
      messy.data.description = '```\n{char} speaks with {{ user }} and has {{unclosed\n```';
      messy.data.mes_example = '{{user}}: Hi\n{{char}}: Hello';
      messy.data.first_mes = 'Hello there!\n{{user}}: I nod and follow you.';
      messy.data.character_book = {
        extensions: {},
        entries: [
          {
            keys: ['the', 'a'],
            content: 'Always triggers accidentally',
            enabled: true,
            insertion_order: 10,
            extensions: {},
          },
        ],
      };

      const lint = lintCard(messy);
      const codes = lint.issues.map((i) => i.code);
      assert.ok(codes.includes('SINGLE_BRACE_MACRO'));
      assert.ok(codes.includes('SPACED_MACRO'));
      assert.ok(codes.includes('UNBALANCED_MACRO_BRACES'));
      assert.ok(codes.includes('WRAPPED_CODE_FENCE'));
      assert.ok(codes.includes('MISSING_EXAMPLE_START_TAG'));
      assert.ok(codes.includes('FIRST_MES_USER_ACTION'));
      assert.ok(codes.includes('BROAD_LOREBOOK_KEY'));
      assert.ok(lint.score < 50);
    });
  });

  describe('CLI end-to-end', () => {
    it('runs template, validate, convert (JSON -> PNG -> JSON), and inspect', () => {
      const dir = mkdtempSync(join(tmpdir(), 'cct-cli-test-'));
      const cliPath = resolve(process.cwd(), 'dist/cli.js');
      try {
        const jsonPath = join(dir, 'lyra.json');
        const pngPath = join(dir, 'lyra.png');
        const v3Path = join(dir, 'lyra-v3.json');

        execFileSync(process.execPath, [cliPath, 'template', '--spec', 'v2', '--out', jsonPath]);
        execFileSync(process.execPath, [cliPath, 'validate', jsonPath, '--strict']);
        execFileSync(process.execPath, [cliPath, 'convert', jsonPath, pngPath, '--to', 'v3']);
        execFileSync(process.execPath, [cliPath, 'convert', pngPath, v3Path, '--to', 'v3']);

        const inspectOut = execFileSync(process.execPath, [cliPath, 'inspect', pngPath, '--json'], {
          encoding: 'utf8',
        });
        const inspected = JSON.parse(inspectOut);
        assert.equal(inspected.version, 'v3');
        assert.equal(inspected.sourceFormat, 'png');
        assert.equal(inspected.validation.valid, true);

        const reparsed = parseCardJson(readFileSync(v3Path, 'utf8'));
        assert.equal(reparsed.version, 'v3');
        assert.equal(reparsed.card.data.name, 'Lyra Vance');

        // Verify broken file fails validate with exit code 1
        const badPath = join(dir, 'bad.json');
        writeFileSync(badPath, JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data: { name: '' } }));
        assert.throws(() => execFileSync(process.execPath, [cliPath, 'validate', badPath]));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});
