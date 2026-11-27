import { detectCardVersion, parseCardJson } from './parser.js';
import { analyzeTokenBudget } from './tokens.js';
import type {
  CharacterCardV2,
  CharacterCardV3,
  DiagnosticIssue,
  LintReport,
  ValidationReport,
} from './types.js';

const STOPWORD_KEYS = new Set([
  'a',
  'an',
  'the',
  'is',
  'are',
  'was',
  'were',
  'to',
  'of',
  'in',
  'on',
  'at',
  'for',
  'and',
  'or',
  'it',
  'he',
  'she',
  'you',
  'i',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate raw JSON or a parsed Character Card V1/V2/V3 object for schema compliance,
 * data types, Lorebook integrity, and regex validity.
 */
export function validateCard(rawInput: string | unknown): ValidationReport {
  const errors: DiagnosticIssue[] = [];
  const warnings: DiagnosticIssue[] = [];
  const infos: DiagnosticIssue[] = [];

  let raw: unknown;
  if (typeof rawInput === 'string') {
    try {
      raw = JSON.parse(rawInput);
    } catch (err) {
      errors.push({
        code: 'INVALID_JSON',
        severity: 'error',
        field: '$',
        message: `Failed to parse JSON: ${err instanceof Error ? err.message : String(err)}`,
      });
      return { valid: false, version: 'unknown', errors, warnings, infos };
    }
  } else {
    raw = rawInput;
  }

  if (!isRecord(raw)) {
    errors.push({
      code: 'ROOT_NOT_OBJECT',
      severity: 'error',
      field: '$',
      message: 'Character card root must be a JSON object.',
    });
    return { valid: false, version: 'unknown', errors, warnings, infos };
  }

  const version = detectCardVersion(raw);
  if (version === 'unknown') {
    errors.push({
      code: 'UNKNOWN_SPEC',
      severity: 'error',
      field: 'spec',
      message: 'Unrecognized card format. Expected spec "chara_card_v2", "chara_card_v3", or V1 root fields.',
      suggestion: 'Wrap character fields in { "spec": "chara_card_v2", "spec_version": "2.0", "data": { ... } }.',
    });
    return { valid: false, version, errors, warnings, infos };
  }

  if (version === 'v1') {
    warnings.push({
      code: 'LEGACY_V1_SCHEMA',
      severity: 'warning',
      field: 'spec',
      message: 'Legacy Character Card V1 detected. Upgrade to V2 or V3 for tags, Lorebook, and alternate greetings.',
      suggestion: 'Run `character-card convert input.json output.json --to v2`.',
    });
  }

  if (version === 'v2' && raw.spec_version !== '2.0') {
    warnings.push({
      code: 'SPEC_VERSION_MISMATCH',
      severity: 'warning',
      field: 'spec_version',
      message: `Expected spec_version "2.0" for chara_card_v2, found ${JSON.stringify(raw.spec_version)}.`,
    });
  }

  if (version === 'v3' && raw.spec_version !== '3.0') {
    warnings.push({
      code: 'SPEC_VERSION_MISMATCH',
      severity: 'warning',
      field: 'spec_version',
      message: `Expected spec_version "3.0" for chara_card_v3, found ${JSON.stringify(raw.spec_version)}.`,
    });
  }

  const data = version === 'v1' ? raw : (raw.data as Record<string, unknown>);

  // Required string fields
  if (typeof data.name !== 'string' || data.name.trim().length === 0) {
    errors.push({
      code: 'MISSING_NAME',
      severity: 'error',
      field: 'data.name',
      message: 'Character "name" is required and must be a non-empty string.',
    });
  }

  if (typeof data.description !== 'string' || data.description.trim().length === 0) {
    errors.push({
      code: 'MISSING_DESCRIPTION',
      severity: 'error',
      field: 'data.description',
      message: 'Character "description" is required and should not be empty.',
    });
  }

  if (typeof data.first_mes !== 'string' || data.first_mes.trim().length === 0) {
    warnings.push({
      code: 'EMPTY_FIRST_MES',
      severity: 'warning',
      field: 'data.first_mes',
      message: 'Opening greeting "first_mes" is empty. Most platforms rely on first_mes to establish voice and scene.',
    });
  }

  // Type validation for optional V2/V3 fields
  const stringFields = [
    'personality',
    'scenario',
    'mes_example',
    'creator_notes',
    'system_prompt',
    'post_history_instructions',
    'creator',
    'character_version',
  ] as const;

  for (const field of stringFields) {
    if (data[field] !== undefined && typeof data[field] !== 'string') {
      errors.push({
        code: 'INVALID_FIELD_TYPE',
        severity: 'error',
        field: `data.${field}`,
        message: `Field "${field}" must be a string.`,
      });
    }
  }

  for (const arrField of ['alternate_greetings', 'tags', 'group_only_greetings'] as const) {
    const val = data[arrField];
    if (val !== undefined) {
      if (!Array.isArray(val) || !val.every((item) => typeof item === 'string')) {
        errors.push({
          code: 'INVALID_ARRAY_TYPE',
          severity: 'error',
          field: `data.${arrField}`,
          message: `Field "${arrField}" must be an array of strings.`,
        });
      }
    }
  }

  if (data.extensions !== undefined && !isRecord(data.extensions)) {
    errors.push({
      code: 'INVALID_EXTENSIONS',
      severity: 'error',
      field: 'data.extensions',
      message: 'Field "extensions" must be a JSON object.',
    });
  }

  // Validate Character Book / Lorebook
  if (data.character_book !== undefined) {
    if (!isRecord(data.character_book)) {
      errors.push({
        code: 'INVALID_CHARACTER_BOOK',
        severity: 'error',
        field: 'data.character_book',
        message: '"character_book" must be an object.',
      });
    } else if (!Array.isArray(data.character_book.entries)) {
      errors.push({
        code: 'INVALID_LOREBOOK_ENTRIES',
        severity: 'error',
        field: 'data.character_book.entries',
        message: '"character_book.entries" must be an array.',
      });
    } else {
      const seenIds = new Set<string>();
      data.character_book.entries.forEach((entry, index) => {
        const prefix = `data.character_book.entries[${index}]`;
        if (!isRecord(entry)) {
          errors.push({
            code: 'INVALID_LOREBOOK_ENTRY',
            severity: 'error',
            field: prefix,
            message: 'Lorebook entry must be an object.',
          });
          return;
        }

        if (entry.id !== undefined) {
          const idStr = String(entry.id);
          if (seenIds.has(idStr)) {
            warnings.push({
              code: 'DUPLICATE_LOREBOOK_ID',
              severity: 'warning',
              field: `${prefix}.id`,
              message: `Duplicate Lorebook entry id "${idStr}".`,
            });
          }
          seenIds.add(idStr);
        }

        const isConstant = entry.constant === true;
        const isEnabled = entry.enabled !== false;

        if (!Array.isArray(entry.keys) || !entry.keys.every((k) => typeof k === 'string')) {
          errors.push({
            code: 'INVALID_LOREBOOK_KEYS',
            severity: 'error',
            field: `${prefix}.keys`,
            message: 'Lorebook entry "keys" must be an array of strings.',
          });
        } else if (isEnabled && !isConstant && entry.keys.filter((k) => k.trim().length > 0).length === 0) {
          warnings.push({
            code: 'LOREBOOK_NO_TRIGGER_KEYS',
            severity: 'warning',
            field: `${prefix}.keys`,
            message: 'Enabled non-constant Lorebook entry has no trigger keys and will never activate.',
            suggestion: 'Add specific keyword triggers or set "constant": true.',
          });
        }

        if (typeof entry.content !== 'string' || entry.content.trim().length === 0) {
          warnings.push({
            code: 'EMPTY_LOREBOOK_CONTENT',
            severity: 'warning',
            field: `${prefix}.content`,
            message: 'Lorebook entry has empty content.',
          });
        }

        if (entry.use_regex === true && Array.isArray(entry.keys)) {
          for (const key of entry.keys) {
            if (typeof key !== 'string') continue;
            try {
              const regexMatch = key.match(/^\/(.+)\/([gimsuy]*)$/);
              if (regexMatch) {
                new RegExp(regexMatch[1]!, regexMatch[2]);
              } else {
                new RegExp(key);
              }
            } catch (err) {
              errors.push({
                code: 'INVALID_LOREBOOK_REGEX',
                severity: 'error',
                field: `${prefix}.keys`,
                message: `Invalid regex key "${key}": ${err instanceof Error ? err.message : String(err)}`,
              });
            }
          }
        }
      });
    }
  }

  return {
    valid: errors.length === 0,
    version,
    errors,
    warnings,
    infos,
  };
}

/**
 * Lint a normalized V2/V3 character card for common roleplay authoring pitfalls,
 * macro mistakes, token bloat, and Lorebook anti-patterns.
 */
export function lintCard(cardOrRaw: CharacterCardV2 | CharacterCardV3 | unknown): LintReport {
  const card =
    isRecord(cardOrRaw) &&
    (cardOrRaw.spec === 'chara_card_v2' || cardOrRaw.spec === 'chara_card_v3') &&
    isRecord(cardOrRaw.data)
      ? (cardOrRaw as unknown as CharacterCardV2 | CharacterCardV3)
      : parseCardJson(cardOrRaw).card;

  const data = card.data;
  const issues: DiagnosticIssue[] = [];

  const textFields: Array<[string, string]> = [
    ['data.description', data.description],
    ['data.personality', data.personality],
    ['data.scenario', data.scenario],
    ['data.first_mes', data.first_mes],
    ['data.mes_example', data.mes_example],
    ['data.system_prompt', data.system_prompt],
    ['data.post_history_instructions', data.post_history_instructions],
  ];

  // 1. Check macro syntax errors ({char}, {{Char}}, {{ user }}, unclosed {{)
  for (const [field, text] of textFields) {
    if (!text) continue;

    if (/(?<!\{)\{(?:char|user)\}(?!\})/i.test(text)) {
      issues.push({
        code: 'SINGLE_BRACE_MACRO',
        severity: 'warning',
        field,
        message: 'Found single-brace `{char}` or `{user}` macro.',
        suggestion: 'Use standard double-brace macros `{{char}}` and `{{user}}`.',
      });
    }

    if (/\{\{\s+(?:char|user)\s*\}\}|\{\{(?:char|user)\s+\}\}/i.test(text)) {
      issues.push({
        code: 'SPACED_MACRO',
        severity: 'warning',
        field,
        message: 'Found whitespace inside `{{ char }}` or `{{ user }}` macro.',
        suggestion: 'Remove inner spaces so all platforms substitute `{{char}}` / `{{user}}` reliably.',
      });
    }

    if (/\{\{(?:Char|CHAR|User|USER)\}\}/.test(text)) {
      issues.push({
        code: 'MACRO_CASING',
        severity: 'info',
        field,
        message: 'Non-lowercase macro casing (`{{Char}}` / `{{User}}`) detected.',
        suggestion: 'Prefer lowercase `{{char}}` and `{{user}}` for strictest cross-platform compatibility.',
      });
    }

    const openCount = (text.match(/\{\{/g) ?? []).length;
    const closeCount = (text.match(/\}\}/g) ?? []).length;
    if (openCount !== closeCount) {
      issues.push({
        code: 'UNBALANCED_MACRO_BRACES',
        severity: 'error',
        field,
        message: `Unbalanced macro braces: ${openCount} "{{" vs ${closeCount} "}}".`,
        suggestion: 'Close every `{{...}}` placeholder cleanly.',
      });
    }
  }

  // 2. Check mes_example `<START>` formatting
  if (data.mes_example.trim().length > 0 && !data.mes_example.includes('<START>')) {
    issues.push({
      code: 'MISSING_EXAMPLE_START_TAG',
      severity: 'warning',
      field: 'data.mes_example',
      message: '"mes_example" has dialogue examples without `<START>` block delimiters.',
      suggestion: 'Prefix each example exchange with `<START>` on its own line so platforms parse example turns cleanly.',
    });
  }

  // 3. Check first_mes speaking for {{user}} (god-moding)
  if (
    /\n\s*\{\{user\}\}\s*:/i.test(data.first_mes) ||
    /(?:^|\n)\s*you\s+(?:say|reply|nod|walk|decide|tell)\b/i.test(data.first_mes)
  ) {
    issues.push({
      code: 'FIRST_MES_USER_ACTION',
      severity: 'warning',
      field: 'data.first_mes',
      message: 'Opening message appears to narrate dialogue or actions for `{{user}}`.',
      suggestion: 'End the opening scene on a hook directed at `{{user}}` without dictating their reaction.',
    });
  }

  // 4. Check accidental code-fence wrapping around description
  if (/^\s*```[\s\S]*```\s*$/.test(data.description.trim())) {
    issues.push({
      code: 'WRAPPED_CODE_FENCE',
      severity: 'warning',
      field: 'data.description',
      message: 'Entire description is wrapped in a Markdown code fence (```).',
      suggestion: 'Remove outer triple backticks so models treat the text as active character instructions rather than quoted code.',
    });
  }

  // 5. Token budget health check
  const budget = analyzeTokenBudget(card);
  const fit8k = budget.windows.find((w) => w.windowTokens === 8192);
  if (fit8k && fit8k.permanentSharePercent > 30) {
    issues.push({
      code: 'HIGH_PERMANENT_TOKENS',
      severity: 'warning',
      field: 'data.description',
      message: `Permanent card tokens (${budget.permanentTokens}) consume ${fit8k.permanentSharePercent}% of an 8K context window.`,
      suggestion: 'Move secondary world lore into keyword-triggered Lorebook entries or a session Memo to preserve dialogue memory.',
    });
  }

  // 6. Lorebook stopword / overly broad keys
  if (data.character_book?.entries) {
    data.character_book.entries.forEach((entry, idx) => {
      if (!entry.enabled || entry.constant) return;
      const broadKeys = entry.keys.filter((k) => {
        const cleaned = k.trim().toLowerCase();
        return cleaned.length > 0 && (cleaned.length <= 2 || STOPWORD_KEYS.has(cleaned));
      });
      if (broadKeys.length > 0) {
        issues.push({
          code: 'BROAD_LOREBOOK_KEY',
          severity: 'warning',
          field: `data.character_book.entries[${idx}].keys`,
          message: `Overly broad Lorebook trigger key(s): ${broadKeys.map((k) => `"${k}"`).join(', ')}.`,
          suggestion: 'Use distinctive proper nouns or phrases (3+ characters) to avoid triggering on every turn.',
        });
      }
    });
  }

  // 7. Discoverability metadata
  if (!data.tags || data.tags.length === 0) {
    issues.push({
      code: 'MISSING_TAGS',
      severity: 'info',
      field: 'data.tags',
      message: 'No tags specified. Adding 3–6 genre/tone tags improves discovery across character platforms.',
    });
  }

  let penalty = 0;
  for (const issue of issues) {
    if (issue.severity === 'error') penalty += 25;
    else if (issue.severity === 'warning') penalty += 10;
    else penalty += 3;
  }

  return {
    score: Math.max(0, 100 - penalty),
    issues,
  };
}
