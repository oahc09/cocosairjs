const number = (min, max, unit) => ({ type: 'number', min, max, unit });
const int = (min, max, unit) => ({ ...number(min, max, unit), type: 'integer' });
const oneOf = (...values) => ({ type: 'enum', values });
const id = { type: 'id' };
const role = oneOf('core', 'accent', 'ambient', 'contact');
const object = (fields) => ({ type: 'object', fields });
const list = (min, max, items) => ({ type: 'array', min, max, items });
const optional = (rule) => ({ ...rule, optional: true });

export const SPEC_BYTES = 65536;
export const SPEC = object({
    schema: oneOf('air-vfx-spec/1'),
    seed: int(0, 0xffffffff, 'unsigned 32-bit authoring seed'),
    duration: number(0.001, 30, 'seconds; emitters stop emitting at this time'),
    budget: object({
        layers: int(1, 16, 'total layers'),
        tracks: int(0, 64, 'total scalar segments'),
        particles: int(0, 4096, 'sum of native capacities'),
        trailParticles: int(0, 256, 'sum of capacities with trails'),
    }),
    layers: list(1, 16, {
        type: 'choice',
        field: 'kind',
        variants: {
            motion: object({
                id,
                role,
                effect: optional(id),
                curves: list(
                    1,
                    8,
                    object({
                        target: id,
                        keys: list(
                            2,
                            16,
                            object({
                                time: number(0, 30, 'seconds'),
                                value: number(-100000, 100000, 'host scalar units'),
                                ease: optional(oneOf('linear', 'outCubic')),
                            }),
                        ),
                    }),
                ),
            }),
            particles: object({
                id,
                role,
                effect: optional(id),
                backend: oneOf('cpu', 'gpu'),
                capacity: int(1, 4096, 'native particle slots'),
                rate: number(0, 512, 'particles per second'),
                lifetime: number(0.01, 8, 'seconds after emission'),
                size: number(0.001, 10, 'world units'),
                speed: number(0, 50, 'world units per second'),
                offset: optional(number(0, 1, 'seeded symmetric local X offset in world units')),
                trail: optional(
                    object({
                        lifetime: number(0.01, 1, 'seconds; CPU particles only'),
                        width: number(0.01, 1, 'native width ratio'),
                    }),
                ),
            }),
        },
    }),
});

function freeze(rule) {
    if (rule.type === 'object' || rule.type === 'choice') {
        const children = rule.fields ?? rule.variants;
        Object.values(children).forEach(freeze);
        Object.freeze(children);
    } else if (rule.type === 'array') freeze(rule.items);
    else if (rule.type === 'enum') Object.freeze(rule.values);
    return Object.freeze(rule);
}
freeze(SPEC);

export const SEMANTICS = Object.freeze([
    'IDs are 1–48 ASCII characters, starting with a letter, followed by letters, numbers, underscores or hyphens; names are case-sensitive.',
    'Layer IDs and logical motion targets must be unique within a spec. A host must not alias one native property under multiple logical targets.',
    'The first curve key is at zero and has no easing. Later times strictly increase and cannot exceed duration; easing applies to the segment arriving at that key.',
    'GPU native particles do not support trails. No automatic CPU fallback.',
    'Layer, segment, particle-slot and trail-slot totals must fit their declared budgets.',
    'The seed controls only particle-emitter authoring placement. The native processor uses its own randomness; this is not a deterministic particle replay contract.',
    'Effect IDs resolve through an explicit host catalog of compiled Effect JSON artifacts. Use existing shader preflight before binding host-owned materials; spec validation is not shader validation.',
]);
