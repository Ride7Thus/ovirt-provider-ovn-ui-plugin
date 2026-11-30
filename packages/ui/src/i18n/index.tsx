import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { en, type MessageKey } from './en';
import { ru } from './ru';

export type Locale = 'en' | 'ru';

const dicts: Record<Locale, Partial<Record<MessageKey, string>>> = { en, ru };

/** oVirt passes locales like "ru_RU"/"en_US". */
export function normalizeLocale(l: string | null | undefined): Locale {
  return l && l.toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

export type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

function makeT(locale: Locale): T {
  return (key, vars) => {
    let s = dicts[locale][key] ?? en[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };
}

const Ctx = createContext<{ locale: Locale; t: T }>({ locale: 'en', t: makeT('en') });

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const value = useMemo(() => ({ locale, t: makeT(locale) }), [locale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useT() {
  return useContext(Ctx);
}
