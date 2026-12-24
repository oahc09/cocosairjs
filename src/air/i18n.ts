/** Small, engine-independent catalog for native game UI. No DOM or global locale state. */
export type AirMessageParams = Readonly<Record<string, string | number>>;
export type AirPluralMessage = Readonly<{ other: string } & Partial<Record<'zero' | 'one' | 'two' | 'few' | 'many', string>>>;
export type AirMessage = string | AirPluralMessage;
export type AirLocaleCatalogs = Readonly<Record<string, Readonly<Record<string, AirMessage>>>>;

export interface AirI18n {
    /** Canonical requested locale, even if a parent or default catalog is used. */
    readonly locale: string;
    setLocale (locale: string): void;
    /** Missing keys/parameters fail visibly instead of rendering incomplete game controls. */
    t (key: string, params?: AirMessageParams): string;
}

function fail (message: string): never {
    throw Object.assign(new Error('[AIR_E_I18N] ' + message), { code: 'AIR_E_I18N' });
}

// The engine's TS4.9 ES2017 lib omits these modern Intl declarations.
type PluralCategory = keyof AirPluralMessage;
interface CardinalRules { select (count: number): PluralCategory }
interface IntlCatalogSupport {
    getCanonicalLocales?: (locale: string) => string[];
    PluralRules?: {
        new (locale: string): CardinalRules;
        supportedLocalesOf (locales: string[]): string[];
    };
}
const intl = Intl as typeof Intl & IntlCatalogSupport;

const canonical = (locale: string): string => {
    if (typeof intl.getCanonicalLocales !== 'function') fail('Intl.getCanonicalLocales unavailable');
    try {
        return intl.getCanonicalLocales(locale)[0] || fail('empty locale');
    } catch {
        return fail('invalid locale: ' + locale);
    }
};

function parents (locale: string): string[] {
    const parts = locale.split('-');
    // RFC 4647 lookup: removing a subtag also removes a dangling extension singleton.
    const result = [locale];
    while (parts.length > 1) {
        parts.pop();
        if (parts[parts.length - 1].length === 1) parts.pop();
        if (parts.length) result.push(parts.join('-'));
    }
    return result;
}

const categories = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);
const tokens = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const own = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

export function createAirI18n (options: {
    catalogs: AirLocaleCatalogs;
    fallbackLocale: string;
    locale?: string;
}): AirI18n {
    const catalogs = new Map<string, Map<string, AirMessage>>();
    const rules = new Map<string, CardinalRules>();
    const defaultLocale = canonical(options.fallbackLocale);
    for (const [rawLocale, entries] of Object.entries(options.catalogs)) {
        const locale = canonical(rawLocale);
        if (catalogs.has(locale)) fail('duplicate locale: ' + locale);
        const messages = new Map<string, AirMessage>();
        for (const [key, value] of Object.entries(entries)) {
            if (!key) fail('empty message key in ' + locale);
            if (typeof value === 'string') messages.set(key, value);
            else {
                if (!value || typeof value !== 'object' || !own(value, 'other') || typeof value.other !== 'string') {
                    fail('plural requires other: ' + locale + '/' + key);
                }
                const copy: Record<string, string> = Object.create(null);
                for (const [category, template] of Object.entries(value)) {
                    if (!categories.has(category) || typeof template !== 'string') fail('invalid plural category: ' + locale + '/' + key);
                    copy[category] = template;
                }
                if (!intl.PluralRules || !intl.PluralRules.supportedLocalesOf([locale]).length) fail('plural rules unsupported: ' + locale);
                rules.set(locale, new intl.PluralRules(locale));
                messages.set(key, Object.freeze(copy) as AirPluralMessage);
            }
        }
        catalogs.set(locale, messages);
    }
    if (!catalogs.has(defaultLocale)) fail('fallback catalog missing: ' + defaultLocale);
    let locale = canonical(options.locale ?? defaultLocale);
    return {
        get locale () { return locale; },
        setLocale (next) { locale = canonical(next); },
        t (key, params = {}) {
            const candidates = new Set([...parents(locale), ...parents(defaultLocale)]);
            for (const candidate of candidates) {
                const message = catalogs.get(candidate)?.get(key);
                if (message === undefined) continue;
                let template: string;
                if (typeof message === 'string') template = message;
                else {
                    const count = own(params, 'count') ? params.count : undefined;
                    if (typeof count !== 'number' || !Number.isFinite(count)) fail('finite count required: ' + key);
                    const category = rules.get(candidate)!.select(count);
                    template = message[category] ?? message.other;
                }
                return template.replace(tokens, (_, name: string) => {
                    const value = own(params, name) ? params[name] : undefined;
                    if (typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value))) {
                        return fail('missing/invalid parameter ' + name + ': ' + key);
                    }
                    return String(value);
                });
            }
            return fail('missing message: ' + key + ' (' + locale + ')');
        },
    };
}
