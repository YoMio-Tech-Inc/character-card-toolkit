/**
 * TypeScript definitions for Character Card V1, V2 (`chara_card_v2`),
 * and V3 (`chara_card_v3`) community specifications.
 */

export type CardVersion = 'v1' | 'v2' | 'v3' | 'unknown';

export interface CharacterBookEntry {
  keys: string[];
  content: string;
  extensions: Record<string, unknown>;
  enabled: boolean;
  insertion_order: number;
  case_sensitive?: boolean;
  name?: string;
  priority?: number;
  id?: number | string;
  comment?: string;
  selective?: boolean;
  secondary_keys?: string[];
  constant?: boolean;
  position?: 'before_char' | 'after_char' | string;
  /** V3 extension: interpret keys as regular expressions */
  use_regex?: boolean;
}

export interface CharacterBook {
  name?: string;
  description?: string;
  scan_depth?: number;
  token_budget?: number;
  recursive_scanning?: boolean;
  extensions: Record<string, unknown>;
  entries: CharacterBookEntry[];
}

export interface CharacterCardAsset {
  type: 'icon' | 'background' | 'user_icon' | 'emotion' | string;
  uri: string;
  name: string;
  ext: string;
}

/** Legacy Character Card V1 (flat root object). */
export interface CharacterCardV1 {
  name: string;
  description: string;
  personality: string;
  scenario: string;
  first_mes: string;
  mes_example: string;
}

/** Character Card V2 data payload (`chara_card_v2`, spec_version `2.0`). */
export interface CharacterCardV2Data extends CharacterCardV1 {
  creator_notes: string;
  system_prompt: string;
  post_history_instructions: string;
  alternate_greetings: string[];
  character_book?: CharacterBook;
  tags: string[];
  creator: string;
  character_version: string;
  extensions: Record<string, unknown>;
}

export interface CharacterCardV2 {
  spec: 'chara_card_v2';
  spec_version: '2.0';
  data: CharacterCardV2Data;
}

/** Character Card V3 data payload (`chara_card_v3`, spec_version `3.0`). */
export interface CharacterCardV3Data extends CharacterCardV2Data {
  assets?: CharacterCardAsset[];
  nickname?: string;
  creator_notes_multilingual?: Record<string, string>;
  source?: string[];
  group_only_greetings: string[];
  creation_date?: number;
  modification_date?: number;
}

export interface CharacterCardV3 {
  spec: 'chara_card_v3';
  spec_version: '3.0';
  data: CharacterCardV3Data;
}

export type AnyCharacterCard = CharacterCardV1 | CharacterCardV2 | CharacterCardV3;

export interface ParsedCardResult {
  version: CardVersion;
  sourceFormat: 'json' | 'png';
  pngChunkKey?: 'chara' | 'ccv3';
  card: CharacterCardV2 | CharacterCardV3;
  raw: unknown;
}

export interface ConversionResult<T extends CharacterCardV2 | CharacterCardV3> {
  fromVersion: CardVersion;
  toVersion: 'v2' | 'v3';
  card: T;
  notes: string[];
}

export type IssueSeverity = 'error' | 'warning' | 'info';

export interface DiagnosticIssue {
  code: string;
  severity: IssueSeverity;
  field: string;
  message: string;
  suggestion?: string;
}

export interface ValidationReport {
  valid: boolean;
  version: CardVersion;
  errors: DiagnosticIssue[];
  warnings: DiagnosticIssue[];
  infos: DiagnosticIssue[];
}

export interface FieldTokenMetrics {
  field: string;
  characters: number;
  estimatedTokens: number;
  alwaysInContext: boolean;
}

export interface ContextWindowFit {
  windowTokens: number;
  label: string;
  permanentTokens: number;
  withFirstMessageTokens: number;
  withAllLorebookTokens: number;
  permanentSharePercent: number;
  remainingForHistoryTokens: number;
  estimatedHistoryTurns: number;
  status: 'optimal' | 'tight' | 'overloaded';
}

export interface TokenBudgetReport {
  totalCharacters: number;
  permanentTokens: number;
  firstMessageTokens: number;
  alternateGreetingsTokens: number;
  lorebookConstantTokens: number;
  lorebookTriggeredTokens: number;
  totalAllFieldsTokens: number;
  fields: FieldTokenMetrics[];
  windows: ContextWindowFit[];
}

export interface LintReport {
  score: number;
  issues: DiagnosticIssue[];
}
