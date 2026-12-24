import assert from "node:assert/strict";
import test from "node:test";
import { argumentFor, installSurge, withArgument } from "./helpers/surge.mjs";

const { Console, DEFAULT_TIMEOUT_SECONDS, createDone, deleteStore, httpRequest, readStore, redact, registerSecret, writeStore } = await import("../src/lib/surge.mjs");
const { default: setENV } = await import("../src/function/setENV.mjs");
const { default: CWA } = await import("../src/class/CWA.mjs");

const Secret = "CWA-SECRET-0123-ABCD+/=";
const levels = ["OFF", "ERROR", "WARN", "INFO", "DEBUG", "ALL"];

/** 攔截 console.log，回傳實際輸出的所有字串。 */
async function captureOutput(callback) {
    const lines = [];
    const original = console.log;
    console.log = (...values) => lines.push(values.map(String).join(" "));
    try {
        await callback();
    } finally {
        console.log = original;
    }
    return lines;
}

test("$done 恰好呼叫一次，額外的呼叫被忽略", () => {
    const calls = [];
    globalThis.$done = result => calls.push(result);
    const done = createDone();
    done({ a: 1 });
    done({ b: 2 });
    done();
    assert.deepEqual(calls, [{ a: 1 }]);
});

test("$done 本身拋例外時不往外傳，也不會再呼叫第二次", () => {
    let count = 0;
    globalThis.$done = () => {
        count++;
        throw new Error("boom");
    };
    const done = createDone();
    assert.doesNotThrow(() => done({}));
    assert.doesNotThrow(() => done({}));
    assert.equal(count, 1);
});

test("$httpClient 的 timeout 以秒為單位，預設 5 秒，不猜測毫秒", async () => {
    const seen = [];
    globalThis.$httpClient = {
        get(options, callback) {
            seen.push(options);
            callback(null, { status: 200, headers: {} }, "ok");
        },
    };
    assert.equal(DEFAULT_TIMEOUT_SECONDS, 5);
    await httpRequest({ url: "https://example.com/a" });
    await httpRequest({ url: "https://example.com/b", timeout: 20 });
    await httpRequest({ url: "https://example.com/c", timeout: 600 });
    assert.deepEqual(
        seen.map(options => options.timeout),
        [5, 20, 600],
    );
});

test("httpRequest 回傳 ok/status/body，錯誤字串包成 Error，有 body 時用 POST", async () => {
    const calls = [];
    globalThis.$httpClient = {
        get(options, callback) {
            calls.push("get");
            callback(null, { status: 404, headers: { a: "b" } }, "missing");
        },
        post(options, callback) {
            calls.push("post");
            callback("network down", undefined, undefined);
        },
    };
    const response = await httpRequest({ url: "https://example.com/x" });
    assert.equal(response.ok, false);
    assert.equal(response.status, 404);
    assert.equal(response.statusCode, 404);
    assert.equal(response.body, "missing");
    assert.deepEqual(response.headers, { a: "b" });
    await assert.rejects(httpRequest({ url: "https://example.com/x", body: "{}" }), error => error instanceof Error && error.message === "network down");
    assert.deepEqual(calls, ["get", "post"]);
});

test("binary-mode 時 body 與 bodyBytes 都是位元組", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    globalThis.$httpClient = { get: (_options, callback) => callback(null, { status: 200, headers: {} }, bytes) };
    const response = await httpRequest({ url: "https://example.com/bin", "binary-mode": true });
    assert.equal(response.body, bytes);
    assert.equal(response.bodyBytes, bytes);
});

