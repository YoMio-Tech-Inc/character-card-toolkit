import type {
  CharacterCardV2,
  CharacterCardV3,
  ContextWindowFit,
  FieldTokenMetrics,
  TokenBudgetReport,
} from './types.js';

export const DEFAULT_CONTEXT_WINDOWS = [8192, 16384, 24576, 32768] as const;

export interface TokenBudgetOptions {
  /** Context windows (in tokens) to evaluate. Defaults to 8K, 16K, 24K, 32K. */
  windows?: readonly number[];
  /** Tokens reserved for model completion per turn. Default: 512. */
  reservedOutputTokens?: number;
  /** Average tokens per dialogue turn (user + assistant). Default: 250. */
  avgTokensPerTurn?: number;
}

export interface ScriptSegmentMetrics {
  script: 'latin' | 'vietnamese' | 'cjk' | 'kana' | 'hangul' | 'thai' | 'symbols';
  characters: number;
  estimatedTokens: number;
}

export interface ScriptWindowShare {
  windowTokens: number;
  label: string;
  sharePercent: number;
  remainingTokens: number;
  status: 'optimal' | 'tight' | 'overloaded';
}

export interface ScriptTokenBreakdown {
  totalCharacters: number;
  totalTokens: number;
  segments: ScriptSegmentMetrics[];
  windows: ScriptWindowShare[];
}

