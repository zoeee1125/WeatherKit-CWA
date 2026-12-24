import assert from "node:assert/strict";
import test from "node:test";
import { argumentFor, installSurge, withArgument } from "./helpers/surge.mjs";

const { runNotify, runRequest, runResponse } = await import("../src/lib/entry.mjs");

/** 以計數的 `$done` 取代全域，回傳收到的所有呼叫。 */
function captureDone() {
    const calls = [];
    globalThis.$done = (...args) => calls.push(args);
    return calls;
}

const weatherUrl = "https://weatherkit.apple.com/api/v2/weather/zh-Hant-TW/25.033/121.5654?dataSets=currentWeather&country=TW";

test("request：改寫請求時只回傳 url 與 headers，恰好一次 $done", async () => {
    const calls = captureDone();
    installSurge();
    await runRequest({ method: "GET", url: weatherUrl, headers: { "If-None-Match": "abc", Accept: "*/*" } });
    assert.equal(calls.length, 1);
    assert.deepEqual(Object.keys(calls[0][0]).sort(), ["headers", "url"]);
    assert.equal(calls[0][0].headers["If-None-Match"], undefined);
    assert.equal(calls[0][0].headers.Accept, "*/*");
});

test("request：mock 回應以 { response } 回傳，Content-Encoding 改成 identity，恰好一次 $done", async () => {
    const calls = captureDone();
    installSurge();
    await runRequest({ method: "GET", url: "https://weatherkit.apple.com/api/v1/airQualityScale/zh-Hant-TW/TW.AQI", headers: {} });
    assert.equal(calls.length, 1);
    const { response } = calls[0][0];
    assert.equal(response.status, 200);
    assert.equal(JSON.parse(response.body).name, "TW.AQI");
    for (const name of Object.keys(response.headers)) if (name.toLowerCase() === "content-encoding") assert.equal(response.headers[name], "identity");
});

test("request：null、undefined、字串、網址壞掉、$done 拋例外，都恰好一次且放行", async () => {
    for (const input of [null, undefined, "not an object", 42, { method: "GET", url: "not a url", headers: {} }]) {
        const calls = captureDone();
        installSurge();
        await runRequest(input);
        assert.equal(calls.length, 1, String(input));
        assert.deepEqual(calls[0], [{}], String(input));
    }

    let count = 0;
    globalThis.$done = () => {
        count++;
        throw new Error("boom");
    };
    await assert.doesNotReject(runRequest({ method: "GET", url: weatherUrl, headers: {} }));
    assert.equal(count, 1);
});

test("response：成功時回傳 status、headers、body，恰好一次 $done", async () => {
    const calls = captureDone();
    installSurge();
    const body = JSON.stringify(["currentWeather"]);
    await runResponse({ method: "GET", url: "https://weatherkit.apple.com/api/v1/availability/en-US/25.033/121.5654", headers: {} }, { status: 200, headers: { "Content-Type": "application/json" }, body });
    assert.equal(calls.length, 1);
    const result = calls[0][0];
    assert.equal(result.status, 200);
    assert.equal(result.headers["Content-Type"], "application/json");
    assert.ok(JSON.parse(result.body).includes("currentWeather"));
    assert.deepEqual(Object.keys(result).sort(), ["body", "headers", "status"]);
});

test("response：null、未知型別、壞網址、壞 JSON、$done 拋例外，都恰好一次且 $done({}) 放行", async () => {
    const goodRequest = { method: "GET", url: "https://weatherkit.apple.com/api/v1/availability/en-US/25.033/121.5654", headers: {} };
    const cases = [
        [null, { headers: {} }],
        [goodRequest, null],
        [goodRequest, undefined],
        [goodRequest, "string"],
        [{ url: "not a url", headers: {} }, { headers: {} }],
        [goodRequest, { status: 200, headers: { "Content-Type": "application/json" }, body: "{not json" }],
    ];
    for (const [request, response] of cases) {
        const calls = captureDone();
        installSurge();
        await runResponse(request, response);
        assert.equal(calls.length, 1, JSON.stringify([request, response]));
        assert.deepEqual(calls[0], [{}]);
    }

    let count = 0;
    globalThis.$done = () => {
        count++;
        throw new Error("boom");
    };
    await assert.doesNotReject(runResponse(null, null));
    assert.equal(count, 1);
});

test("notify：沒有位置紀錄、$persistentStore 拋例外、$done 拋例外，都恰好一次 $done", async () => {
    let calls = captureDone();
    installSurge();
    await runNotify();
    assert.equal(calls.length, 1);

    calls = captureDone();
    installSurge();
    globalThis.$persistentStore = {
        read() {
            throw new Error("store unavailable");
        },
        write() {
            throw new Error("store unavailable");
        },
    };
    await runNotify();
    assert.equal(calls.length, 1);

    let count = 0;
    globalThis.$done = () => {
        count++;
        throw new Error("boom");
    };
    installSurge();
    await assert.doesNotReject(runNotify());
    assert.equal(count, 1);
});

test("response：失敗時 Apple 的 FlatBuffer 內容不被改動（$done({}) 讓 Surge 原樣放行）", async () => {
    const calls = captureDone();
    installSurge();
    const bodyBytes = new Uint8Array([9, 9, 9]);
    const response = { status: 200, headers: { "Content-Type": "application/vnd.apple.flatbuffer" }, bodyBytes };
    await withArgument(argumentFor({ CWA_Token: "token" }), () => runResponse({ method: "GET", url: "https://weatherkit.apple.com/api/v2/weather/zh-Hant-TW/25.033/121.5654?dataSets=currentWeather&country=TW", headers: {} }, response));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], [{}]);
    assert.deepEqual([...bodyBytes], [9, 9, 9]);
});
