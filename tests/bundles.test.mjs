import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const bundleNames = ["request", "response", "notify"];
const readBundle = name => readFile(new URL(`../dist/${name}.bundle.js`, import.meta.url), "utf8");

test("三個 bundle 都不含 @nsnanocat/util，也不含上游品牌字樣", async () => {
    for (const name of bundleNames) {
        const source = await readBundle(name);
        assert.doesNotMatch(source, /nsnanocat|countReset|fetch-cookie|node-fetch/i, name);
        assert.doesNotMatch(source, new RegExp(["i", "ringo"].join(""), "i"), name);
    }
});

/**
 * 在只有 Surge 全域變數的沙箱中執行 bundle，等到 `$done` 被呼叫後再多等一輪，
 * 讓多餘的呼叫有機會出現。
 */
async function runBundle(name, globals) {
    const source = await readBundle(name);
    const calls = [];
    const logs = [];
    const sandbox = {
        $environment: { "surge-version": "test", system: "iOS" },
        $argument: "LogLevel=ALL&CWA_Token=BUNDLE-SECRET-TOKEN&MOENV_Token=BUNDLE-MOENV-TOKEN",
        $persistentStore: { read: () => null, write: () => true },
        $notification: { post() {} },
        $httpClient: {
            get(options, callback) {
                callback(`unreachable ${options.url}`, undefined, undefined);
            },
        },
        $script: { startTime: Date.now() / 1000 },
        console: { log: (...values) => logs.push(values.join(" ")) },
        URL,
        URLSearchParams,
        TextEncoder,
        TextDecoder,
        setTimeout,
        clearTimeout,
        ...globals,
    };
    sandbox.$done = (...args) => calls.push(args);
    vm.runInNewContext(source, sandbox, { filename: `${name}.bundle.js` });
    await new Promise(resolve => setTimeout(resolve, 50));
    // 沙箱內建立的物件原型不同，先轉成本 realm 的純資料再比較。
    return { calls: JSON.parse(JSON.stringify(calls)), logs };
}

test("request bundle：$request 為 null 時恰好一次 $done({})，日誌不含授權碼", async () => {
    const { calls, logs } = await runBundle("request", { $request: null });
    assert.deepEqual(calls, [[{}]]);
    assert.ok(!logs.join("\n").includes("BUNDLE-SECRET-TOKEN"));
});

test("request bundle：改寫請求時回傳 url 與 headers，恰好一次", async () => {
    const { calls } = await runBundle("request", { $request: { method: "GET", url: "https://weatherkit.apple.com/api/v2/weather/zh-Hant-TW/25.033/121.5654?dataSets=currentWeather&country=TW", headers: { Accept: "*/*" } } });
    assert.equal(calls.length, 1);
    assert.deepEqual(Object.keys(calls[0][0]).sort(), ["headers", "url"]);
});

test("response bundle：$response 缺少時放行，成功時回傳 status/headers/body，各恰好一次", async () => {
    const request = { method: "GET", url: "https://weatherkit.apple.com/api/v1/availability/en-US/25.033/121.5654", headers: {} };
    const failed = await runBundle("response", { $request: request, $response: undefined });
    assert.deepEqual(failed.calls, [[{}]]);

    const ok = await runBundle("response", { $request: request, $response: { status: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(["currentWeather"]) } });
    assert.equal(ok.calls.length, 1);
    assert.equal(ok.calls[0][0].status, 200);
    assert.ok(JSON.parse(ok.calls[0][0].body).includes("forecastNextHour"));
});

test("request bundle：警特報的 CWA 請求全數失敗時仍恰好一次 $done，且 ALL 等級的日誌沒有授權碼", async () => {
    const request = { method: "GET", url: "https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-Hant-TW&ids=25.033,121.5654", headers: {} };
    const { calls, logs } = await runBundle("request", { $request: request });
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0].response.status, 200);
    const output = logs.join("\n");
    // 含授權碼的錯誤訊息確實被記錄下來，且已遮蔽；否則「沒有授權碼」可能只是沒有記錄。
    assert.match(output, /unreachable https:\/\/opendata\.cwa\.gov\.tw\/[^\s]*Authorization=\*\*\*/);
    assert.ok(!output.includes("BUNDLE-SECRET-TOKEN"));
    assert.ok(!output.includes("BUNDLE-MOENV-TOKEN"));
});

test("notify bundle：沒有位置紀錄時恰好一次 $done()，$done 拋例外也只呼叫一次", async () => {
    const quiet = await runBundle("notify", {});
    assert.equal(quiet.calls.length, 1);

    let count = 0;
    const source = await readBundle("notify");
    const sandbox = {
        $environment: { "surge-version": "test" },
        $argument: "LogLevel=OFF",
        $persistentStore: { read: () => null, write: () => true },
        $notification: { post() {} },
        $httpClient: {},
        $script: { startTime: 0 },
        console: { log() {} },
        URL,
        URLSearchParams,
        TextEncoder,
        TextDecoder,
        setTimeout,
        $done() {
            count++;
            throw new Error("boom");
        },
    };
    vm.runInNewContext(source, sandbox);
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(count, 1);
});
