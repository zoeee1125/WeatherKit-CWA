import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { loonArguments } from "../../config/loon.mjs";
import { params } from "../../config/params.mjs";

/**
 * 在「只有 Loon 文件列出的全域」的 node:vm 沙箱裡執行建置好的 Loon bundle。
 *
 * Loon 的 Script API 文件（Script_script_api.md「12. 公開 API 清單」）只列出：
 * console.log、setTimeout、setInterval、$loon、$script、$argument、$environment、$request、$response、
 * $config、$persistentStore、$notification、$httpClient、$utils、$crypto、$dns、$done。
 * 沙箱只放這些（bundle 用不到的 $config、$utils、$crypto、$dns 不放），`console` 只有 `log`，
 * 且沙箱建立後先確認 URL、URLSearchParams、TextEncoder、TextDecoder、clearTimeout 等 Web／Node 全域都不存在，
 * 才執行 bundle；bundle 自己的 polyfill 在這之後才會安裝。
 */

/** 文件沒有承諾的全域；沙箱裡必須不存在。 */
export const ABSENT_GLOBALS = ["URL", "URLSearchParams", "TextEncoder", "TextDecoder", "clearTimeout", "clearInterval", "structuredClone", "atob", "btoa", "queueMicrotask", "fetch", "performance", "process", "require", "Buffer", "window", "self", "global", "XMLHttpRequest", "AbortController"];

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const readBundle = name => readFile(new URL(`../../dist/${name}.bundle.js`, import.meta.url), "utf8");

/**
 * 建構 Loon `$argument` 物件：全部欄位預設，`LogLevel` 預設 OFF（測試輸出才不會被日誌洗版）。
 * 預設值與 Loon 的行為一致：`input` 沒填是 null，`select` 是第一個候選值，`switch` 是預設開關。
 * @param {Record<string, unknown>} [overrides]
 */
export function loonArgumentFor(overrides = {}) {
    const defaults = {};
    for (const argument of loonArguments(params)) {
        defaults[argument.name] = argument.control === "input" ? null : argument.control === "select" ? argument.choices[0] : argument.defaultOn;
    }
    return { ...defaults, LogLevel: "OFF", ...overrides };
}

/**
 * 假的 Loon `$httpClient`：依文件 §7.3，`binary-mode` 為 true 或內容不是合法 UTF-8 時 data 是 Uint8Array，其餘是字串。
 * 所有位元組在沙箱的 realm 內建立，與真正的 Loon 一致（跨 realm 的 `instanceof Uint8Array` 會失敗）。
 * @param {(request: {method: string, url: string, headers: Record<string, string>, options: any}) => {status?: number, headers?: Record<string, string>, body?: string | Uint8Array | Buffer, error?: string} | Promise<any>} handler
 */
export function createLoonHttp(handler) {
    const calls = [];
    const build = ({ binary }) => {
        const client = {};
        for (const method of ["get", "post", "head", "delete", "put", "options", "patch"]) {
            client[method] = (target, callback) => {
                const options = typeof target === "string" ? { url: target } : target;
                calls.push({ method, options: JSON.parse(JSON.stringify({ ...options, body: undefined })), body: options.body });
                Promise.resolve(handler({ method, url: options.url, headers: options.headers ?? {}, options })).then(result => {
                    if (result.error !== undefined) return callback(result.error, undefined, undefined);
                    const bytes = Buffer.from(result.body ?? "");
                    let text;
                    try {
                        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
                    } catch {
                        text = undefined;
                    }
                    const data = options["binary-mode"] === true || text === undefined ? binary(bytes) : text;
                    return callback(null, { status: result.status ?? 200, headers: result.headers ?? {} }, data);
                });
            };
        }
        return client;
    };
    return { build, calls };
}

/**
 * 以記憶體實作的 Loon `$persistentStore`；`remove()` 清空全部（文件 §5.3），並記錄呼叫，測試要確認從不呼叫。
 */
export function createLoonStore(initial = {}) {
    const data = new Map(Object.entries(initial));
    const calls = [];
    return {
        data,
        calls,
        read(key) {
            calls.push({ op: "read", key });
            return data.has(key) ? data.get(key) : null;
        },
        write(value, key) {
            calls.push({ op: "write", key, value });
            if (value === null || value === undefined) data.delete(key);
            else data.set(key, String(value));
            return true;
        },
        remove() {
            calls.push({ op: "remove" });
            data.clear();
            return true;
        },
    };
}

/**
 * @typedef {object} LoonRunOptions
 * @property {unknown} [argument] `$argument`（物件）
 * @property {object | ((helpers: {binary: (bytes: ArrayLike<number>) => Uint8Array}) => object)} [request]
 * @property {object | ((helpers: {binary: (bytes: ArrayLike<number>) => Uint8Array}) => object)} [response]
 * @property {{build: Function}} [http] createLoonHttp() 的結果
 * @property {ReturnType<typeof createLoonStore>} [store]
 * @property {number} [timeoutMs] 等 `$done` 的上限
 */

