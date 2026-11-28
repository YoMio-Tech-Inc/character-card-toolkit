/**
 * Zero-dependency, allowlist-based HTML sanitizer & Regex style previewer
 * for interactive fiction status bars, story letters, and custom HUD cards.
 *
 * Security model:
 * - Drops all executable / active elements (<script>, <iframe>, <object>, <embed>,
 *   <svg>, <math>, <form>, <link>, <meta>, <base>, <style>, etc.)
 * - Strips every inline event handler (`on*`) and dangerous URI scheme
 *   (`javascript:`, `vbscript:`, `data:`) even when obfuscated with entities/whitespace
 * - Permits only safe structural HTML tags and allowlisted visual CSS properties
 */

export interface SanitizeResult {
  html: string;
  removedCount: number;
  removedReasons: string[];
}

export interface RegexStyleRule {
  name: string;
  pattern: string;
  flags: string;
  replaceHtml: string;
  sampleInput: string;
}

export interface RegexPreviewResult {
  ok: boolean;
  error?: string;
  matchCount: number;
  rawHtml: string;
  sanitizedHtml: string;
  removedCount: number;
  removedReasons: string[];
}

const ALLOWED_TAGS = new Set([
  'article',
  'aside',
  'b',
  'blockquote',
  'br',
  'code',
  'details',
  'div',
  'em',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'i',
  'li',
  'mark',
  'meter',
  'ol',
  'p',
  'pre',
  'progress',
  's',
  'section',
  'small',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
]);

const VOID_TAGS = new Set(['br', 'hr']);

const DROP_WITH_CONTENT_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'applet',
  'noscript',
  'template',
  'svg',
  'math',
  'textarea',
  'title',
]);

const ALLOWED_ATTRS = new Set([
  'class',
  'style',
  'title',
  'role',
  'aria-label',
  'colspan',
  'rowspan',
  'open',
  'value',
  'min',
  'max',
]);

const ALLOWED_CSS_PROPS = new Set([
  'align-items',
  'background',
  'background-color',
  'background-image',
  'border',
  'border-bottom',
  'border-color',
  'border-left',
  'border-radius',
  'border-right',
  'border-top',
  'box-shadow',
  'color',
  'display',
  'flex',
  'flex-direction',
  'flex-wrap',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'gap',
  'grid-template-columns',
  'justify-content',
  'letter-spacing',
  'line-height',
  'margin',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'margin-top',
  'max-width',
  'min-width',
  'opacity',
  'overflow',
  'padding',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'padding-top',
  'text-align',
  'text-decoration',
  'text-transform',
  'white-space',
  'width',
]);

function decodeEntitiesForCheck(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);?/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n');
}

function escapeAttrValue(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function hasDangerousScheme(value: string): boolean {
  const normalized = decodeEntitiesForCheck(value)
    .replace(/[\u0000-\u0020]+/g, '')
    .toLowerCase();
  return (
    normalized.includes('javascript:') ||
    normalized.includes('vbscript:') ||
    normalized.includes('data:') ||
    normalized.includes('expression(')
  );
}

function sanitizeInlineStyle(rawStyle: string, reasons: string[]): string {
  const safeDecls: string[] = [];
  const declarations = rawStyle.split(';');
  for (const decl of declarations) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx <= 0) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim();
    if (!prop || !val) continue;

    if (!ALLOWED_CSS_PROPS.has(prop)) {
      reasons.push(`css-prop:${prop}`);
      continue;
    }

    const decodedVal = decodeEntitiesForCheck(val);
    const compactLower = decodedVal.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
    if (
      compactLower.includes('url(') ||
      compactLower.includes('expression(') ||
      compactLower.includes('@import') ||
      compactLower.includes('javascript:') ||
      compactLower.includes('vbscript:') ||
      compactLower.includes('data:') ||
      compactLower.includes('behavior:') ||
      compactLower.includes('-moz-binding') ||
      /[<>]/.test(decodedVal)
    ) {
      reasons.push(`css-unsafe-val:${prop}`);
      continue;
    }

    if (prop === 'background-image' && !/^(?:linear-gradient|radial-gradient)\([^;<>]*\)$/i.test(val)) {
      reasons.push('css-unsafe-bg-image');
      continue;
    }

    safeDecls.push(`${prop}: ${val}`);
  }
  return safeDecls.join('; ');
}

