const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');
const file = path.resolve(__dirname, '../../src/air/i18n.ts');
const instance = new Module(file, module);
instance._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, file);
const { createAirI18n } = instance.exports;
function make(locale = 'en') {
    return createAirI18n({
        locale, fallbackLocale: 'en',
        catalogs: {
            en: { play: 'Start game', items: { one: '{count} item', other: '{count} items' }, name: 'Hello {name}', empty: '' },
            zh: { play: '开始游戏', name: '你好，{name}', items: { other: '{count} 个物品' } },
            'zh-Hans': { play: '开始冒险' },
            ru: { items: { one: '{count} штука', few: '{count} штуки', many: '{count} штук', other: '{count} штуки' } },
        },
    });
}
test('canonical locale, region and script parent chain, per-key fallback', () => {
    const i18n = make('zh-hans-cn');
    assert.equal(i18n.locale, 'zh-Hans-CN');
    assert.equal(i18n.t('play'), '开始冒险');
    assert.equal(i18n.t('name', { name: '小明' }), '你好，小明');
    assert.equal(i18n.t('empty'), '');
    i18n.setLocale('de-DE');
    assert.equal(i18n.t('play'), 'Start game');
});
test('plural rules use the catalog locale and select other', () => {
    const i18n = make();
    assert.equal(i18n.t('items', { count: 0 }), '0 items');
    assert.equal(i18n.t('items', { count: 1 }), '1 item');
    i18n.setLocale('zh-CN');
    assert.equal(i18n.t('items', { count: 1 }), '1 个物品');
    i18n.setLocale('ru-RU');
    assert.equal(i18n.t('items', { count: 2 }), '2 штуки');
    assert.equal(i18n.t('items', { count: 5 }), '5 штук');
    const fallback = createAirI18n({ locale: 'zh', fallbackLocale: 'en', catalogs: { zh: {}, en: { n: { one: 'one', other: 'other' } } } });
    assert.equal(fallback.t('n', { count: 1 }), 'one');
});
test('placeholders are single pass, literal input including dollar and braces', () => {
    assert.equal(make().t('name', { name: '$&{another}' }), 'Hello $&{another}');
});
test('missing keys, inherited names, invalid counts and params diagnose', () => {
    const i18n = make();
    for (const call of [
        () => i18n.t('toString'), () => i18n.t('missing'), () => i18n.t('name'),
        () => i18n.t('name', Object.create({ name: 'bad' })),
        () => i18n.t('items', { count: NaN }), () => i18n.t('items', { count: '1' }),
    ]) assert.throws(call, { code: 'AIR_E_I18N' });
    assert.throws(() => i18n.setLocale('en_US'), { code: 'AIR_E_I18N' });
    assert.equal(i18n.locale, 'en');
});
test('catalog is copied, instances stay independent, malformed catalogs rejected', () => {
    const entries = { hello: 'hello' };
    const a = createAirI18n({ fallbackLocale: 'en', catalogs: { en: entries } });
    entries.hello = 'mutated';
    assert.equal(a.t('hello'), 'hello');
    const b = make();
    b.setLocale('zh');
    assert.equal(a.locale, 'en');
    for (const catalogs of [{ en: { n: { one: 'one' } } }, { EN: {}, en: {} }, { zh: {} }, { en: { n: { other: 'x', invalid: 'y' } } }]) {
        assert.throws(() => createAirI18n({ fallbackLocale: 'en', catalogs }), { code: 'AIR_E_I18N' });
    }
});