const VIETNAMESE_CHAR_RE = /[\u0102\u0103\u0110\u0111\u0128\u0129\u0168\u0169\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9]/;
const LATIN_WORD_RE = /^[A-Za-z0-9_'\u00c0-\u024f\u0400-\u04ff\u1e00-\u1eff]+$/;

/**
 * Deterministic, zero-dependency multi-script token estimator.
 *
 * Calibrated for planning against modern BPE tokenizers (cl100k_base / o200k_base):
 * - CJK ideographs, Japanese Kana, and Korean Hangul average ~1.2–1.6 tokens/char
 *   (counted conservatively at ~1.25 tokens/char for planning).
 * - Thai and Southeast Asian scripts without spaces average ~0.75 tokens/char.
 * - Vietnamese diacritic words average ~1.35 tokens per syllable/word.
 * - English/Latin alphanumeric words average ~1.2 tokens per word (~4 chars/token).
 * - Punctuation, symbols, and markdown syntax count toward structural tokens.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;

  let tokens = 0;

  // Count CJK ideographs, Japanese Kana, and Korean Hangul characters
  const cjkMatches = trimmed.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  tokens += cjkCount * 1.25;

  // Count Thai / Lao / Khmer / Myanmar characters
  const seaMatches = trimmed.match(/[\u0e00-\u0e7f\u0e80-\u0eff\u1000-\u109f\u1780-\u17ff]/g);
  const seaCount = seaMatches ? seaMatches.length : 0;
  tokens += seaCount * 0.75;

  // Strip already-counted CJK & SEA characters to estimate Latin / Vietnamese / other tokens
  const remainder = trimmed.replace(
    /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\u0e00-\u0e7f\u0e80-\u0eff\u1000-\u109f\u1780-\u17ff]/g,
    ' ',
  );

  const segments = remainder.match(/[A-Za-z0-9_'\u00c0-\u024f\u0400-\u04ff\u1e00-\u1eff]+|[^\s]/g);
  if (segments) {
    for (const seg of segments) {
      if (LATIN_WORD_RE.test(seg)) {
        if (VIETNAMESE_CHAR_RE.test(seg)) {
          tokens += seg.length <= 4 ? 1.35 : Math.ceil(seg.length / 3);
        } else {
          tokens += seg.length <= 5 ? 1 : Math.ceil(seg.length / 4);
        }
      } else {
        tokens += 0.7;
      }
    }
  }

  // Newlines add slight formatting token overhead
  const newlineCount = (trimmed.match(/\n/g) ?? []).length;
  tokens += newlineCount * 0.35;

  return Math.max(1, Math.ceil(tokens));
}

function formatWindowLabel(windowTokens: number): string {
  if (windowTokens % 1024 === 0) {
    return `${windowTokens / 1024}K`;
  }
  return `${windowTokens}`;
}

/**
 * Analyze multi-script distribution (English/Latin, Vietnamese, CJK/Han, Japanese Kana,
 * Korean Hangul, Thai) and context window share across 8K / 16K / 24K / 32K.
 */
export function analyzeScriptTokens(
  text: string,
  windows: readonly number[] = DEFAULT_CONTEXT_WINDOWS,
): ScriptTokenBreakdown {
  const trimmed = text.trim();
  const cjkChars = (trimmed.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) ?? []).length;
  const kanaChars = (trimmed.match(/[\u3040-\u30ff]/g) ?? []).length;
  const hangulChars = (trimmed.match(/[\uac00-\ud7af]/g) ?? []).length;
  const thaiChars = (trimmed.match(/[\u0e00-\u0e7f]/g) ?? []).length;

  const remainder = trimmed.replace(
    /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\u0e00-\u0e7f]/g,
    ' ',
  );

  let latinChars = 0;
  let latinTok = 0;
  let vietChars = 0;
  let vietTok = 0;
  let symChars = 0;
  let symTok = 0;

  const matches = remainder.match(/[A-Za-z0-9_'\u00c0-\u024f\u0400-\u04ff\u1e00-\u1eff]+|[^\s]/g) ?? [];
  for (const seg of matches) {
    if (LATIN_WORD_RE.test(seg)) {
      if (VIETNAMESE_CHAR_RE.test(seg)) {
        vietChars += seg.length;
        vietTok += seg.length <= 4 ? 1.35 : Math.ceil(seg.length / 3);
      } else {
        latinChars += seg.length;
        latinTok += seg.length <= 5 ? 1 : Math.ceil(seg.length / 4);
      }
    } else {
      symChars += seg.length;
      symTok += 0.7;
    }
  }

  const totalTokens = estimateTokens(text);
  const segments: ScriptSegmentMetrics[] = [
    { script: 'latin', characters: latinChars, estimatedTokens: Math.ceil(latinTok) },
    { script: 'vietnamese', characters: vietChars, estimatedTokens: Math.ceil(vietTok) },
    { script: 'cjk', characters: cjkChars, estimatedTokens: Math.ceil(cjkChars * 1.25) },
    { script: 'kana', characters: kanaChars, estimatedTokens: Math.ceil(kanaChars * 1.25) },
    { script: 'hangul', characters: hangulChars, estimatedTokens: Math.ceil(hangulChars * 1.25) },
    { script: 'thai', characters: thaiChars, estimatedTokens: Math.ceil(thaiChars * 0.75) },
    { script: 'symbols', characters: symChars, estimatedTokens: Math.ceil(symTok) },
  ];

  const windowShares: ScriptWindowShare[] = windows.map((windowTokens) => {
    const sharePercent = Number(((totalTokens / windowTokens) * 100).toFixed(1));
    const remainingTokens = Math.max(0, windowTokens - totalTokens);
    let status: ScriptWindowShare['status'];
    if (sharePercent <= 25) status = 'optimal';
    else if (sharePercent <= 45) status = 'tight';
    else status = 'overloaded';

    return {
      windowTokens,
      label: formatWindowLabel(windowTokens),
      sharePercent,
      remainingTokens,
      status,
    };
  });

  return {
    totalCharacters: text.length,
    totalTokens,
    segments,
    windows: windowShares,
  };
}

/**
 * Analyze character count and estimated token budget across all fields of a V2/V3 card,
 * comparing against standard 8K / 16K / 24K / 32K context windows.
 */
export function analyzeTokenBudget(
  card: CharacterCardV2 | CharacterCardV3,
  options: TokenBudgetOptions = {},
): TokenBudgetReport {
  const data = card.data;
  const windows = options.windows ?? DEFAULT_CONTEXT_WINDOWS;
  const reservedOutputTokens = options.reservedOutputTokens ?? 512;
  const avgTokensPerTurn = Math.max(50, options.avgTokensPerTurn ?? 250);

  const fields: FieldTokenMetrics[] = [
    {
      field: 'name',
      characters: data.name.length,
      estimatedTokens: estimateTokens(data.name),
      alwaysInContext: true,
    },
    {
      field: 'description',
      characters: data.description.length,
      estimatedTokens: estimateTokens(data.description),
      alwaysInContext: true,
    },
    {
      field: 'personality',
      characters: data.personality.length,
      estimatedTokens: estimateTokens(data.personality),
      alwaysInContext: true,
    },
    {
      field: 'scenario',
      characters: data.scenario.length,
      estimatedTokens: estimateTokens(data.scenario),
      alwaysInContext: true,
    },
    {
      field: 'system_prompt',
      characters: data.system_prompt.length,
      estimatedTokens: estimateTokens(data.system_prompt),
      alwaysInContext: true,
    },
    {
      field: 'post_history_instructions',
      characters: data.post_history_instructions.length,
      estimatedTokens: estimateTokens(data.post_history_instructions),
      alwaysInContext: true,
    },
    {
      field: 'mes_example',
      characters: data.mes_example.length,
      estimatedTokens: estimateTokens(data.mes_example),
      alwaysInContext: false,
    },
    {
      field: 'first_mes',
      characters: data.first_mes.length,
      estimatedTokens: estimateTokens(data.first_mes),
      alwaysInContext: false,
    },
  ];

  const altGreetingChars = (data.alternate_greetings ?? []).reduce((sum, g) => sum + g.length, 0);
  const altGreetingTokens = (data.alternate_greetings ?? []).reduce(
    (sum, g) => sum + estimateTokens(g),
    0,
  );
  if (altGreetingChars > 0) {
    fields.push({
      field: 'alternate_greetings',
      characters: altGreetingChars,
      estimatedTokens: altGreetingTokens,
      alwaysInContext: false,
    });
  }

  let lorebookConstantChars = 0;
  let lorebookConstantTokens = 0;
  let lorebookTriggeredChars = 0;
  let lorebookTriggeredTokens = 0;

  if (data.character_book && Array.isArray(data.character_book.entries)) {
    for (const entry of data.character_book.entries) {
      if (!entry.enabled) continue;
      const content = typeof entry.content === 'string' ? entry.content : '';
      const tok = estimateTokens(content);
      if (entry.constant) {
        lorebookConstantChars += content.length;
        lorebookConstantTokens += tok;
      } else {
        lorebookTriggeredChars += content.length;
        lorebookTriggeredTokens += tok;
      }
    }
  }

  if (lorebookConstantChars > 0) {
    fields.push({
      field: 'character_book.constant',
      characters: lorebookConstantChars,
      estimatedTokens: lorebookConstantTokens,
      alwaysInContext: true,
    });
  }

  if (lorebookTriggeredChars > 0) {
    fields.push({
      field: 'character_book.triggered',
      characters: lorebookTriggeredChars,
      estimatedTokens: lorebookTriggeredTokens,
      alwaysInContext: false,
    });
  }

  const permanentTokens = fields
    .filter((f) => f.alwaysInContext)
    .reduce((sum, f) => sum + f.estimatedTokens, 0);

  const firstMessageTokens = estimateTokens(data.first_mes);
  const mesExampleTokens = estimateTokens(data.mes_example);
  const totalCharacters = fields.reduce((sum, f) => sum + f.characters, 0);
  const totalAllFieldsTokens = fields.reduce((sum, f) => sum + f.estimatedTokens, 0);

  const windowFits: ContextWindowFit[] = windows.map((windowTokens) => {
    const withFirstMessageTokens = permanentTokens + mesExampleTokens + firstMessageTokens;
    const withAllLorebookTokens = withFirstMessageTokens + lorebookTriggeredTokens;
    const permanentSharePercent = Number(((permanentTokens / windowTokens) * 100).toFixed(1));
    const remainingForHistoryTokens = Math.max(
      0,
      windowTokens - reservedOutputTokens - withFirstMessageTokens,
    );
    const estimatedHistoryTurns = Math.floor(remainingForHistoryTokens / avgTokensPerTurn);

    let status: ContextWindowFit['status'];
    if (permanentSharePercent <= 25 && remainingForHistoryTokens >= avgTokensPerTurn * 12) {
      status = 'optimal';
    } else if (permanentSharePercent <= 45 && remainingForHistoryTokens >= avgTokensPerTurn * 4) {
      status = 'tight';
    } else {
      status = 'overloaded';
    }

    return {
      windowTokens,
      label: formatWindowLabel(windowTokens),
      permanentTokens,
      withFirstMessageTokens,
      withAllLorebookTokens,
      permanentSharePercent,
      remainingForHistoryTokens,
      estimatedHistoryTurns,
      status,
    };
  });

  return {
    totalCharacters,
    permanentTokens,
    firstMessageTokens,
    alternateGreetingsTokens: altGreetingTokens,
    lorebookConstantTokens,
    lorebookTriggeredTokens,
    totalAllFieldsTokens,
    fields,
    windows: windowFits,
  };
}
