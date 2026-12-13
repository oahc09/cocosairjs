/**
 * 导出面对齐守卫：源码入口 src/index.ts 与构建入口 src/exports/air.ts
 * 的 `export * from` 列表必须逐项同序一致。
 *
 * 背景：index.ts 注释声称与 air.ts 导出面一致，实际曾只 re-export
 * 11/32 个模块（缺 ui/graphics/physics-* 等），导致构建产物能
 * import { Button }、源码入口不能，测试被迫深路径导入。此守卫
 * 解析两个入口的导出列表断言一致，防止再次漂移；顺序也断言，
 * 因为物理后端注册是「后注册者胜出」，顺序即语义。
 */
import { readFileSync } from 'fs';
import { join } from 'path';

function exportModules(file: string): string[] {
    const source = readFileSync(join(__dirname, '..', '..', file), 'utf8');
    const modules: string[] = [];
    for (const match of source.matchAll(/export \* from '([^']+)';/g)) {
        // 归一化：'./exports/ui' / './ui' -> 'ui'；'./air' / '../air' -> 'air'
        modules.push(match[1].replace(/^\.\.?\//, '').replace(/^exports\//, ''));
    }
    return modules;
}

describe('source entry export parity', () => {
    test('src/index.ts mirrors src/exports/air.ts export list in order', () => {
        const sourceEntry = exportModules('src/index.ts');
        const bundleEntry = exportModules('src/exports/air.ts');
        expect(sourceEntry.length).toBeGreaterThan(0);
        expect(sourceEntry).toEqual(bundleEntry);
    });

    test('ui module (Button/Label) is exported from the source entry', () => {
        expect(exportModules('src/index.ts')).toContain('ui');
    });
});
