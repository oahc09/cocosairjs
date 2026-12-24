"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TIDE_BOSSES = exports.TIDE_ENEMIES = exports.TIDE_MAPS = exports.TIDE_ROLES = exports.TIDE_PASSIVES = exports.TIDE_WEAPONS = exports.STAR_TIDE_DURATION = exports.STAR_TIDE_HZ = void 0;
// Original, engine-independent catalog. Runtime renders it through CocosAirJS.
exports.STAR_TIDE_HZ = 30;
exports.STAR_TIDE_DURATION = 20 * 60 * exports.STAR_TIDE_HZ;
exports.TIDE_WEAPONS = [
    { id: 'starlance', en: 'Star Lance', zh: '星枪', mode: 'bolt', interval: 22, damage: 14, range: 480, count: 1, speed: 17 },
    { id: 'meteor-fan', en: 'Meteor Fan', zh: '流星扇', mode: 'spread', interval: 36, damage: 8, range: 340, count: 5, speed: 14 },
    { id: 'comet-needle', en: 'Comet Needle', zh: '彗星针', mode: 'pierce', interval: 28, damage: 9, range: 640, count: 1, speed: 24 },
    { id: 'halo-nova', en: 'Halo Nova', zh: '光环新星', mode: 'ring', interval: 55, damage: 22, range: 135, count: 1, speed: 0 },
    { id: 'ion-link', en: 'Ion Link', zh: '离子链', mode: 'chain', interval: 47, damage: 12, range: 240, count: 4, speed: 0 },
    { id: 'gravity-pulse', en: 'Gravity Pulse', zh: '引力脉冲', mode: 'pulse', interval: 64, damage: 28, range: 220, count: 1, speed: 0 },
    { id: 'orbiter', en: 'Orbiter', zh: '轨卫', mode: 'orbit', interval: 13, damage: 6, range: 75, count: 3, speed: 0 },
    { id: 'rift-mine', en: 'Rift Seed', zh: '裂隙种子', mode: 'trap', interval: 54, damage: 36, range: 95, count: 1, speed: 0 },
    { id: 'sunray', en: 'Sunray', zh: '日冕束', mode: 'beam', interval: 45, damage: 17, range: 520, count: 1, speed: 0 },
    { id: 'crescent', en: 'Crescent', zh: '月弧', mode: 'return', interval: 39, damage: 11, range: 300, count: 1, speed: 11 },
    { id: 'quasar', en: 'Quasar Swarm', zh: '类星群', mode: 'burst', interval: 43, damage: 7, range: 400, count: 6, speed: 13 },
    { id: 'frost-star', en: 'Frost Star', zh: '霜星', mode: 'slow', interval: 31, damage: 8, range: 360, count: 1, speed: 10 },
];
exports.TIDE_PASSIVES = [
    { id: 'damage', en: 'Solar Core', zh: '日核', max: 5, step: 0.15 },
    { id: 'cooldown', en: 'Fast Orbit', zh: '高速轨道', max: 5, step: 0.09 },
    { id: 'speed', en: 'Vector Drive', zh: '矢量驱动', max: 5, step: 0.1 },
    { id: 'maxHp', en: 'Hull', zh: '舱壁', max: 5, step: 12 },
    { id: 'armor', en: 'Shield Mesh', zh: '护盾网', max: 5, step: 1 },
    { id: 'magnet', en: 'Crystal Magnet', zh: '晶体磁场', max: 5, step: 25 },
    { id: 'regen', en: 'Repair Beam', zh: '维修光束', max: 5, step: 1 },
    { id: 'area', en: 'Wide Field', zh: '扩散场', max: 5, step: 0.12 },
    { id: 'projectile', en: 'Extra Star', zh: '额外星芒', max: 3, step: 1 },
    { id: 'xp', en: 'Learning Lens', zh: '学习棱镜', max: 5, step: 0.12 },
    { id: 'pierce', en: 'Photon Edge', zh: '光子锋', max: 3, step: 1 },
    { id: 'dash', en: 'Inertia Cell', zh: '惯性电池', max: 4, step: 0.1 },
];
exports.TIDE_ROLES = [
    { id: 'navigator', en: 'Navigator', zh: '巡星者', hp: 100, speed: 4.8, armor: 0, weapon: 'starlance' },
    { id: 'escort', en: 'Escort', zh: '护航者', hp: 130, speed: 4.0, armor: 2, weapon: 'halo-nova' },
    { id: 'comet', en: 'Comet', zh: '彗星客', hp: 80, speed: 6.0, armor: 0, weapon: 'comet-needle' },
];
exports.TIDE_MAPS = [
    { id: 'lunar-basin', en: 'Lunar Basin', zh: '月面盆地', halfWidth: 1024, halfHeight: 768, spawnRadius: 540, pace: 1 },
    { id: 'nebula-drift', en: 'Nebula Drift', zh: '星云漂流', halfWidth: 1280, halfHeight: 900, spawnRadius: 650, pace: 1.15 },
];
exports.TIDE_ENEMIES = [
    { id: 'dust', en: 'Dustling', zh: '星尘虫', hp: 14, speed: 0.9, radius: 12, damage: 4, xp: 3, startMinute: 0, motion: 'seek' },
    { id: 'skitter', en: 'Skitter', zh: '游掠者', hp: 20, speed: 1.8, radius: 10, damage: 6, xp: 4, startMinute: 1, motion: 'zigzag' },
    { id: 'shell', en: 'Shell', zh: '星壳', hp: 65, speed: 0.7, radius: 20, damage: 10, xp: 8, startMinute: 3, motion: 'seek' },
    { id: 'spark', en: 'Spark', zh: '焰点', hp: 22, speed: 2.1, radius: 11, damage: 7, xp: 5, startMinute: 4, motion: 'rush' },
    { id: 'whisk', en: 'Whisk', zh: '旋尾', hp: 42, speed: 1.2, radius: 15, damage: 8, xp: 7, startMinute: 5, motion: 'orbit' },
    { id: 'boulder', en: 'Boulder', zh: '陨块', hp: 100, speed: 0.8, radius: 24, damage: 13, xp: 12, startMinute: 6, motion: 'seek' },
    { id: 'shard', en: 'Shard', zh: '碎晶', hp: 50, speed: 2.3, radius: 12, damage: 10, xp: 8, startMinute: 8, motion: 'zigzag' },
    { id: 'flare', en: 'Flare', zh: '焰潮', hp: 79, speed: 1.8, radius: 17, damage: 13, xp: 11, startMinute: 10, motion: 'rush' },
    { id: 'wisp', en: 'Wisp', zh: '游星', hp: 95, speed: 1.5, radius: 18, damage: 15, xp: 14, startMinute: 12, motion: 'orbit' },
    { id: 'titan', en: 'Titan', zh: '巨星', hp: 190, speed: 1, radius: 27, damage: 20, xp: 22, startMinute: 15, motion: 'seek' },
];
exports.TIDE_BOSSES = [
    { id: 'crater-king', en: 'Crater King', zh: '环坑之王', hp: 750, speed: 1.25, radius: 35, damage: 20, xp: 80, startMinute: 5, motion: 'rush' },
    { id: 'nebula-queen', en: 'Nebula Queen', zh: '星云女王', hp: 1800, speed: 1.45, radius: 39, damage: 28, xp: 160, startMinute: 12, motion: 'orbit' },
    { id: 'eclipse-heart', en: 'Eclipse Heart', zh: '蚀日之心', hp: 3600, speed: 1.7, radius: 45, damage: 36, xp: 300, startMinute: 18, motion: 'zigzag' },
];
