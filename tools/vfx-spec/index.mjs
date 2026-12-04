import { SEMANTICS, SPEC } from './capabilities.mjs';

const ID = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/;
const isObject = (v) =>
    v !== null &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(v));

function shape(rule, value, path, fail, choiceField = null) {
    switch (rule.type) {
        case 'object':
            if (!isObject(value)) return fail(path, 'expected object');
            for (const name of Object.keys(value)) {
                if (name !== choiceField && !Object.hasOwn(rule.fields, name))
                    fail(path, 'unknown field ' + JSON.stringify(name));
            }
            for (const [name, field] of Object.entries(rule.fields)) {
                if (Object.hasOwn(value, name)) shape(field, value[name], path + '.' + name, fail);
                else if (!field.optional) fail(path + '.' + name, 'required field');
            }
            return;
        case 'choice': {
            const kind = isObject(value) && Object.hasOwn(value, rule.field) ? value[rule.field] : null;
            if (typeof kind !== 'string' || !Object.hasOwn(rule.variants, kind)) {
                return fail(path + '.' + rule.field, 'expected one of ' + Object.keys(rule.variants).join(', '));
            }
            return shape(rule.variants[kind], value, path, fail, rule.field);
        }
        case 'array':
            if (!Array.isArray(value) || value.length < rule.min || value.length > rule.max) {
                return fail(path, 'expected array length ' + rule.min + '–' + rule.max);
            }
            for (let i = 0; i < value.length; i++) shape(rule.items, value[i], path + '[' + i + ']', fail);
            return;
        case 'id':
            if (typeof value !== 'string' || !ID.test(value) || value.length !== value.trim().length)
                fail(path, 'invalid ID');
            return;
        case 'enum':
            if (!rule.values.includes(value)) fail(path, 'expected one of ' + rule.values.join(', '));
            return;
        case 'integer':
        case 'number':
            if (
                !Number.isFinite(value) ||
                (rule.type === 'integer' && !Number.isInteger(value)) ||
                value < rule.min ||
                value > rule.max
            )
                fail(path, 'expected ' + rule.type + ' in ' + rule.min + '–' + rule.max);
            return;
        default:
            throw Error('Unknown VFX capability rule ' + rule.type);
    }
}

export function validateAirVfxSpec(value) {
    const issues = [];
    const fail = (path, message) => {
        if (issues.length < 32) issues.push({ path, message });
    };
    shape(SPEC, value, '$', fail);
    if (issues.length) return { ok: false, issues };

    const totals = { layers: value.layers.length, tracks: 0, particles: 0, trailParticles: 0 };
    const ids = new Set(),
        targets = new Set(),
        effects = new Set();
    for (const [i, layer] of value.layers.entries()) {
        const at = '$.layers[' + i + ']';
        if (ids.has(layer.id)) fail(at + '.id', 'duplicate layer ID');
        ids.add(layer.id);
        if (layer.effect) effects.add(layer.effect);
        if (layer.kind === 'motion') {
            for (const [j, curve] of layer.curves.entries()) {
                const p = at + '.curves[' + j + ']';
                if (targets.has(curve.target)) fail(p + '.target', 'duplicate motion target');
                targets.add(curve.target);
                totals.tracks += curve.keys.length - 1;
                for (const [k, key] of curve.keys.entries()) {
                    const q = p + '.keys[' + k + ']';
                    if (!k && (key.time !== 0 || Object.hasOwn(key, 'ease')))
                        fail(q, 'first key must be zero, without easing');
                    if (k && key.time <= curve.keys[k - 1].time) fail(q + '.time', 'keys must strictly increase');
                    if (key.time > value.duration) fail(q + '.time', 'key exceeds effect duration');
                }
            }
        } else {
            totals.particles += layer.capacity;
            if (layer.trail) {
                totals.trailParticles += layer.capacity;
                if (layer.backend !== 'cpu') fail(at + '.trail', 'native GPU particles do not support trails');
            }
        }
    }
    for (const [key, used] of Object.entries(totals)) {
        if (used > value.budget[key]) fail('$.budget.' + key, 'uses ' + used + ', limit ' + value.budget[key]);
    }
    return issues.length ? { ok: false, issues } : { ok: true, totals, effects: [...effects].sort() };
}

function fieldRows(rule, path, out) {
    const field = (key, desc) => out.push('- ' + String.fromCharCode(96) + key + String.fromCharCode(96) + ': ' + desc);
    switch (rule.type) {
        case 'object':
            for (const [key, field] of Object.entries(rule.fields)) fieldRows(field, path + '.' + key, out);
            break;
        case 'choice':
            field(path + '.' + rule.field, 'required; ' + Object.keys(rule.variants).join(' / '));
            for (const [kind, variant] of Object.entries(rule.variants))
                fieldRows(variant, path + '(' + kind + ')', out);
            break;
        case 'array':
            field(path, rule.min + '–' + rule.max + ' items');
            fieldRows(rule.items, path + '[]', out);
            break;
        default: {
            const range =
                rule.type === 'enum'
                    ? rule.values.join(' / ')
                    : rule.min === undefined
                      ? rule.type
                      : rule.type + ' ' + rule.min + '–' + rule.max;
            field(path, (rule.optional ? 'optional; ' : 'required; ') + range + (rule.unit ? '; ' + rule.unit : ''));
        }
    }
}
export function renderFields() {
    const rows = ['## Fields', ''];
    fieldRows(SPEC, '$', rows);
    return [
        '# AirVfxSpec v1 fields',
        '',
        '<!-- Generated by node tools/vfx-spec/cli.mjs --fields. Do not edit field rows by hand. -->',
        '',
        ...rows,
        '',
        '## Rules across fields',
        '',
        ...SEMANTICS.map((s) => '- ' + s),
        '',
        'See [authoring and verification](./vfx-visual-review.md) for phase review. This source tool is not an installed SDK format or a Godot import path.',
        '',
    ].join('\n');
}
