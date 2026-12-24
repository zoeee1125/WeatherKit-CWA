import assert from "node:assert/strict";
import test from "node:test";
import { createLoonStore } from "./helpers/loon.mjs";

const loon = await import("../src/lib/loon.mjs");
const surge = await import("../src/lib/surge.mjs");
loon.Console.logLevel = "OFF";

/** 假的 `$httpClient`：記錄請求，依 `reply` 回應。 */
function installHttp(reply) {
    const calls = [];
    globalThis.$httpClient = {
        get(options, callback) {
            calls.push({ method: "get", options });
            reply(options, callback);
        },
        post(options, callback) {
            calls.push({ method: "post", options });
            reply(options, callback);
        },
    };
    return calls;
}

test("httpRequest：逾時以毫秒送給 Loon（Surge 版是秒），預設 5000", async () => {
    const calls = installHttp((_, done) => done(null, { status: 200, headers: {} }, new Uint8Array()));
    await loon.httpRequest({ url: "https://example.invalid/a", timeout: 6 });
    await loon.httpRequest({ url: "https://example.invalid/b" });
    await loon.httpRequest({ url: "https://example.invalid/c", timeout: 0.25 });
    await loon.httpRequest({ url: "https://example.invalid/d", timeout: -1 });
    await loon.httpRequest({ url: "https://example.invalid/e", timeout: Number.NaN });
    assert.deepEqual(
        calls.map(call => call.options.timeout),
        [6000, 5000, 250, 5000, 5000],
    );
    assert.equal(loon.UPSTREAM_TIMEOUT_SECONDS * 1000, 6000);
    assert.equal(loon.toMilliseconds(10), 10000);
});

test("httpRequest：一律驗證 TLS 憑證、強制二進位回應、不帶 node 與其他未知欄位", async () => {
    const calls = installHttp((_, done) => done(null, { status: 200, headers: {} }, new Uint8Array()));
    await loon.httpRequest({ url: "https://example.invalid/", headers: { Accept: "application/json" }, timeout: 6, "auto-redirect": false });
    const [{ options }] = calls;
    assert.deepEqual(options, { url: "https://example.invalid/", headers: { Accept: "application/json" }, timeout: 6000, "auto-redirect": false, "binary-mode": true, insecure: false });
    // Surge 版沒有 insecure，也不強制二進位。
    const surgeCalls = [];
    globalThis.$httpClient = {
        get(options, callback) {
            surgeCalls.push(options);
            callback(null, { status: 200, headers: {} }, "");
        },
    };
    await surge.httpRequest({ url: "https://example.invalid/", timeout: 6 });
    assert.deepEqual(surgeCalls[0], { url: "https://example.invalid/", timeout: 6 });
});

test("httpRequest：方法依有無 body 推斷，且不改動呼叫端的 options", async () => {
    const calls = installHttp((_, done) => done(null, { status: 200, headers: {} }, new Uint8Array()));
    const options = Object.freeze({ url: "https://example.invalid/", body: "x", timeout: 3 });
    await loon.httpRequest(options);
    assert.equal(calls[0].method, "post");
    assert.equal(calls[0].options.body, "x");
});

test("httpRequest：二進位回應解碼成字串；UTF-8 中文、4 位元組字元都不變", async () => {
    const text = '{"站名":"臺北","備註":"☔🌧 下雨"}';
    installHttp((_, done) => done(null, { status: 200, headers: { "content-type": "application/json" } }, new TextEncoder().encode(text)));
    const response = await loon.httpRequest({ url: "https://example.invalid/", timeout: 6 });
    assert.equal(response.body, text);
    assert.equal(response.ok, true);
    assert.equal(response.status, 200);
    assert.equal(response.statusCode, 200);
    assert.equal(response.bodyBytes, undefined, "沒要求 binary-mode 時不附 bodyBytes");
    assert.deepEqual(response.headers, { "content-type": "application/json" });
});

test("httpRequest：Range 區段切在多位元組字元中間也能得到字串（不拋例外），並把殘缺的字元換成 U+FFFD", async () => {
    const whole = new TextEncoder().encode("天氣");
    installHttp((options, done) => done(null, { status: 206, headers: {} }, whole.subarray(0, 4)));
    const response = await loon.httpRequest({ url: "https://example.invalid/", headers: { Range: "bytes=0-3" }, timeout: 6 });
    assert.equal(response.status, 206);
    assert.equal(response.ok, true, "206 算成功");
    assert.equal(response.body, "天\ufffd");
    assert.equal(typeof response.body, "string");
});

