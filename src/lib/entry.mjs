import { Notify } from "../process/Notify.mjs";
import { Request } from "../process/Request.mjs";
import { Response } from "../process/Response.mjs";
import { Console, createDone } from "./surge.mjs";

/**
 * 三支腳本（request / response / notify）的執行流程。入口檔只負責把 Surge 的全域變數交進來。
 *
 * 保證（手冊 scripting_api.md「$done」：每支腳本必須恰好呼叫一次）：
 * - 成功、例外、輸入為 null 或型別不明，每條路徑都只呼叫一次 `$done`（createDone 內建只執行一次，
 *   `finally` 的保底呼叫在已完成時會被忽略）。
 * - 失敗時原樣放行 Apple 資料：手冊 scripting_http-request.md / scripting_http-response.md「Result」
 *   寫 `$done({})` 讓請求／回應維持原樣。
 */

const isObject = value => value !== null && typeof value === "object";

/**
 * http-request 腳本。
 * - Request() 回傳 mock 回應：`$done({ response })`（手冊 scripting_http-request.md「Result」）。
 * - 否則只回傳 `url` 與 `headers`（手冊列出的可改欄位；沒有 `requires-body`，body 不會生效）。
 * @param {unknown} request Surge 的 `$request`
 * @param {(result?: object) => void} [done]
 * @returns {Promise<void>}
 */
export async function runRequest(request, done = createDone()) {
    try {
        if (!isObject(request)) throw new TypeError(`不合法的 $request 類型: ${request === null ? "null" : typeof request}`);
        const result = await Request(request);
        const mock = result?.$response;
        if (mock === undefined) {
            done({ url: result.$request.url, headers: result.$request.headers });
        } else if (isObject(mock)) {
            // 為既有行為：mock 回應的 Content-Encoding 一律改成 identity（手冊沒寫這個欄位的處理）。
            const headers = { ...mock.headers };
            for (const name of Object.keys(headers)) if (name.toLowerCase() === "content-encoding") headers[name] = "identity";
            done({ response: definedOnly({ status: mock.status, headers, body: mock.body }) });
        } else {
            Console.error(`不合法的 $response 類型: ${mock === null ? "null" : typeof mock}`);
            done({});
        }
    } catch (error) {
        Console.error("request", error?.stack ?? error?.message ?? String(error));
        done({});
    } finally {
        done({});
    }
}

/**
 * http-response 腳本。成功時回傳 `status`、`headers`、`body`（手冊 scripting_http-response.md「Result」）；
 * 失敗一律 `$done({})`，Apple 的回應原樣送出。
 * @param {unknown} request Surge 的 `$request`
 * @param {unknown} response Surge 的 `$response`
 * @param {(result?: object) => void} [done]
 * @returns {Promise<void>}
 */
export async function runResponse(request, response, done = createDone()) {
    try {
        if (!isObject(request)) throw new TypeError(`不合法的 $request 類型: ${request === null ? "null" : typeof request}`);
        if (!isObject(response)) throw new TypeError(`不合法的 $response 類型: ${response === null ? "null" : typeof response}`);
        const result = await Response(request, response);
        if (!isObject(result)) throw new TypeError(`Response() 回傳了不合法的類型: ${result === null ? "null" : typeof result}`);
        done(definedOnly({ status: typeof result.status === "number" ? result.status : undefined, headers: result.headers, body: result.body }));
    } catch (error) {
        Console.error("response", error?.stack ?? error?.message ?? String(error));
        done({});
    } finally {
        done({});
    }
}

/**
 * cron 腳本。結果會被 Surge 忽略（手冊：cron 與 event 的結果被忽略），失敗只記錄。
 * @param {(result?: object) => void} [done]
 * @returns {Promise<void>}
 */
export async function runNotify(done = createDone()) {
    try {
        await Notify();
    } catch (error) {
        Console.error("notify", error?.stack ?? error?.message ?? String(error));
    } finally {
        done();
    }
}

function definedOnly(object) {
    return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}
