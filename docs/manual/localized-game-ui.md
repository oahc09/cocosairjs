# Localized game UI

`createAirI18n({ catalogs, fallbackLocale, locale })` keeps locale state per
game instance. Catalogs can be loaded from JSON and are copied on creation.
Keys are logical IDs, not English strings. Use `i18n.t(id, params)` to render
plain text through native Label; after switching locale, refresh every visible
label (including HUD and current modal). Persist the requested locale in the
game's settings, not in the engine's shared globals.

```ts
const i18n = createAirI18n({
    fallbackLocale: 'en',
    locale: 'zh-Hans-CN',
    catalogs: {
        en: { play: 'Start game', loot: { one: '{count} item', other: '{count} items' } },
        'zh-Hans': { play: '开始游戏', loot: { other: '{count} 件物品' } },
    },
});
label.string = i18n.t('play');
i18n.setLocale('en-US');
label.string = i18n.t('loot', { count: 2 });
```

Locale tags are canonicalized by Intl. Lookup tries the requested tag and its
parents, then the explicit fallback catalog and its parents. Plural messages
require `other`; the chosen catalog's Intl.PluralRules selects its cardinal
form using a finite numeric `count`. Plain `{name}` tokens are replaced once;
values are not recursively interpreted. Unknown keys and missing/invalid
parameters throw AIR_E_I18N. This is not an ICU message parser, rich-text
escaping layer, number/date formatter, or translator. For dynamic content use
plain Label; escape/validate separately before using RichText or HTML.

Use explicit UITransform boxes and native Label wrapping, with SHRINK only
when the minimum readable actualFontSize is still met. Check translated strings
with the target resolution, UI scale and fonts. System font fallback depends
on the platform; it is not a guarantee of universal glyph coverage.
For offline releases, select and package fonts with known coverage and include
their exact license notices and attribution in the release manifest. No new
font assets are shipped by this API.
