import { en, vi, type Lang, type MessageValue } from './messages';

export type Params = Record<string, string | number>;

export function interpolate(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, token: string) =>
    // hasOwnProperty, not `in`: `in` walks the prototype chain, so a template
    // containing {toString} would render `function toString() { [native code] }`.
    // The lookup paths below were hardened against this twice already
    // (553bcd4, bcfcff4); this was the third instance left unfixed.
    Object.prototype.hasOwnProperty.call(params, token) ? String(params[token]) : match,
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

/**
 * Fourth argument exists so tests can inject a catalog that is missing a key.
 *
 * The `?? lookup(en, key)` fallthrough is defensive, not live: `vi` is statically
 * complete (`Record<MessageKey, MessageValue>` makes a gap a compile error) and
 * when `lang === 'en'` the catalog already IS `en`. It only executes via the test
 * override. Kept because it is cheap insurance against a catalog being loaded at
 * runtime later, and because the architecture doc advertises the en-then-key
 * fallback — remove both together if you delete it.
 *
 * That static completeness is one-directional. `MessageKey` comes from `en`, so a key
 * absent from `en` is not a type error, and this fallthrough would then hand the caller
 * the raw key. `catalogParity.test.ts` is what closes that direction.
 */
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