/**
 * @param {"loon.request" | "loon.response" | "loon.notify"} name
 * @param {LoonRunOptions} [options]
 */
export async function runLoonBundle(name, { argument = loonArgumentFor(), request, response, http = createLoonHttp(() => ({ error: "unexpected request" })), store = createLoonStore(), timeoutMs = 4000 } = {}) {
    const source = await readBundle(name);
    const logs = [];
    const doneCalls = [];
    const notifications = [];
    let finish;
    const finished = new Promise(resolve => {
        finish = resolve;
    });
    const sandbox = {
        console: { log: (...args) => logs.push(args) },
        setTimeout,
        setInterval,
        $loon: "iPhone15,2 18.0 3.5.1(983)",
        $script: { name: `test-${name}`, startTime: new Date() },
        $argument: argument,
        $persistentStore: store,
        $notification: {
            post: (...args) => {
                notifications.push(args);
            },
        },
        $done: (...args) => {
            doneCalls.push(args);
            finish();
        },
    };
    const context = vm.createContext(sandbox);
    for (const global of ABSENT_GLOBALS) assert.equal(vm.runInContext(`typeof ${global}`, context), "undefined", `沙箱不該有 ${global}`);
    const U8 = vm.runInContext("Uint8Array", context);
    const helpers = { binary: bytes => new U8(bytes) };
    const resolveValue = value => (typeof value === "function" ? value(helpers) : value);
    sandbox.$httpClient = http.build(helpers);
    if (request !== undefined) sandbox.$request = resolveValue(request);
    if (response !== undefined) sandbox.$response = resolveValue(response);

    vm.runInContext(source, context, { filename: `${name}.bundle.js` });
    await Promise.race([finished, sleep(timeoutMs)]);
    assert.ok(doneCalls.length > 0, `${name}：${timeoutMs} ms 內沒有呼叫 $done`);
    // 多等一輪，讓多餘的 $done 有機會出現。
    await sleep(40);
    return {
        context,
        /** $done 的每次呼叫（引數陣列），已轉成本 realm 的純資料；Uint8Array 保留成 Uint8Array。 */
        calls: doneCalls.map(args => args.map(plain)),
        /** 每次 console.log 的引數個數與內容。 */
        logs,
        logText: logs.map(args => args.map(String).join(" ")).join("\n"),
        notifications,
        store,
        http,
    };
}

/** 把沙箱 realm 的資料轉成本 realm 的純資料（Uint8Array 轉成本 realm 的 Uint8Array）。 */
function plain(value) {
    if (value === null || typeof value !== "object") return value;
    if (ArrayBuffer.isView(value)) return Uint8Array.from(value);
    if (Array.isArray(value)) return value.map(plain);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
}

/**
 * 以相同輸入執行 Surge 的 bundle（沙箱提供原生 URL 等全域，`$argument` 為字串），給等價性比對用。
 * @param {"request" | "response" | "notify"} name
 */
export async function runSurgeBundle(name, { argument, request, response, handler, store = createLoonStore(), timeoutMs = 4000 }) {
    const source = await readBundle(name);
    const doneCalls = [];
    let finish;
    const finished = new Promise(resolve => {
        finish = resolve;
    });
    const client = {};
    for (const method of ["get", "post", "head", "delete", "put", "options", "patch"]) {
        client[method] = (options, callback) => {
            Promise.resolve(handler({ method, url: options.url, headers: options.headers ?? {}, options })).then(result => {
                if (result.error !== undefined) return callback(result.error, undefined, undefined);
                return callback(null, { status: result.status ?? 200, headers: result.headers ?? {} }, Buffer.from(result.body ?? "").toString("utf8"));
            });
        };
    }
    const sandbox = {
        console: { log() {} },
        URL,
        URLSearchParams,
        TextEncoder,
        TextDecoder,
        setTimeout,
        clearTimeout,
        $environment: { "surge-version": "test" },
        $argument: argument,
        $persistentStore: store,
        $notification: { post() {} },
        $httpClient: client,
        $request: request,
        $response: response,
        $done: (...args) => {
            doneCalls.push(args);
            finish();
        },
    };
    vm.runInNewContext(source, sandbox, { filename: `${name}.bundle.js` });
    await Promise.race([finished, sleep(timeoutMs)]);
    assert.ok(doneCalls.length > 0, `${name}：${timeoutMs} ms 內沒有呼叫 $done`);
    await sleep(40);
    return { calls: doneCalls.map(args => args.map(plain)), store };
}
