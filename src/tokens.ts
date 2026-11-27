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

/**
 * Deterministic, zero-dependency multi-script token estimator.
 *
 * Calibrated for planning against modern BPE tokenizers (cl100k_base / o200k_base):
 * - CJK ideographs, Japanese Kana, and Korean Hangul average ~1.3–1.6 tokens per character
 *   (counted conservatively at ~1.25 tokens/char for planning).
 * - Thai and Southeast Asian scripts without spaces average ~0.75 tokens/char.
 * - Latin/Cyrillic alphanumeric words average ~1.3 tokens per word (~4 chars/token).
 * - Punctuation, symbols, and markdown syntax count toward structural tokens.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;

  let tokens = 0;

  // Count CJK / Kana / Hangul characters
  const cjkMatches = trimmed.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  tokens += cjkCount * 1.25;

  // Count Thai / Lao / Khmer / Myanmar characters
  const seaMatches = trimmed.match(/[\u0e00-\u0e7f\u0e80-\u0eff\u1000-\u109f\u1780-\u17ff]/g);
  const seaCount = seaMatches ? seaMatches.length : 0;
  tokens += seaCount * 0.75;

  // Strip already-counted CJK & SEA characters to estimate Latin/other tokens
  const remainder = trimmed.replace(
    /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\u0e00-\u0e7f\u0e80-\u0eff\u1000-\u109f\u1780-\u17ff]/g,
    ' ',
  );

  const segments = remainder.match(/[A-Za-z0-9_'\u00c0-\u024f\u0400-\u04ff]+|[^\s]/g);
  if (segments) {
    for (const seg of segments) {
      if (/^[A-Za-z0-9_'\u00c0-\u024f\u0400-\u04ff]+$/.test(seg)) {
        // Short common words ≈ 1 token; longer words split into subwords
        tokens += seg.length <= 5 ? 1 : Math.ceil(seg.length / 4);
      } else {
        // Punctuation / brackets / markdown markers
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
