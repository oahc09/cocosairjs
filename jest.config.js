// Cocos AIR - jest config (Phase 16 smoke tests). jsdom + HEADLESS render mode.
module.exports = {
    preset: 'ts-jest',
    testEnvironment: 'jsdom',
    // The frozen rendering-contract evidence contains a historical copy of the package manifest.
    // Keep it on disk for evidence readers, but never index that copied source as a live Jest module.
    modulePathIgnorePatterns: [
        '<rootDir>/build/reports/',
        '<rootDir>/docs/evidence/examples/rendering-contracts/sources/',
    ],
    setupFiles: ['<rootDir>/test/setup-dom.js', '<rootDir>/test/setup-engine.js'],
    testMatch: [
        '<rootDir>/test/unit/*.test.ts',
        '<rootDir>/test/contract/*.test.ts',
        '<rootDir>/test/evidence/*.test.ts',
        '<rootDir>/test/smoke/*.test.ts',
    ],
    transform: {
        '^.+\\.tsx?$': [
            'ts-jest',
            {
                diagnostics: false,
                isolatedModules: true,
                tsconfig: '<rootDir>/test/tsconfig.jest.json',
            },
        ],
        '^.+\\.js$': 'babel-jest',
    },
    // 源码入口与构建入口导出面对齐后，spine/dragon-bones/physics 后端等
    // @cocos/* ESM 依赖会进入 jest 图；放行其 babel 转译（默认忽略 node_modules）。
    transformIgnorePatterns: ['/node_modules/(?!@cocos/)'],
    moduleNameMapper: {
        '^pal/worker$': '<rootDir>/src/air/platform/worker-web.ts',
        '^cocosair$': '<rootDir>/src/index.ts',
        '^internal:constants$': '<rootDir>/test/stubs/internal-constants.ts',
        '^internal:native$': '<rootDir>/src/cocos/native-binding/impl.ts',
        '^cc.decorator$': '<rootDir>/src/cocos/core/data/decorators/index.ts',
        '^@cocos/engine/(.*)$': '<rootDir>/src/$1',
        '^pal/audio$': '<rootDir>/src/pal/audio/web/player.js',
        '^pal/system-info$': '<rootDir>/src/pal/system-info/web/system-info.js',
        '^pal/screen-adapter$': '<rootDir>/src/pal/screen-adapter/web/screen-adapter.js',
        '^pal/input$': '<rootDir>/src/pal/input/web/index.js',
        '^pal/env$': '<rootDir>/src/pal/env/web/env.js',
        '^pal/pacer$': '<rootDir>/src/pal/pacer/pacer-web.js',
        '^pal/wasm$': '<rootDir>/test/stubs/pal-wasm.ts',
        '^pal/minigame$': '<rootDir>/src/pal/minigame/non-minigame.js',
    },
    globals: {
        CC_TEST: true,
        'ts-jest': {
            tsconfig: '<rootDir>/test/tsconfig.jest.json',
            diagnostics: false,
            isolatedModules: true,
        },
    },
    testTimeout: 30000,
};
