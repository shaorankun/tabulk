import { en, vi, type Lang, type MessageValue } from './messages';

export type Params = Record<string, string | number>;

export function interpolate(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, token: string) =>
    token in params ? String(params[token]) : match,
  );
}

export function lookup(
  catalog: Record<string, MessageValue>,
  key: string,
): MessageValue | undefined {
  return Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] : undefined;
}

function pick(value: MessageValue, params?: Params): string {
  if (typeof value === 'string') return value;
  return params?.count === 1 ? value.one : value.other;
}

/** Fourth argument exists so tests can inject a catalog that is missing a key. */
export function resolve(
  lang: Lang,
  key: string,
  params?: Params,
  override?: Record<string, MessageValue | undefined>,
): string {
  const catalog = override ?? (lang === 'vi' ? vi : en);
  const value = lookup(catalog as Record<string, MessageValue>, key) ?? lookup(en, key);
  if (value === undefined) return key;
  return interpolate(pick(value, params), params);
}

export function translate(lang: Lang, key: keyof typeof en, params?: Params): string {
  return resolve(lang, key, params);
}