function parseAttributes(attrString: string, reasons: string[]): string {
  const out: string[] = [];
  const attrRe = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;

  while ((match = attrRe.exec(attrString)) !== null) {
    const rawName = match[1] ?? '';
    const name = rawName.toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';

    if (name.startsWith('on')) {
      reasons.push(`event-attr:${name}`);
      continue;
    }
    if (name === 'href' || name === 'src' || name === 'xlink:href' || name === 'srcdoc' || name === 'formaction') {
      reasons.push(`blocked-attr:${name}`);
      continue;
    }
    if (!ALLOWED_ATTRS.has(name)) {
      reasons.push(`disallowed-attr:${name}`);
      continue;
    }
    if (hasDangerousScheme(value)) {
      reasons.push(`dangerous-scheme:${name}`);
      continue;
    }

    if (name === 'style') {
      const safeCss = sanitizeInlineStyle(value, reasons);
      if (safeCss) {
        out.push(`style="${escapeAttrValue(safeCss)}"`);
      }
      continue;
    }

    if (name === 'open') {
      out.push('open');
      continue;
    }

    out.push(`${name}="${escapeAttrValue(value)}"`);
  }

  return out.length > 0 ? ` ${out.join(' ')}` : '';
}

/**
 * Strictly sanitize HTML for sandboxed preview (zero XSS: drops scripts, event handlers,
 * unsafe schemes, active embeds, and unsafe CSS).
 */
export function sanitizeHtmlForSandbox(input: string): SanitizeResult {
  const reasons: string[] = [];
  let working = input.replace(/<!--[\s\S]*?-->/g, () => {
    reasons.push('html-comment');
    return '';
  });

  // Remove executable / active tag blocks completely with their inner content
  for (const tag of DROP_WITH_CONTENT_TAGS) {
    const blockRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
    working = working.replace(blockRe, () => {
      reasons.push(`blocked-block:${tag}`);
      return '';
    });
    const openOnlyRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    working = working.replace(openOnlyRe, () => {
      reasons.push(`blocked-tag:${tag}`);
      return '';
    });
  }

  // Filter remaining tags through strict allowlist
  const tagRe = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>/g;
  let cleaned = working.replace(tagRe, (_full, slash: string, rawTag: string, rawAttrs: string) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) {
      reasons.push(`disallowed-tag:${tag}`);
      return '';
    }
    if (slash === '/') {
      return VOID_TAGS.has(tag) ? '' : `</${tag}>`;
    }
    const cleanAttrs = parseAttributes(rawAttrs, reasons);
    return VOID_TAGS.has(tag) ? `<${tag}${cleanAttrs}>` : `<${tag}${cleanAttrs}>`;
  });

  // Neutralize any stray javascript: / vbscript: protocol text if left in angle-less text
  if (/(?:javascript|vbscript)\s*:/i.test(cleaned)) {
    cleaned = cleaned.replace(/(?:javascript|vbscript)\s*:/gi, () => {
      reasons.push('stray-protocol');
      return 'blocked:';
    });
  }

  return {
    html: cleaned,
    removedCount: reasons.length,
    removedReasons: reasons,
  };
}

const ALLOWED_REGEX_FLAGS = new Set(['g', 'i', 'm', 's', 'u']);

export function applyRegexRule(
  sampleInput: string,
  pattern: string,
  flags: string,
  replaceHtml: string,
): RegexPreviewResult {
  if (pattern.length > 500) {
    return {
      ok: false,
      error: 'Regex pattern exceeds 500 character safety limit.',
      matchCount: 0,
      rawHtml: '',
      sanitizedHtml: '',
      removedCount: 0,
      removedReasons: [],
    };
  }

  const cleanFlags = [...new Set(flags.split('').filter((f) => ALLOWED_REGEX_FLAGS.has(f)))].join('');
  let regex: RegExp;
  try {
    regex = new RegExp(pattern, cleanFlags);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid regular expression.',
      matchCount: 0,
      rawHtml: '',
      sanitizedHtml: '',
      removedCount: 0,
      removedReasons: [],
    };
  }

  let matchCount = 0;
  const rawHtml = sampleInput.replace(regex, (...args) => {
    matchCount += 1;
    // Standard JS $1..$9 and $& replacement resolution
    const fullMatch = String(args[0] ?? '');
    const groups = args.slice(1, -2);
    return replaceHtml.replace(/\$(&|\d+)/g, (_m, token: string) => {
      if (token === '&') return fullMatch;
      const idx = Number.parseInt(token, 10) - 1;
      const val = idx >= 0 && idx < groups.length ? groups[idx] : '';
      return typeof val === 'string' ? val : '';
    });
  });

  const sanitized = sanitizeHtmlForSandbox(rawHtml);
  return {
    ok: true,
    matchCount,
    rawHtml,
    sanitizedHtml: sanitized.html,
    removedCount: sanitized.removedCount,
    removedReasons: sanitized.removedReasons,
  };
}

