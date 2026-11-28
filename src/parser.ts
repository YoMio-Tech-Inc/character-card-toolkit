import { embedCardPayloadsInPng, extractCardPayloadsFromPng, isPngBuffer } from './png.js';
import type {
  CardVersion,
  CharacterBook,
  CharacterCardV2,
  CharacterCardV2Data,
  CharacterCardV3,
  CharacterCardV3Data,
  ConversionResult,
  ParsedCardResult,
} from './types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? { ...value } : {};
}

function normalizeCharacterBook(raw: unknown): CharacterBook | undefined {
  if (!isRecord(raw)) return undefined;
  const rawEntries = Array.isArray(raw.entries) ? raw.entries : [];
  const entries = rawEntries
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .map((entry, idx) => ({
      keys: asStringArray(entry.keys),
      content: asString(entry.content),
      extensions: asRecord(entry.extensions),
      enabled: typeof entry.enabled === 'boolean' ? entry.enabled : true,
      insertion_order: typeof entry.insertion_order === 'number' ? entry.insertion_order : idx * 10,
      ...(typeof entry.case_sensitive === 'boolean' ? { case_sensitive: entry.case_sensitive } : {}),
      ...(typeof entry.name === 'string' ? { name: entry.name } : {}),
      ...(typeof entry.priority === 'number' ? { priority: entry.priority } : {}),
      ...(typeof entry.id === 'number' || typeof entry.id === 'string' ? { id: entry.id } : {}),
      ...(typeof entry.comment === 'string' ? { comment: entry.comment } : {}),
      ...(typeof entry.selective === 'boolean' ? { selective: entry.selective } : {}),
      ...(Array.isArray(entry.secondary_keys) ? { secondary_keys: asStringArray(entry.secondary_keys) } : {}),
      ...(typeof entry.constant === 'boolean' ? { constant: entry.constant } : {}),
      ...(typeof entry.position === 'string' ? { position: entry.position } : {}),
      ...(typeof entry.use_regex === 'boolean' ? { use_regex: entry.use_regex } : {}),
    }));

  return {
    ...(typeof raw.name === 'string' ? { name: raw.name } : {}),
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
    ...(typeof raw.scan_depth === 'number' ? { scan_depth: raw.scan_depth } : {}),
    ...(typeof raw.token_budget === 'number' ? { token_budget: raw.token_budget } : {}),
    ...(typeof raw.recursive_scanning === 'boolean'
      ? { recursive_scanning: raw.recursive_scanning }
      : {}),
    extensions: asRecord(raw.extensions),
    entries,
  };
}

/**
 * Detect whether a parsed JSON object conforms to Character Card V1, V2, or V3.
 */
export function detectCardVersion(raw: unknown): CardVersion {
  if (!isRecord(raw)) return 'unknown';

  if (raw.spec === 'chara_card_v3' && isRecord(raw.data)) {
    return 'v3';
  }
  if (raw.spec === 'chara_card_v2' && isRecord(raw.data)) {
    return 'v2';
  }
  if (
    typeof raw.name === 'string' &&
    (typeof raw.description === 'string' ||
      typeof raw.personality === 'string' ||
      typeof raw.first_mes === 'string')
  ) {
    return 'v1';
  }
  return 'unknown';
}

function normalizeToV2Data(raw: Record<string, unknown>): CharacterCardV2Data {
  const source = isRecord(raw.data) ? raw.data : raw;
  const book = normalizeCharacterBook(source.character_book);

  return {
    name: asString(source.name),
    description: asString(source.description),
    personality: asString(source.personality),
    scenario: asString(source.scenario),
    first_mes: asString(source.first_mes),
    mes_example: asString(source.mes_example),
    creator_notes: asString(source.creator_notes),
    system_prompt: asString(source.system_prompt),
    post_history_instructions: asString(source.post_history_instructions),
    alternate_greetings: asStringArray(source.alternate_greetings),
    ...(book ? { character_book: book } : {}),
    tags: asStringArray(source.tags),
    creator: asString(source.creator),
    character_version: asString(source.character_version, '1.0'),
    extensions: asRecord(source.extensions),
  };
}

function normalizeToV3Data(raw: Record<string, unknown>): CharacterCardV3Data {
  const v2 = normalizeToV2Data(raw);
  const source = isRecord(raw.data) ? raw.data : raw;

  const assets = Array.isArray(source.assets)
    ? source.assets
        .filter((a): a is Record<string, unknown> => isRecord(a))
        .map((a) => ({
          type: asString(a.type, 'icon'),
          uri: asString(a.uri),
          name: asString(a.name),
          ext: asString(a.ext),
        }))
    : undefined;

  const multilingual = isRecord(source.creator_notes_multilingual)
    ? Object.fromEntries(
        Object.entries(source.creator_notes_multilingual).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      )
    : undefined;

  return {
    ...v2,
    ...(assets ? { assets } : {}),
    ...(typeof source.nickname === 'string' ? { nickname: source.nickname } : {}),
    ...(multilingual ? { creator_notes_multilingual: multilingual } : {}),
    ...(Array.isArray(source.source) ? { source: asStringArray(source.source) } : {}),
    group_only_greetings: asStringArray(source.group_only_greetings),
    ...(typeof source.creation_date === 'number' ? { creation_date: source.creation_date } : {}),
    ...(typeof source.modification_date === 'number'
      ? { modification_date: source.modification_date }
      : {}),
  };
}

/**
 * Parse a Character Card from a JSON string or already-parsed object.
 */
