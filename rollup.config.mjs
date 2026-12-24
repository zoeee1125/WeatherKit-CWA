import { fileURLToPath } from "node:url";
import { nodeResolve } from "@rollup/plugin-node-resolve";
import terser from "@rollup/plugin-terser";
import pkg from "./package.json" with { type: "json" };

const utilShim = fileURLToPath(new URL("./src/lib/util-shim.mjs", import.meta.url));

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

const bundle = name => ({
    input: `./src/${name}.js`,
    output: {
        file: `./dist/${name}.bundle.js`,
        format: "es",
        banner: chunk => `console.log('Date: ${new Date().toLocaleString("zh-CN", { timeZone: "PRC" })}');\nconsole.log('Version: ${pkg.version}');\nconsole.log('${chunk.fileName}');\nconsole.log('${pkg.displayName}');\n/* ${pkg.homepage} */`,
    },
    plugins: [replaceUtil, nodeResolve(), terser()],
});

export default [bundle("request"), bundle("response"), bundle("notify")];