test("儲存層一律用明確鍵名，值以 JSON 存取，壞掉的內容當成不存在", () => {
    const store = installSurge();
    assert.equal(readStore("WeatherKitCWA.Test"), null);
    assert.equal(writeStore("WeatherKitCWA.Test", { a: 1 }), true);
    assert.deepEqual(readStore("WeatherKitCWA.Test"), { a: 1 });
    store.data.set("WeatherKitCWA.Test", "not json");
    assert.equal(readStore("WeatherKitCWA.Test"), null);
    assert.equal(deleteStore("WeatherKitCWA.Test"), true);
    assert.equal(store.data.has("WeatherKitCWA.Test"), false);
    assert.throws(() => readStore("a/b"), TypeError);
    assert.throws(() => writeStore("", 1), TypeError);
    assert.throws(() => readStore(undefined), TypeError);
    for (const call of store.calls) assert.equal(typeof call.key, "string");
});

test("任何日誌等級都不會輸出授權碼（原文、URL 編碼、URL query、Error 訊息）", async () => {
    registerSecret(Secret);
    const encoded = encodeURIComponent(Secret);
    const url = `https://opendata.cwa.gov.tw/api/v1/rest/datastore/F-D0047-091?Authorization=${encoded}&format=JSON`;
    const error = new Error(`request failed: ${url}`);
    const originalLevel = Console.logLevel;
    try {
        for (const level of levels) {
            Console.logLevel = level;
            const lines = await captureOutput(() => {
                Console.error("plain", Secret, url, error.message, error.stack);
                Console.warn(`warn ${Secret}`, { token: Secret, url });
                Console.info(`info ${encoded}`, url);
                Console.debug(`debug ${Secret}`);
                Console.log(`log ${Secret}`, [Secret], url);
            });
            const output = lines.join("\n");
            assert.ok(!output.includes(Secret), `${level}: raw secret leaked`);
            assert.ok(!output.includes(encoded), `${level}: encoded secret leaked`);
            if (level === "OFF") assert.equal(lines.length, 0);
        }
    } finally {
        Console.logLevel = originalLevel;
    }
});

test("沒有註冊過的授權碼也會從 URL query 的 Authorization 與 api_key 遮蔽", () => {
    assert.equal(redact("https://x.test/a?Authorization=ABC123&format=JSON"), "https://x.test/a?Authorization=***&format=JSON");
    assert.equal(redact("https://x.test/a?format=JSON&authorization=ABC123"), "https://x.test/a?format=JSON&authorization=***");
    assert.equal(redact("https://x.test/a?limit=1&api_key=KEY-1&x=2"), "https://x.test/a?limit=1&api_key=***&x=2");
    assert.equal(redact("nothing to hide"), "nothing to hide");
});

test("setENV 與 CWA 請求失敗的日誌在最詳細的等級也不含授權碼", async () => {
    const token = "CWA-LEAK-CHECK-9f8e7d6c";
    await withArgument(argumentFor({ CWA_Token: token, MOENV_Token: "MOENV-LEAK-CHECK-1a2b3c", LogLevel: "ALL" }), async () => {
        globalThis.$httpClient = {
            get(options, callback) {
                callback(`connect failed for ${options.url}`, undefined, undefined);
            },
        };
        const lines = await captureOutput(async () => {
            const { Settings } = setENV();
            assert.equal(Settings.API.CWA.Token, token);
            const cwa = new CWA({ country: "TW", language: "zh-Hant-TW", latitude: 25.033, longitude: 121.5654 }, Settings.API.CWA.Token);
            await cwa.WeatherAlert();
            await cwa.CurrentWeather();
        });
        const output = lines.join("\n");
        assert.ok(lines.length > 0, "ALL 等級應有輸出");
        assert.ok(!output.includes(token), "CWA 授權碼外洩");
        assert.ok(!output.includes("MOENV-LEAK-CHECK-1a2b3c"), "環境部 API key 外洩");
    });
    Console.logLevel = "OFF";
});

test("LogLevel 行為：預設 WARN、不分大小寫、未知值退回 WARN", () => {
    Console.logLevel = undefined;
    assert.equal(Console.logLevel, "WARN");
    for (const level of levels) {
        Console.logLevel = level.toLowerCase();
        assert.equal(Console.logLevel, level);
    }
    Console.logLevel = "verbose";
    assert.equal(Console.logLevel, "WARN");
    Console.logLevel = "OFF";
});
