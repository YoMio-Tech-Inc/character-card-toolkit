#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import {
  analyzeTokenBudget,
  convertCard,
  createCardTemplate,
  createMinimalPng,
  exportCardToPng,
  lintCard,
  parseCardBuffer,
  validateCard,
  type TemplatePreset,
} from './index.js';

const VERSION = '1.0.0';

function printHelp(): void {
  console.log(`character-card-toolkit v${VERSION}
Zero-dependency CLI for Character Card V1/V2/V3 JSON & PNG files.

Usage:
  character-card inspect <file.json|file.png> [--json]
  character-card validate <file.json|file.png> [--strict] [--json]
  character-card tokens <file.json|file.png> [--json]
  character-card convert <input> <output> --to <v2|v3> [--png-base <image.png>]
  character-card template [--spec <v2|v3>] [--preset <archivist|blank>] [--name <name>] [--out <file.json|file.png>]

Options:
  --help, -h       Show help
  --version, -v    Show version
  --json           Print machine-readable JSON output
  --strict         Exit non-zero if validation warnings exist
`);
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

function pad(str: string, width: number): string {
  return str.length >= width ? str : str + ' '.repeat(width - str.length);
}

function runInspect(filePath: string, asJson: boolean): number {
  const buf = readFileSync(filePath);
  const parsed = parseCardBuffer(buf);
  const validation = validateCard(parsed.raw);
  const lint = lintCard(parsed.card);
  const budget = analyzeTokenBudget(parsed.card);

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          version: parsed.version,
          sourceFormat: parsed.sourceFormat,
          pngChunkKey: parsed.pngChunkKey,
          name: parsed.card.data.name,
          creator: parsed.card.data.creator,
          tags: parsed.card.data.tags,
          validation,
          lint,
          budget,
        },
        null,
        2,
      ),
    );
    return validation.valid ? 0 : 1;
  }

  console.log(`Card:        ${parsed.card.data.name || '(unnamed)'}`);
  console.log(
    `Spec:        ${parsed.version.toUpperCase()} (${parsed.sourceFormat.toUpperCase()}${parsed.pngChunkKey ? `:${parsed.pngChunkKey}` : ''})`,
  );
  if (parsed.card.data.creator) {
    console.log(`Creator:     ${parsed.card.data.creator}`);
  }
  if (parsed.card.data.tags.length > 0) {
    console.log(`Tags:        ${parsed.card.data.tags.join(', ')}`);
  }
  console.log(
    `Validation:  ${validation.valid ? 'VALID' : 'INVALID'} (${validation.errors.length} errors, ${validation.warnings.length} warnings)`,
  );
  console.log(`Lint Score:  ${lint.score}/100 (${lint.issues.length} findings)`);
  console.log('');
  console.log('Context Window Fit (permanent tokens: ' + budget.permanentTokens + '):');
  console.log('  Window   Permanent%   Remaining History   Est. Turns   Status');
  for (const w of budget.windows) {
    console.log(
      `  ${pad(w.label, 8)} ${pad(w.permanentSharePercent + '%', 12)} ${pad(String(w.remainingForHistoryTokens) + ' tok', 19)} ${pad(String(w.estimatedHistoryTurns), 12)} ${w.status}`,
    );
  }

  if (validation.errors.length > 0 || lint.issues.length > 0) {
    console.log('\nDiagnostics:');
    for (const issue of [...validation.errors, ...validation.warnings, ...lint.issues]) {
      console.log(`  [${issue.severity.toUpperCase()}] ${issue.code} (${issue.field}): ${issue.message}`);
    }
  }

  return validation.valid ? 0 : 1;
}

function runValidate(filePath: string, strict: boolean, asJson: boolean): number {
  const buf = readFileSync(filePath);
  const parsed = parseCardBuffer(buf);
  const validation = validateCard(parsed.raw);
  const lint = lintCard(parsed.card);

  if (asJson) {
    console.log(JSON.stringify({ validation, lint }, null, 2));
  } else {
    console.log(
      `${validation.valid ? 'PASS' : 'FAIL'} ${filePath} (${validation.version.toUpperCase()}) — ${validation.errors.length} error(s), ${validation.warnings.length} warning(s), lint score ${lint.score}/100`,
    );
    for (const issue of [...validation.errors, ...validation.warnings, ...lint.issues]) {
      console.log(`  [${issue.severity.toUpperCase()}] ${issue.code} @ ${issue.field}: ${issue.message}`);
      if (issue.suggestion) {
        console.log(`     -> ${issue.suggestion}`);
      }
    }
  }

  if (!validation.valid) return 1;
  if (strict && (validation.warnings.length > 0 || lint.issues.some((i) => i.severity !== 'info'))) {
    return 1;
  }
  return 0;
}