export const BUILTIN_STYLE_PRESETS: readonly RegexStyleRule[] = [
  {
    name: 'RPG Status HUD',
    pattern: '\\[STATUS\\s*\\|\\s*Location:\\s*([^|\\]]+)\\|\\s*Chapter:\\s*([^|\\]]+)\\|\\s*Tension:\\s*([^|\\]]+)\\|\\s*Inventory:\\s*([^\\]]+)\\]',
    flags: 'g',
    replaceHtml:
      '<div style="background: #16181F; border: 1px solid rgba(192,160,255,0.28); border-radius: 12px; padding: 14px 16px; color: #F4F5F8; font-family: system-ui, sans-serif; margin: 6px 0;">' +
      '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">' +
      '<span style="font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #C0A0FF; font-weight: 700;">Scene Status</span>' +
      '<span style="font-size: 12px; color: #5CE1E6; font-weight: 600;">$2</span>' +
      '</div>' +
      '<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 13px;">' +
      '<div style="background: rgba(255,255,255,0.04); padding: 8px 10px; border-radius: 8px;"><div style="font-size: 11px; color: #9CA3AF;">Location</div><div style="font-weight: 600;">$1</div></div>' +
      '<div style="background: rgba(255,255,255,0.04); padding: 8px 10px; border-radius: 8px;"><div style="font-size: 11px; color: #9CA3AF;">Tension</div><div style="font-weight: 600; color: #FBBF24;">$3</div></div>' +
      '</div>' +
      '<div style="margin-top: 8px; background: rgba(255,255,255,0.04); padding: 8px 10px; border-radius: 8px; font-size: 12px; color: #D1D5DB;"><strong style="color: #C0A0FF;">Inventory:</strong> $4</div>' +
      '</div>',
    sampleInput:
      'Rain taps steadily against the domed glass while the brass astrolabe hums.\n[STATUS | Location: Observatory of Brass & Glass | Chapter: Act I · Scene 4 | Tension: Rising (72%) | Inventory: Brass Compass, Star-Map Fragment, Archive Key]',
  },
  {
    name: 'Sealed Archive Letter',
    pattern: '<letter\\s+from="([^"]+)"\\s+date="([^"]+)">([\\s\\S]*?)<\\/letter>',
    flags: 'g',
    replaceHtml:
      '<article style="background: #1C1917; border-left: 3px solid #C0A0FF; border-radius: 10px; padding: 16px 18px; color: #F5F0E6; font-family: Georgia, serif; margin: 8px 0;">' +
      '<div style="display: flex; justify-content: space-between; font-size: 12px; color: #C0A0FF; margin-bottom: 10px;"><span><strong>From:</strong> $1</span><span>$2</span></div>' +
      '<p style="margin: 0; line-height: 1.65; font-size: 14px;">$3</p>' +
      '</article>',
    sampleInput:
      '<letter from="Lyra Vance · Chief Cartographer" date="14th of Gale">Do not trust the guild copy of the Heron Cliff meridian. Meet me beneath the north dome before the tide bell strikes twice.</letter>',
  },
  {
    name: 'In-World Dispatch Thread',
    pattern: '\\[MSG\\s*\\|\\s*([^|\\]]+)\\|\\s*([^\\]]+)\\]\\s*(.+)',
    flags: 'gm',
    replaceHtml:
      '<div style="background: #1D2029; border: 1px solid rgba(92,225,230,0.25); border-radius: 12px; padding: 10px 14px; margin: 6px 0; color: #F3F4F6; font-family: system-ui, sans-serif;">' +
      '<div style="display: flex; justify-content: space-between; font-size: 11px; color: #5CE1E6; margin-bottom: 4px;"><strong>$1</strong><span style="color: #9CA3AF;">$2</span></div>' +
      '<div style="font-size: 13px; line-height: 1.5;">$3</div>' +
      '</div>',
    sampleInput:
      '[MSG | Harbor Guild Watch | 22:14] Lantern signal sighted above Heron Cliff. Verify charter manifest.\n[MSG | Lyra Vance | 22:15] Confirmed. Hold dock seven until our courier clears the gate.',
  },
];
