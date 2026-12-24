/**
 * 資料槽的執行工具：整體截止時間與資料隔離。
 * Helpers for running one data slot: an overall deadline and data isolation.
 */

/**
 * 每個資料槽（以及 request 腳本的警特報路徑）的整體截止時間（秒）。
 * 模組的 response 腳本逾時是 20 秒（見 scripts/module.template），而 Surge 的 session 排隊時間也算在內
 * （手冊 scripting_overview.md「Performance Constraints」）；截止時間取一半，編碼與回應才有餘裕。
 * 單次請求的逾時見 `UPSTREAM_TIMEOUT_SECONDS`，截止時間容得下至少一次完整請求。
 * Overall deadline, in seconds, for one data slot (and for the request script's weatherAlerts path).
 * The module's response script times out at 20 s and Surge counts session queueing against it, so the
 * deadline is half of that, leaving room to encode and answer.
 */
export const SLOT_DEADLINE_SECONDS = 10;

/**
 * 在截止時間內執行 `work`，只回報第一個結果：
 * - `{ status: "ok", value }`：在時間內完成。
 * - `{ status: "timeout" }`：超過截止時間；之後才到的結果一律被丟棄，不會再被任何人看到。
 * - `{ status: "error", error }`：同步拋例外或非同步 reject。
 * 工作本身不會被中止（`$httpClient` 沒有取消機制），但它的結果沒有地方可以再改動呼叫端的資料。
 * Run `work` under a deadline and report only the first outcome. The work itself cannot be aborted
 * (`$httpClient` has no cancellation), but whatever it produces later has nowhere to go.
 * @template T
 * @param {() => T | Promise<T>} work
 * @param {number} milliseconds 截止時間（毫秒）/ Deadline in milliseconds.
 * @returns {Promise<{status: "ok", value: T} | {status: "timeout"} | {status: "error", error: unknown}>}
 */
export function withDeadline(work, milliseconds) {
    return new Promise(resolve => {
        const timer = setTimeout(() => resolve({ status: "timeout" }), milliseconds);
        const settle = outcome => {
            // clearTimeout 只在 WebView 引擎可用（手冊 scripting_api.md）；腳本結束時所有計時器也會被取消。
            // clearTimeout is only available under the WebView engine; pending timers are cancelled at exit anyway.
            if (typeof clearTimeout === "function") clearTimeout(timer);
            resolve(outcome);
        };
        Promise.resolve()
            .then(work)
            .then(
                value => settle({ status: "ok", value }),
                error => settle({ status: "error", error }),
            );
    });
}

/**
 * 深層複製解碼後的資料（純物件、陣列、型別陣列與原始值）。
 * 資料槽處理函式會就地修改傳入的物件；給它們複本，失敗或逾時時 Apple 的原值才不會被改到一半。
 * Deep-copy decoded data (plain objects, arrays, typed arrays and primitives). Slot handlers modify
 * what they are given in place, so they get a copy and Apple's value survives a failure or timeout untouched.
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function cloneData(value) {
    if (Array.isArray(value)) return /** @type {any} */ (value.map(cloneData));
    if (ArrayBuffer.isView(value)) return /** @type {any} */ (value.slice());
    if (value !== null && typeof value === "object") return /** @type {any} */ (Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneData(item)])));
    return value;
}
