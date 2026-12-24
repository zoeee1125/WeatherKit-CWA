/**
 * Surge 腳本 API 的薄封裝（手冊 scripting_api.md）。直接使用 Surge 的全域 `$done`、`$httpClient`、
 * `$persistentStore`、`$notification` 與 `console`，不經過任何跨平台相容層。
 */

/**
 * `$httpClient` 的預設逾時（秒）。手冊 scripting_api.md「$httpClient」：`timeout` 以秒為單位，預設 5 秒。
 * 呼叫端若自帶 `timeout`，一律當成秒數原樣交給 Surge，不再猜測是不是毫秒。
 */
export const DEFAULT_TIMEOUT_SECONDS = 5;

/**
 * 對 CWA、環境部與 QPESUMS 的單次請求逾時（秒）。
 * 一次刷新最多有十幾個請求，且 response 腳本整體只有 20 秒（排隊時間也算在內），
 * 單次請求拖到 20 秒就等於整支腳本被終止；6 秒夠一般的網路抖動，慢過頭的來源則放棄、保留 Apple 原值。
 * Per-request timeout, in seconds, for CWA, MOENV and QPESUMS. One refresh issues up to a dozen
 * requests under a 20 s script limit, so a request left to run for 20 s would take the whole script down.
 */
export const UPSTREAM_TIMEOUT_SECONDS = 6;

/***************** 遮蔽 *****************/

const secrets = new Set();

/**
 * 註冊需要從日誌遮蔽的祕密（例如授權碼）。空值忽略。
 * @param {unknown} value
 * @returns {void}
 */
export function registerSecret(value) {
    const secret = String(value ?? "").trim();
    if (secret) secrets.add(secret);
}

/**
 * 把已註冊的祕密（含 encodeURIComponent 與 URLSearchParams 的編碼形式）與 URL query 中
 * `Authorization=`、`api_key=` 的值換成 `***`。
 * @param {unknown} text
 * @returns {string}
 */