test("httpRequest：呼叫端要求 binary-mode 時回傳 Uint8Array 並附 bodyBytes", async () => {
    const bytes = Uint8Array.from([1, 2, 255]);
    installHttp((_, done) => done(null, { status: 200, headers: {} }, bytes));
    const response = await loon.httpRequest({ url: "https://example.invalid/", "binary-mode": true, timeout: 6 });
    assert.deepEqual([...response.body], [1, 2, 255]);
    assert.deepEqual([...response.bodyBytes], [1, 2, 255]);
});

test("httpRequest：回應已經是字串時原樣使用；沒有 body（HEAD、302）時 body 是 undefined 或空", async () => {
    installHttp((_, done) => done(null, { status: 302, headers: { location: "https://example.invalid/next" } }, "plain"));
    assert.equal((await loon.httpRequest({ url: "https://example.invalid/", timeout: 6 })).body, "plain");
    installHttp((_, done) => done(null, { status: 302, headers: { location: "https://example.invalid/next" } }, undefined));
    const redirect = await loon.httpRequest({ url: "https://example.invalid/", "auto-redirect": false, timeout: 6 });
    assert.equal(redirect.ok, false);
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.location, "https://example.invalid/next");
    assert.equal(redirect.body, undefined);
});

test("httpRequest：錯誤（文件寫通常是字串）轉成 Error；非 2xx 不 reject、ok 為 false", async () => {
    installHttp((_, done) => done("The request timed out."));
    await assert.rejects(loon.httpRequest({ url: "https://example.invalid/", timeout: 6 }), { name: "Error", message: "The request timed out." });
    installHttp((_, done) => done({ code: "X", message: "boom" }));
    await assert.rejects(loon.httpRequest({ url: "https://example.invalid/", timeout: 6 }), { message: "boom" });
    installHttp((_, done) => done(null, { status: 404, headers: {} }, new TextEncoder().encode("not found")));
    const missing = await loon.httpRequest({ url: "https://example.invalid/", timeout: 6 });
    assert.equal(missing.ok, false);
    assert.equal(missing.status, 404);
});

test("notify：Loon 的 $notification.post(title, subtitle, content[, attach])，沒有 Surge 的選項物件", () => {
    const calls = [];
    globalThis.$notification = { post: (...args) => calls.push(args) };
    loon.notify("標題", "副標題", "內文", { sound: true });
    loon.notify("標題", "副標題", "內文");
    loon.notify("標題", undefined, undefined, { url: "https://example.invalid/open", action: "open-url", "auto-dismiss": true });
    assert.deepEqual(calls, [
        ["標題", "副標題", "內文"],
        ["標題", "副標題", "內文"],
        ["標題", "", "", { openUrl: "https://example.invalid/open" }],
    ]);
    assert.ok(calls.every(args => args.length <= 4), "不傳 delay");
});

test("儲存：刪除單一鍵是 write(null, key)，從不呼叫會清空全部資料的 remove()", () => {
    const store = createLoonStore({ keep: '"stays"', "WeatherKitCWA.RainAlertCooldown": "123" });
    globalThis.$persistentStore = store;
    assert.equal(loon.readStore("WeatherKitCWA.RainAlertCooldown"), 123);
    assert.equal(loon.deleteStore("WeatherKitCWA.RainAlertCooldown"), true);
    assert.equal(loon.readStore("WeatherKitCWA.RainAlertCooldown"), null);
    assert.equal(store.data.get("keep"), '"stays"', "其他鍵不受影響");
    assert.ok(!store.calls.some(call => call.op === "remove"));
    assert.deepEqual(store.calls.find(call => call.op === "write"), { op: "write", key: "WeatherKitCWA.RainAlertCooldown", value: null });
    loon.writeStore("WeatherKitCWA.LastLocation", { latitude: 25.033 });
    assert.equal(store.data.get("WeatherKitCWA.LastLocation"), '{"latitude":25.033}');
    assert.throws(() => loon.readStore("../escape"), TypeError);
});

test("createDone：只呼叫一次；沒有結果時是無參數的 $done()，有結果時原樣傳入；$done 拋例外也不外洩", () => {
    const calls = [];
    globalThis.$done = (...args) => calls.push(args);
    const first = loon.createDone();
    first();
    first({ ignored: true });
    assert.deepEqual(calls, [[]], "沒有明確的 undefined 引數");
    const second = loon.createDone();
    second({ status: 200 });
    second();
    assert.deepEqual(calls, [[], [{ status: 200 }]]);
    globalThis.$done = () => {
        throw new Error("boom");
    };
    assert.doesNotThrow(() => loon.createDone()({}));
});

test("共用部分直接沿用 Surge 版：同一個 Console、遮蔽與儲存函式；平台相關的函式各自實作", () => {
    for (const name of ["Console", "redact", "registerSecret", "StoreKeys", "readStore", "writeStore", "deleteStore"]) assert.equal(loon[name], surge[name], name);
    for (const name of ["httpRequest", "notify", "createDone"]) assert.notEqual(loon[name], surge[name], name);
});