function runTokens(filePath: string, asJson: boolean): number {
  const buf = readFileSync(filePath);
  const parsed = parseCardBuffer(buf);
  const budget = analyzeTokenBudget(parsed.card);

  if (asJson) {
    console.log(JSON.stringify(budget, null, 2));
    return 0;
  }

  console.log(`Token Budget for "${parsed.card.data.name}" (${parsed.version.toUpperCase()}):`);
  console.log('  Field                       Chars    Est. Tokens   Scope');
  for (const f of budget.fields) {
    console.log(
      `  ${pad(f.field, 27)} ${pad(String(f.characters), 8)} ${pad(String(f.estimatedTokens), 13)} ${f.alwaysInContext ? 'permanent' : 'dynamic'}`,
    );
  }
  console.log(
    `\nTotals: ${budget.totalCharacters} chars | permanent ${budget.permanentTokens} tok | all fields ${budget.totalAllFieldsTokens} tok\n`,
  );
  console.log('  Window   Permanent%   With 1st Mes   Remaining History   Est. Turns   Status');
  for (const w of budget.windows) {
    console.log(
      `  ${pad(w.label, 8)} ${pad(w.permanentSharePercent + '%', 12)} ${pad(String(w.withFirstMessageTokens) + ' tok', 14)} ${pad(String(w.remainingForHistoryTokens) + ' tok', 19)} ${pad(String(w.estimatedHistoryTurns), 12)} ${w.status}`,
    );
  }
  return 0;
}

function runConvert(args: string[]): number {
  const inputPath = args[1];
  const outputPath = args[2];
  const target = getFlagValue(args, '--to') as 'v2' | 'v3' | undefined;
  const pngBasePath = getFlagValue(args, '--png-base');

  if (!inputPath || !outputPath || (target !== 'v2' && target !== 'v3')) {
    console.error('Usage: character-card convert <input> <output> --to <v2|v3> [--png-base <image.png>]');
    return 1;
  }

  const inputBuf = readFileSync(inputPath);
  const parsed = parseCardBuffer(inputBuf);
  const converted =
    target === 'v2' ? convertCard(parsed.raw, 'v2') : convertCard(parsed.raw, 'v3');

  const outExt = extname(outputPath).toLowerCase();
  if (outExt === '.png') {
    const basePng = pngBasePath
      ? readFileSync(pngBasePath)
      : parsed.sourceFormat === 'png'
        ? inputBuf
        : createMinimalPng();
    const outPng = exportCardToPng(basePng, converted.card);
    writeFileSync(outputPath, outPng);
  } else {
    writeFileSync(outputPath, JSON.stringify(converted.card, null, 2) + '\n', 'utf8');
  }

  console.log(
    `Converted ${inputPath} (${converted.fromVersion.toUpperCase()}) -> ${outputPath} (${target.toUpperCase()})`,
  );
  for (const note of converted.notes) {
    console.log(`  Note: ${note}`);
  }
  return 0;
}

function runTemplate(args: string[]): number {
  const spec = (getFlagValue(args, '--spec') ?? 'v2') as 'v2' | 'v3';
  const preset = (getFlagValue(args, '--preset') ?? 'archivist') as TemplatePreset;
  const name = getFlagValue(args, '--name');
  const outPath = getFlagValue(args, '--out');

  if (spec !== 'v2' && spec !== 'v3') {
    console.error('Error: --spec must be "v2" or "v3".');
    return 1;
  }
  if (preset !== 'archivist' && preset !== 'blank') {
    console.error('Error: --preset must be "archivist" or "blank".');
    return 1;
  }

  const card = createCardTemplate({ spec, preset, name });
  if (outPath) {
    if (extname(outPath).toLowerCase() === '.png') {
      writeFileSync(outPath, exportCardToPng(createMinimalPng(), card));
    } else {
      writeFileSync(outPath, JSON.stringify(card, null, 2) + '\n', 'utf8');
    }
    console.log(`Wrote ${spec.toUpperCase()} "${preset}" template to ${outPath}`);
    return 0;
  }

  console.log(JSON.stringify(card, null, 2));
  return 0;
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.length === 0 || hasFlag(args, '--help') || hasFlag(args, '-h')) {
    printHelp();
    process.exit(0);
  }
  if (hasFlag(args, '--version') || hasFlag(args, '-v')) {
    console.log(VERSION);
    process.exit(0);
  }

  const command = args[0];
  const asJson = hasFlag(args, '--json');
  const strict = hasFlag(args, '--strict');

  try {
    let code = 0;
    switch (command) {
      case 'inspect':
        if (!args[1]) throw new Error('Missing <file> argument');
        code = runInspect(args[1], asJson);
        break;
      case 'validate':
        if (!args[1]) throw new Error('Missing <file> argument');
        code = runValidate(args[1], strict, asJson);
        break;
      case 'tokens':
        if (!args[1]) throw new Error('Missing <file> argument');
        code = runTokens(args[1], asJson);
        break;
      case 'convert':
        code = runConvert(args);
        break;
      case 'template':
        code = runTemplate(args);
        break;
      default:
        console.error(`Unknown command: ${command}`);
        printHelp();
        code = 1;
    }
    process.exit(code);
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

main();