export function redact(text) {
    let output = String(text);
    const forms = new Set();
    for (const secret of secrets) {
        forms.add(secret);
        forms.add(encodeURIComponent(secret));
        forms.add(new URLSearchParams({ s: secret }).toString().slice(2));
    }
    // 長的先換，避免較短的形式先換掉一部分而漏掉其餘。
    for (const form of [...forms].sort((a, b) => b.length - a.length)) output = output.split(form).join("***");
    return output.replace(/([?&](?:Authorization|api_key)=)[^&#\s"'<>]*/gi, "$1***");
}

/***************** 日誌 *****************/

const LogLevels = ["OFF", "ERROR", "WARN", "INFO", "DEBUG", "ALL"];
let level = LogLevels.indexOf("WARN");

/**
 * 日誌工具（debug/info/warn/error/log 與 logLevel）。
 * 等級 OFF/ERROR/WARN/INFO/DEBUG/ALL，預設 WARN。所有輸出在交給 `console.log` 前一律經過 redact()。
 */
export class Console {
    /** @returns {"OFF"|"ERROR"|"WARN"|"INFO"|"DEBUG"|"ALL"} */
    static get logLevel() {
        return LogLevels[level];
    }

    /**
     * 數字 0–5 或字串（不分大小寫）；其餘值一律當成 WARN。
     * @param {number|string|undefined} value
     */
    static set logLevel(value) {
        const index = typeof value === "number" ? value : LogLevels.indexOf(String(value).toUpperCase());
        level = Number.isInteger(index) && index >= 0 && index < LogLevels.length ? index : LogLevels.indexOf("WARN");
    }

    static debug(...messages) {
        if (level < 4) return;
        Console.log(...messages.map(message => `🅱️ ${message}`));
    }

    static info(...messages) {
        if (level < 3) return;
        Console.log(...messages.map(message => `ℹ️ ${message}`));
    }

    static warn(...messages) {
        if (level < 2) return;
        Console.log(...messages.map(message => `⚠️ ${message}`));
    }

    static error(...messages) {
        if (level < 1) return;
        Console.log(...messages.map(message => `❌ ${message}`));
    }

    /** 除了 OFF 以外都輸出；物件以 JSON 輸出。 */
    static log(...messages) {
        if (level === 0) return;
        const lines = messages.map(message => {
            if (typeof message !== "object" || message === null) return String(message);
            try {
                return JSON.stringify(message);
            } catch {
                return String(message);
            }
        });
        console.log(redact(["", ...lines].join("\n")));
    }
}

/***************** $done *****************/

/**
 * 建立只會呼叫一次 `$done` 的函式。手冊 scripting_api.md「$done」：每支腳本必須恰好呼叫一次，
 * 額外的呼叫會被忽略；這裡自己也擋掉並記 debug。`$done` 本身拋例外時吞掉並記錄，不讓例外往外傳。
 * 每次腳本執行（入口的 run 函式）各建立一個。
 * @returns {(result?: object) => void}
 */
export function createDone() {
    let called = false;
    return result => {
        if (called) {
            Console.debug("$done 已呼叫過，略過這次呼叫");
            return;
        }
        called = true;
        try {
            $done(result);
        } catch (error) {
            Console.error("$done", error?.message ?? String(error));
        }
    };
}

/***************** $httpClient *****************/

/**
 * 以 Promise 包裝 `$httpClient[method]`。
 *
 * 回傳形狀：`{ ok, status, statusCode, headers, body, bodyBytes }`。
 * `binary-mode: true` 時 body 是 Uint8Array（手冊：iOS 5.4.1+），並同步放進 bodyBytes。
 * 不依 Accept 自動推斷 binary-mode：目前的呼叫端（CWA、環境部 JSON 與 QPESUMS Range 文字）都要字串。
 * callback 的 error 是字串（手冊），包成 Error 後 reject。
 *
 * @param {{url: string, method?: string, headers?: Record<string, string>, body?: string | Uint8Array, timeout?: number, "auto-redirect"?: boolean, "binary-mode"?: boolean}} options
 * @returns {Promise<{ok: boolean, status: number, statusCode: number, headers: Record<string, string>, body: string | Uint8Array | undefined, bodyBytes?: Uint8Array}>}
 */
export function httpRequest(options) {
    const { method = options.body === undefined ? "GET" : "POST", ...request } = options;
    request.timeout ??= DEFAULT_TIMEOUT_SECONDS;
    return new Promise((resolve, reject) => {
        $httpClient[method.toLowerCase()](request, (error, response, data) => {
            if (error) {
                reject(error instanceof Error ? error : new Error(String(error)));
                return;
            }
            const status = Number(response?.status);
            const result = { ...response, ok: status >= 200 && status < 300, status, statusCode: status, body: data };
            if (request["binary-mode"] === true && data !== undefined) result.bodyBytes = data;
            resolve(result);
        });
    });
}

/***************** $notification *****************/

/**
 * 發送系統通知（手冊 scripting_api.md「$notification」）。
 * @param {string} title
 * @param {string} [subtitle]
 * @param {string} [body]
 * @param {{sound?: boolean, url?: string, action?: string, "auto-dismiss"?: boolean}} [options]
 * @returns {void}
 */
export function notify(title, subtitle = "", body = "", options = {}) {
    $notification.post(title, subtitle, body, options);
    Console.log("📣 系統通知", title, subtitle, body);
}

/***************** $persistentStore *****************/

/**
 * 本專案用到的儲存鍵。`$persistentStore` 只放快取，不放設定；每個鍵只讀寫自己的值。
 * - LastLocation：最近一次天氣查詢的位置 JSON `{latitude, longitude, name, updatedAt}`（Request 寫、Notify 讀）。
 * - RainAlertCooldown：上次降雨通知的毫秒時間戳（Notify）。
 * - RainOnsetPrefix：每個地點一個鍵，`WeatherKitCWA.RainOnset.<lat>_<lon>`（RainAnchor）。
 */
export const StoreKeys = Object.freeze({
    LastLocation: "WeatherKitCWA.LastLocation",
    RainAlertCooldown: "WeatherKitCWA.RainAlertCooldown",
    RainOnsetPrefix: "WeatherKitCWA.RainOnset.",
});

/** 鍵只能用英數字與 `._-`（手冊：不可含路徑分隔字元）。 */
const StoreKeyPattern = /^[A-Za-z0-9._-]+$/;

function assertStoreKey(key) {
    if (typeof key !== "string" || !StoreKeyPattern.test(key)) throw new TypeError(`不合法的儲存鍵: ${key}`);
}

/**
 * 讀取明確鍵名的 JSON 值；不存在或 JSON 壞掉都回傳 null。
 * @param {string} key
 * @returns {any}
 */
export function readStore(key) {
    assertStoreKey(key);
    const raw = $persistentStore.read(key);
    if (typeof raw !== "string" || raw === "") return null;
    try {
        return JSON.parse(raw);
    } catch {
        Console.warn("readStore", `${key} 的內容不是 JSON，當成不存在`);
        return null;
    }
}

/**
 * 以 JSON 字串寫入明確鍵名。
 * @param {string} key
 * @param {unknown} value
 * @returns {boolean}
 */
export function writeStore(key, value) {
    assertStoreKey(key);
    return $persistentStore.write(JSON.stringify(value), key);
}

/**
 * 刪除明確鍵名（手冊：寫入 null 即刪除）。
 * @param {string} key
 * @returns {boolean}
 */
export function deleteStore(key) {
    assertStoreKey(key);
    return $persistentStore.write(null, key);
}
