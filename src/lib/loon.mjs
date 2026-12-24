/**
 * Loon 的平台轉接層。Loon 的 bundle 在建置時把所有對 `lib/surge.mjs` 的匯入換成這個檔案（rollup.config.mjs）。
 * 依據 Loon 的 Script API 文件（Script_script_api.md）；文件沒寫的地方在註解標明「文件沒寫」。
 *
 * 與 Surge 相同、直接沿用 surge.mjs 的部分：
 * - Console / redact / registerSecret：Loon 只列出 `console.log`（§2.1，一次一個主要參數），
 *   Console.log 本來就只呼叫 `console.log` 一次、且輸出前先遮蔽授權碼。
 * - createDone：每次執行只呼叫一次 `$done`（§1.1）。注意 Loon 的 HTTP 腳本呼叫 `$done()`（沒有參數）
 *   代表「中斷請求」（Script.md「http-request」），所以 entry.mjs 在 HTTP 腳本一律傳物件（失敗時 `{}`）。
 * - readStore / writeStore / deleteStore：`$persistentStore.read(key)` 與 `write(value, key)` 的簽章相同；
 *   刪除單一鍵是 `write(null, key)`（§5.1：undefined 或 null 可刪除指定鍵）。**絕不呼叫 `$persistentStore.remove()`**：
 *   它會清空所有腳本儲存的資料（§5.3）。
 *
 * 與 Surge 不同、在這裡覆寫的部分：`httpRequest`（逾時單位、二進位回應、TLS 驗證）與 `notify`（簽章）。
 */
import { Console, DEFAULT_TIMEOUT_SECONDS } from "./surge.mjs";

export { Console, DEFAULT_TIMEOUT_SECONDS, deleteStore, readStore, redact, registerSecret, StoreKeys, UPSTREAM_TIMEOUT_SECONDS, writeStore } from "./surge.mjs";

/**
 * 建立只會呼叫一次 `$done` 的函式（§1.1：每次執行只應呼叫一次）；`$done` 拋例外時吞掉並記錄。
 * 與 Surge 版的差別：沒有結果時呼叫 `$done()`（不帶參數），不傳明確的 `undefined`。
 * Loon 文件把 `$done()` 當成 cron 腳本的結束方式（§11.1），而 HTTP 腳本的 `$done()` 代表中斷請求（Script.md），
 * 所以兩者要分得清楚：這裡保證「沒有結果」就是真正的無參數呼叫，HTTP 腳本一律由 entry.mjs 傳物件。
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
            if (result === undefined) $done();
            else $done(result);
        } catch (error) {
            Console.error("$done", error?.message ?? String(error));
        }
    };
}

/**
 * 秒轉毫秒。Loon 的 `$httpClient` 逾時以毫秒計、預設 5000（§7.2），Surge 則以秒計；
 * 呼叫端（`UPSTREAM_TIMEOUT_SECONDS` 等）一律用秒，換算只在這一處做。
 * @param {unknown} seconds
 * @returns {number}
 */
export function toMilliseconds(seconds) {
    const value = Number(seconds);
    return Number.isFinite(value) && value > 0 ? Math.round(value * 1000) : DEFAULT_TIMEOUT_SECONDS * 1000;
}

function toBytes(data) {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return undefined;
}

/**
 * 以 Promise 包裝 `$httpClient[method]`，回傳形狀與 Surge 版相同：
 * `{ ok, status, statusCode, headers, body, bodyBytes? }`。逾時一律以秒傳入（見 toMilliseconds）。
 *
 * 與 Surge 版的差異：
 * - 一律送出 `binary-mode: true`，再自己解碼。文件寫「`binary-mode` 或回應無法轉成 UTF-8 時 data 是 Uint8Array，
 *   其他情況是字串」（§7.3），Range 請求（QPESUMS）取到的區段可能切在多位元組字元中間，
 *   不強制二進位的話，同一個呼叫有時回字串、有時回 Uint8Array。呼叫端沒要求 `binary-mode` 時，
 *   這裡以寬鬆的 UTF-8 解碼（不合法的位元組換成 U+FFFD）後回傳字串；要求時回傳 Uint8Array 並放進 bodyBytes。
 * - 明確送出 `insecure: false`。文件寫 `insecure` 預設為 true，即允許不受信任的 TLS 憑證（§7.2）；
 *   請求會帶 CWA 與環境部的授權碼，必須驗證憑證，這也與 Surge 預設行為一致。
 * - 沒有寫 `node`：沿用目前的路由（§7.2）。
 *
 * @param {{url: string, method?: string, headers?: Record<string, string>, body?: string | Uint8Array, timeout?: number, "auto-redirect"?: boolean, "binary-mode"?: boolean}} options
 * @returns {Promise<{ok: boolean, status: number, statusCode: number, headers: Record<string, string>, body: string | Uint8Array | undefined, bodyBytes?: Uint8Array}>}
 */
export function httpRequest(options) {
    const { method = options.body === undefined ? "GET" : "POST", timeout, "binary-mode": wantsBytes = false, ...rest } = options;
    const request = { ...rest, timeout: toMilliseconds(timeout ?? DEFAULT_TIMEOUT_SECONDS), "binary-mode": true, insecure: false };
    return new Promise((resolve, reject) => {
        $httpClient[method.toLowerCase()](request, (error, response, data) => {
            if (error) {
                // 文件寫 error「通常为错误字符串」（§7.3）；其他形狀盡量取出 message。
                const message = typeof error === "string" ? error : (error?.message ?? String(error));
                reject(error instanceof Error ? error : new Error(message));
                return;
            }
            const status = Number(response?.status);
            const bytes = toBytes(data);
            let body = data;
            if (bytes !== undefined && !wantsBytes) body = new TextDecoder().decode(bytes);
            else if (bytes !== undefined) body = bytes;
            const result = { ...response, ok: status >= 200 && status < 300, status, statusCode: status, body };
            if (wantsBytes && bytes !== undefined) result.bodyBytes = bytes;
            resolve(result);
        });
    });
}

/**
 * 發送系統通知。Loon 的簽章是 `$notification.post(title, subtitle, content, [attach], [delay])`（§6.1），
 * `attach` 是字串（點擊開啟的連結）或 `{ openUrl, mediaUrl, clipboard }`；`delay` 以毫秒計。
 * Surge 的 `{ sound, url, action, "auto-dismiss" }` 在 Loon 只有 `url` 有對應（`openUrl`）；
 * 其餘欄位 Loon 文件沒寫，直接捨棄。通知最終是否顯示還取決於系統通知權限與 Loon 的通知設定（§6.1）。
 * @param {string} title
 * @param {string} [subtitle]
 * @param {string} [body]
 * @param {{sound?: boolean, url?: string, action?: string, "auto-dismiss"?: boolean}} [options]
 * @returns {void}
 */
export function notify(title, subtitle = "", body = "", options = {}) {
    if (typeof options?.url === "string" && options.url !== "") $notification.post(title, subtitle, body, { openUrl: options.url });
    else $notification.post(title, subtitle, body);
    Console.log("📣 系統通知", title, subtitle, body);
}
