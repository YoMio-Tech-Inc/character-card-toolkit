# character-card-toolkit

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![npm version](https://img.shields.io/npm/v/character-card-toolkit.svg)](https://www.npmjs.com/package/character-card-toolkit)
[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install%20Extension-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/character-card-story-tool/fgbjopkakhlhobkbaphpdepmkpndlngd)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](package.json)
[![Spec: V1 / V2 / V3](https://img.shields.io/badge/spec-CharaCard%20V1%20%7C%20V2%20%7C%20V3-purple.svg)](#character-card-v2--v3-specification-cheat-sheet)

A **zero-dependency** TypeScript library, CLI (`npx character-card-toolkit`), and **100% offline Manifest V3 Browser Extension** for inspecting, validating, linting, converting, and token-budgeting **Character Card V1, V2 (`chara_card_v2`), and V3 (`chara_card_v3`)** JSON and PNG files.

- **Chrome Web Store**: [Install Character Card & Story Toolkit](https://chromewebstore.google.com/detail/character-card-story-tool/fgbjopkakhlhobkbaphpdepmkpndlngd)
- **npm Package**: [`character-card-toolkit`](https://www.npmjs.com/package/character-card-toolkit)
- **Online Web Converter**: [rubii.ai/tools/character-card-converter](https://rubii.ai/tools/character-card-converter)

Works out of the box with cards created for [Rubii AI](https://rubii.ai), SillyTavern, and any platform supporting the open Character Card V2 / V3 community standards.

---

## Browser Extension (100% Offline · Manifest V3 · Zero Permissions)

Install directly from the **[Chrome Web Store](https://chromewebstore.google.com/detail/character-card-story-tool/fgbjopkakhlhobkbaphpdepmkpndlngd)**, or build locally from [`extension/`](extension/) for Chrome, Firefox, or Edge. The extension packages the core browser-native TypeScript engine into a self-contained **Manifest V3 extension** (`Character Card & Story Toolkit`):

- **Zero Permissions & Zero Servers**: Declares `permissions: []` with no `host_permissions`, no `tabs`, no `cookies`, no analytics, and no remote API calls. Every PNG/JSON card stays strictly inside your local browser.
- **Drag-and-Drop Inspector & Editor**: Open local V1 / V2 / V3 PNG (`chara` / `ccv3`) or JSON cards, edit character sheets & Lorebook entries, view live schema + prompt diagnostics, and export clean V2/V3 JSON or repack PNG files with verified IEEE 802.3 CRC-32 `tEXt` chunks.
- **6-Script Token Budgeter**: Estimate token usage across **English, Traditional Chinese (繁體中文), Japanese (日本語), Korean (한국어), Thai (ไทย), and Vietnamese (Tiếng Việt)** against **8K / 16K / 24K / 32K** context windows.
- **Zero-XSS Styles & Regex Sandbox**: Test RPG status bars, sealed letters, and story dispatch overlays with an allowlist HTML sanitizer (strips `<script>`, inline `on*`, and `javascript:` URIs) rendered inside an isolated `<iframe sandbox="">`.
- **6 Built-in Locales**: Full Chrome `_locales/` support for `en`, `zh_TW`, `ja`, `ko`, `th`, and `vi`.

### Build & Load Unpacked Locally

```bash
npm install
npm run build:extension
```

Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `extension/dist/`.

To create clean store upload archives (Chrome Web Store, Firefox Add-ons / AMO, or Microsoft Edge Add-ons):

```bash
# Chrome Web Store
node extension/scripts/build-extension.mjs --target chrome --zip ./character-card-toolkit-cws-v1.0.0.zip

# Firefox Add-ons (AMO) — includes browser_specific_settings.gecko + reproducible source archive
node extension/scripts/build-extension.mjs --target firefox \
  --zip ./character-card-toolkit-firefox-v1.0.0.zip \
  --source-zip ./character-card-toolkit-firefox-source-v1.0.0.zip

# Microsoft Edge Add-ons
node extension/scripts/build-extension.mjs --target edge --zip ./character-card-toolkit-edge-v1.0.0.zip
```

---

## Features

- **Pure PNG `tEXt` chunk reader & writer**: Read and embed Base64-encoded `chara` (V1/V2) and `ccv3` (V3) chunks directly in PNG buffers with strict IEEE 802.3 CRC-32 checksum verification—no native bindings or image libraries required.
- **Schema validator**: Validates V1/V2/V3 structure, field types, Lorebook (`character_book`) entries, duplicate IDs, trigger keys, and V3 regex keys.
- **Roleplay prompt linter**: Catches malformed macros (`{char}`, `{{ user }}`, unclosed `{{`), missing `<START>` tags in `mes_example`, opening messages that narrate `{{user}}` actions, accidental code-fence wrapping, and overly broad Lorebook stopword triggers.
- **Multi-script token & context budget analyzer**: Estimates character counts and token usage across Latin, CJK (Chinese/Japanese/Korean), and Southeast Asian (Thai) scripts, comparing permanent prompt overhead against **8K, 16K, 24K, and 32K** context windows.
- **Lossless V1 ↔ V2 ↔ V3 converter**: Upgrade legacy V1 cards or export dual-chunk V3 PNGs (embedding both `ccv3` and a backward-compatible `chara` V2 chunk).
- **Clean starter templates**: Generate ready-to-use, cross-platform V2 or V3 character cards in one command.

---

## Quickstart (CLI)

Run directly with `npx` (Node.js >= 20, zero install required) or install globally from [npm](https://www.npmjs.com/package/character-card-toolkit):

```bash
# Run immediately via npx
npx character-card-toolkit template --spec v2 --preset archivist --out lyra.json
npx character-card-toolkit inspect lyra.json

# Or install globally (`character-card-toolkit`, `character-card`, `cct`)
npm install -g character-card-toolkit
```

### Generate a starter template

```bash
character-card template --spec v2 --preset archivist --out lyra.json
```

### Inspect a JSON or PNG character card

```bash
character-card inspect lyra.json
# or inspect a PNG card directly:
character-card inspect character.png
```

Example output:

```text
Card:        Lyra Vance
Spec:        V2 (JSON)
Creator:     Rubii AI Open Source (YoMio Tech Inc.)
Tags:        fantasy, adventure, mystery, steampunk, storytelling
Validation:  VALID (0 errors, 0 warnings)
Lint Score:  100/100 (0 findings)

Context Window Fit (permanent tokens: 378):
  Window   Permanent%   Remaining History   Est. Turns   Status
  8K       4.6%         7002 tok            28           optimal
  16K      2.3%         15194 tok           60           optimal
  24K      1.5%         23386 tok           93           optimal
  32K      1.2%         31578 tok           126          optimal
```

### Validate in CI or creator pipelines

```bash
character-card validate character.png --strict
character-card tokens character.png --json
```

### Convert between V1, V2, V3, JSON, and PNG

```bash
# Upgrade a V1 or V2 JSON card to V3 JSON
character-card convert old-card.json upgraded-v3.json --to v3

# Embed a JSON card into a PNG portrait (writes both `ccv3` and V2 `chara` fallback)
character-card convert upgraded-v3.json portrait-card.png --to v3 --png-base portrait.png

# Extract JSON from a PNG card and convert to V2
character-card convert portrait-card.png card-v2.json --to v2
```

---

## Programmatic API (TypeScript / ESM)

```bash
npm install character-card-toolkit
```

```ts
import { readFileSync, writeFileSync } from 'node:fs';
import {
  analyzeTokenBudget,
  convertCard,
  createCardTemplate,
  exportCardToPng,
  lintCard,
  parseCardBuffer,
  validateCard,
} from 'character-card-toolkit';

// 1. Parse either a PNG or JSON character card automatically
const rawBuffer = readFileSync('my-character.png');
const parsed = parseCardBuffer(rawBuffer);

console.log(parsed.version, parsed.card.data.name);

// 2. Validate schema and lint for common authoring pitfalls
const validation = validateCard(parsed.raw);
const lint = lintCard(parsed.card);
if (!validation.valid) {
  console.error(validation.errors);
}

// 3. Evaluate 8K / 16K / 24K / 32K context window headroom
const budget = analyzeTokenBudget(parsed.card);
console.table(budget.windows);

// 4. Convert to V3 and write back to a PNG with V2 fallback chunk
const { card: v3Card } = convertCard(parsed.card, 'v3');
const outPng = exportCardToPng(rawBuffer, v3Card, { includeV2Fallback: true });
writeFileSync('my-character-v3.png', outPng);

// 5. Or scaffold a clean starter card
const starter = createCardTemplate({ spec: 'v2', preset: 'archivist' });
```

---

## Character Card V2 / V3 Specification Cheat Sheet

| Concept | Character Card V2 (`chara_card_v2`) | Character Card V3 (`chara_card_v3`) |
| --- | --- | --- |
| Root envelope | `{ "spec": "chara_card_v2", "spec_version": "2.0", "data": { ... } }` | `{ "spec": "chara_card_v3", "spec_version": "3.0", "data": { ... } }` |
| PNG `tEXt` chunk key | `chara` (Base64-encoded UTF-8 JSON) | `ccv3` (Base64-encoded UTF-8 JSON; typically paired with `chara` for backward compatibility) |
| Core permanent fields | `name`, `description`, `personality`, `scenario`, `system_prompt`, `post_history_instructions` | Same as V2 + optional `nickname` |
| Dynamic / greeting fields | `first_mes`, `alternate_greetings`, `mes_example` (`<START>` blocks) | Same as V2 + `group_only_greetings` |
| Worldbook / Lorebook | `character_book.entries[]` with `keys`, `content`, `enabled`, `constant`, `insertion_order` | Adds `use_regex`, decorators, and extended metadata |
| Assets & timestamps | Stored via platform-specific `extensions` | Standardized `assets[]`, `creator_notes_multilingual`, `source[]`, `creation_date`, `modification_date` |
| Standard macros | `{{char}}`, `{{user}}` (always lowercase, no spaces inside braces) | Same as V2 |

### Context Window Budgeting Rules of Thumb

- **Keep permanent tokens under 20–25% of your target window** (e.g., ≤ 1,800 tokens for an 8K window) so long conversations keep deep history.
- **Move secondary factions, geography, and glossary items into keyword-triggered `character_book` entries** rather than stuffing them into `description`.
- **Use distinctive 3+ character trigger keys** in Lorebook entries so entries activate only when relevant.

---

## Development

```bash
npm install
npm run typecheck
npm test
```

---

---

## Related MCP Server

Want to validate Character Card V1/V2/V3 JSON, project multi-turn long-context memory budgets, generate sandbox-safe Styles & Regex status bars, and craft interactive fiction worlds directly inside Claude, Cursor, VS Code, or ChatGPT? Connect to our official MIT-licensed MCP server:

- **GitHub**: [`YoMio-Tech-Inc/rubii-roleplay-mcp`](https://github.com/YoMio-Tech-Inc/rubii-roleplay-mcp)
- **npm Package (Stdio MCP)**: [`rubii-roleplay-mcp`](https://www.npmjs.com/package/rubii-roleplay-mcp) (`npx -y rubii-roleplay-mcp`)
- **Official MCP Registry**: [`ai.rubii/rubii-roleplay-mcp`](https://registry.modelcontextprotocol.io/v0.1/servers/ai.rubii%2Frubii-roleplay-mcp/versions/latest)
- **Hosted Remote Streamable HTTP (no auth)**: `https://mcp.rubii.ai/mcp`

## License & Maintainers

Released under the [MIT License](LICENSE).

Built & maintained by the team behind **[Rubii AI](https://rubii.ai)** — AI character chat, interactive storytelling, Styles & regex formatting, and editable long-story Memo.

- Website: <https://rubii.ai>
- Machine-readable platform documentation: <https://rubii.ai/llms.txt>