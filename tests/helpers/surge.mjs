import { registerHooks } from "node:module";
import { params } from "../../config/params.mjs";
import { parseSettings } from "../../src/lib/settings.mjs";

/**
 * 測試用的 Surge 環境。要在動態 `import()` 任何 src/ 模組之前先匯入這個檔案
 * （靜態 import 會在同一輪就被解析，來不及套用 hook）。
 *
 * resolve hook 與 rollup.config.mjs 的 replace-nsnanocat-util 外掛一致：把 `@nsnanocat/util`
 * 解析成只匯出 Console 的 shim（src/lib/util-shim.mjs）。沒有它，@nsnanocat/flatbuffer-root
 * 會載入真正的 util，載入時就把 `$argument` 字串改寫成物件。
 */
const shim = new URL("../../src/lib/util-shim.mjs", import.meta.url).href;
registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "@nsnanocat/util") return { url: shim, shortCircuit: true };
        return nextResolve(specifier, context);
    },
});

/**
 * 把 `{ 參數名稱: 值 }` 組成 Surge 代入後的 `$argument` 字串。
 * 預設 `LogLevel=OFF`，測試輸出才不會被日誌洗版；`DataSets` 可傳陣列（以 `|` 連接）。
 * @param {Record<string, string | string[]>} [overrides]
 * @returns {string}
 */
export function argumentFor(overrides = {}) {
    const values = { LogLevel: "OFF", ...overrides };
    return Object.entries(values)
        .map(([name, value]) => `${name}=${Array.isArray(value) ? value.join("|") : value}`)
        .join("&");
}

/** 預設設定（不給 `$argument`）。 */
export function defaultSettings() {
    return parseSettings(undefined, { warn() {} });
}

/** 所有模組參數的預設值對照表（名稱 → 預設字串）。 */
export const defaultArguments = Object.fromEntries(params.map(param => [param.name, Array.isArray(param.default) ? param.default.join("|") : param.default]));

/**
 * 以給定的 `$argument` 執行 callback，結束後還原。
 * @template T
 * @param {string | undefined} argument
 * @param {() => Promise<T> | T} callback
 * @returns {Promise<T>}
 */
export async function withArgument(argument, callback) {
    const original = globalThis.$argument;
    globalThis.$argument = argument;
    try {
        return await callback();
    } finally {
        globalThis.$argument = original;
    }
}

/**
 * 以 Map 實作的 `$persistentStore`，並記錄每次呼叫（確認都帶明確鍵名）。
 * @returns {{ read: Function, write: Function, data: Map<string, string>, calls: { op: string, key: unknown, data?: unknown }[] }}
 */
export function createStore() {
    const data = new Map();
    const calls = [];
    return {
        data,
        calls,
        read(key) {
            calls.push({ op: "read", key });
            return data.has(key) ? data.get(key) : null;
        },
        write(value, key) {
            calls.push({ op: "write", key, data: value });
            if (value === null) data.delete(key);
            else data.set(key, value);
            return true;
        },
    };
}

/** 安裝 Surge 全域變數；回傳記憶體版 store。 */
export function installSurge({ argument = argumentFor() } = {}) {
    const store = createStore();
    globalThis.$environment = { "surge-version": "test" };
    globalThis.$persistentStore = store;
    globalThis.$argument = argument;
    return store;
}

export const store = installSurge();
