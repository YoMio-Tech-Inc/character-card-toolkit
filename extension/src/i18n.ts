export type SupportedLocale = 'en' | 'zh_TW' | 'ja' | 'ko' | 'th' | 'vi';

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = [
  'en',
  'zh_TW',
  'ja',
  'ko',
  'th',
  'vi',
];

const LOCALE_STORAGE_KEY = 'cct_ext_locale_v1';

type MessageCatalog = Record<string, { message: string }>;

const catalogCache = new Map<SupportedLocale, Record<string, string>>();
let activeLocale: SupportedLocale = 'en';
let activeMessages: Record<string, string> = {};

function normalizeLocale(raw: string | undefined): SupportedLocale {
  if (!raw) return 'en';
  const lower = raw.toLowerCase().replace('-', '_');
  if (lower.startsWith('zh_tw') || lower.startsWith('zh_hk') || lower.startsWith('zh_hant')) {
    return 'zh_TW';
  }
  if (lower.startsWith('ja')) return 'ja';
  if (lower.startsWith('ko')) return 'ko';
  if (lower.startsWith('th')) return 'th';
  if (lower.startsWith('vi')) return 'vi';
  return 'en';
}

export function detectInitialLocale(): SupportedLocale {
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved && (SUPPORTED_LOCALES as readonly string[]).includes(saved)) {
      return saved as SupportedLocale;
    }
  } catch {
    // Ignore storage unavailability
  }

  const chromeObj = (globalThis as { chrome?: { i18n?: { getUILanguage?: () => string } } }).chrome;
  const uiLang = chromeObj?.i18n?.getUILanguage?.() ?? navigator.language;
  return normalizeLocale(uiLang);
}

async function fetchCatalog(locale: SupportedLocale): Promise<Record<string, string>> {
  const cached = catalogCache.get(locale);
  if (cached) return cached;

  const url = `./_locales/${locale}/messages.json`;
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to load locale ${locale}`);
  }
  const json = (await resp.json()) as MessageCatalog;
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(json)) {
    if (v && typeof v.message === 'string') {
      flat[k] = v.message;
    }
  }
  catalogCache.set(locale, flat);
  return flat;
}

export async function setLocale(locale: SupportedLocale): Promise<void> {
  const enMessages = await fetchCatalog('en');
  const chosen = locale === 'en' ? enMessages : await fetchCatalog(locale).catch(() => enMessages);
  activeLocale = locale;
  activeMessages = { ...enMessages, ...chosen };

  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore
  }

  document.documentElement.lang = locale.replace('_', '-');
  applyDomTranslations();
}

export function getLocale(): SupportedLocale {
  return activeLocale;
}

export function t(key: string, fallback?: string): string {
  return activeMessages[key] ?? fallback ?? key;
}

export function applyDomTranslations(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n;
    if (!key) return;
    const translated = activeMessages[key];
    if (translated) {
      el.textContent = translated;
    }
  });
}
