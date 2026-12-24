import path from "node:path";
import { fileURLToPath } from "node:url";
import { nodeResolve } from "@rollup/plugin-node-resolve";
import terser from "@rollup/plugin-terser";
import pkg from "./package.json" with { type: "json" };

const utilShim = fileURLToPath(new URL("./src/lib/util-shim.mjs", import.meta.url));
const srcPath = relative => fileURLToPath(new URL(`./src/${relative}`, import.meta.url));

/**
 * `@nsnanocat/flatbuffer-root` 依賴 `@nsnanocat/util`，而 util 的入口在載入時就會改寫 `$argument`
 * 並在 DEBUG 記錄整份內容（含授權碼）。這裡把 `@nsnanocat/util` 解析成只匯出我們 Console 的 shim，
 * bundle 內不含 util；flatbuffer-root 若改用其他匯出，rollup 會因缺匯出而建置失敗。
 */
const replaceUtil = {
    name: "replace-nsnanocat-util",
    resolveId(source) {
        if (source === "@nsnanocat/util") return utilShim;
        if (source.startsWith("@nsnanocat/util/")) this.error(`不支援 ${source}：bundle 只允許經由 shim 使用 @nsnanocat/util 的 Console`);
        return null;
    },
};

/**
 * Loon 的 bundle 把兩個平台相關的模組換成 Loon 版本；其餘原始碼與 Surge 的 bundle 共用。
 * - src/lib/surge.mjs（腳本 API 轉接）→ src/lib/loon.mjs
 * - src/lib/settings.mjs（`$argument` 字串）→ src/lib/settings.loon.mjs（`$argument` 物件）
 * loon.mjs 自己要匯入 surge.mjs 沿用共同的部分，所以來自 loon.mjs 的匯入不換。
 */
const loonReplacements = new Map([
    [srcPath("lib/surge.mjs"), srcPath("lib/loon.mjs")],
    [srcPath("lib/settings.mjs"), srcPath("lib/settings.loon.mjs")],
]);
const loonPlatform = {
    name: "loon-platform",
    resolveId(specifier, importer) {
        if (!importer || !specifier.startsWith(".") || importer === srcPath("lib/loon.mjs")) return null;
        return loonReplacements.get(path.resolve(path.dirname(importer), specifier)) ?? null;
    },
};

const bundle = (name, platformPlugins = []) => ({
    input: `./src/${name}.js`,
    output: {
        file: `./dist/${name}.bundle.js`,
        format: "es",
        banner: chunk => `console.log('Date: ${new Date().toLocaleString("zh-CN", { timeZone: "PRC" })}');\nconsole.log('Version: ${pkg.version}');\nconsole.log('${chunk.fileName}');\nconsole.log('${pkg.displayName}');\n/* ${pkg.homepage} */`,
    },
    plugins: [...platformPlugins, replaceUtil, nodeResolve(), terser()],
});

export default [bundle("request"), bundle("response"), bundle("notify"), bundle("loon.request", [loonPlatform]), bundle("loon.response", [loonPlatform]), bundle("loon.notify", [loonPlatform])];