export function parseCardJson(input: string | unknown): ParsedCardResult {
  const raw: unknown = typeof input === 'string' ? JSON.parse(input) : input;
  if (!isRecord(raw)) {
    throw new Error('Character card JSON must be an object');
  }

  const version = detectCardVersion(raw);
  if (version === 'unknown') {
    throw new Error(
      'Unrecognized character card schema (expected V1 flat fields, spec="chara_card_v2", or spec="chara_card_v3")',
    );
  }

  if (version === 'v3') {
    return {
      version,
      sourceFormat: 'json',
      card: {
        spec: 'chara_card_v3',
        spec_version: '3.0',
        data: normalizeToV3Data(raw),
      },
      raw,
    };
  }

  return {
    version,
    sourceFormat: 'json',
    card: {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: normalizeToV2Data(raw),
    },
    raw,
  };
}

/**
 * Parse a Character Card from a raw Buffer/Uint8Array (auto-detects PNG `ccv3`/`chara` or UTF-8 JSON).
 */
export function parseCardBuffer(
  buffer: Uint8Array,
  options: { preferV2?: boolean } = {},
): ParsedCardResult {
  if (isPngBuffer(buffer)) {
    const payloads = extractCardPayloadsFromPng(buffer);
    const chosenKey: 'ccv3' | 'chara' | undefined = options.preferV2
      ? payloads.chara
        ? 'chara'
        : payloads.ccv3
          ? 'ccv3'
          : undefined
      : payloads.ccv3
        ? 'ccv3'
        : payloads.chara
          ? 'chara'
          : undefined;

    if (!chosenKey) {
      throw new Error('PNG does not contain a "ccv3" or "chara" tEXt metadata chunk');
    }

    const jsonText = chosenKey === 'ccv3' ? payloads.ccv3! : payloads.chara!;
    const parsed = parseCardJson(jsonText);
    return {
      ...parsed,
      sourceFormat: 'png',
      pngChunkKey: chosenKey,
    };
  }

  const text = new TextDecoder('utf-8').decode(buffer);
  return parseCardJson(text);
}

/**
 * Convert any V1, V2, or V3 card cleanly to Character Card V2 or V3.
 */
export function convertCard(
  rawOrCard: unknown,
  targetVersion: 'v2',
): ConversionResult<CharacterCardV2>;
export function convertCard(
  rawOrCard: unknown,
  targetVersion: 'v3',
): ConversionResult<CharacterCardV3>;
export function convertCard(
  rawOrCard: unknown,
  targetVersion: 'v2' | 'v3',
): ConversionResult<CharacterCardV2 | CharacterCardV3> {
  if (!isRecord(rawOrCard)) {
    throw new Error('Input must be a character card object');
  }
  const fromVersion = detectCardVersion(rawOrCard);
  if (fromVersion === 'unknown') {
    throw new Error('Cannot convert unrecognized character card object');
  }

  const notes: string[] = [];

  if (targetVersion === 'v2') {
    const v2Data = normalizeToV2Data(rawOrCard);
    if (fromVersion === 'v3' && isRecord(rawOrCard.data)) {
      const dropped: string[] = [];
      for (const v3Key of [
        'assets',
        'nickname',
        'creator_notes_multilingual',
        'source',
        'group_only_greetings',
        'creation_date',
        'modification_date',
      ]) {
        const val = rawOrCard.data[v3Key];
        if (val !== undefined && !(Array.isArray(val) && val.length === 0)) {
          dropped.push(v3Key);
        }
      }
      if (dropped.length > 0) {
        notes.push(
          `V3-only fields omitted in V2 output: ${dropped.join(', ')}.`,
        );
      }
    }
    if (fromVersion === 'v1') {
      notes.push('Upgraded legacy V1 flat fields into chara_card_v2 (spec_version 2.0).');
    }
    return {
      fromVersion,
      toVersion: 'v2',
      card: {
        spec: 'chara_card_v2',
        spec_version: '2.0',
        data: v2Data,
      },
      notes,
    };
  }

  const v3Data = normalizeToV3Data(rawOrCard);
  const nowSec = Math.floor(Date.now() / 1000);
  if (v3Data.creation_date === undefined) {
    v3Data.creation_date = nowSec;
  }
  v3Data.modification_date = nowSec;
  if (fromVersion !== 'v3') {
    notes.push(`Upgraded ${fromVersion.toUpperCase()} card to chara_card_v3 (spec_version 3.0).`);
  }
  return {
    fromVersion,
    toVersion: 'v3',
    card: {
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: v3Data,
    },
    notes,
  };
}

/**
 * Write a V2 or V3 card into a PNG buffer. When writing a V3 card, optionally also embeds
 * a backward-compatible V2 `chara` chunk (default: true) so V2-only tools can still import it.
 */
export function exportCardToPng(
  pngBaseBuffer: Uint8Array,
  card: CharacterCardV2 | CharacterCardV3,
  options: { includeV2Fallback?: boolean } = {},
): Uint8Array {
  if (card.spec === 'chara_card_v3') {
    const includeV2Fallback = options.includeV2Fallback ?? true;
    const payloads: { charaJson?: string; ccv3Json?: string } = {
      ccv3Json: JSON.stringify(card),
    };
    if (includeV2Fallback) {
      const v2 = convertCard(card, 'v2').card;
      payloads.charaJson = JSON.stringify(v2);
    }
    return embedCardPayloadsInPng(pngBaseBuffer, payloads);
  }

  return embedCardPayloadsInPng(pngBaseBuffer, {
    charaJson: JSON.stringify(card),
  });
}
