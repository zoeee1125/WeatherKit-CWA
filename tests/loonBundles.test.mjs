import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { ByteBuffer } from "flatbuffers";

import { argumentFor } from "./helpers/surge.mjs";
import { createLoonHttp, createLoonStore, loonArgumentFor, runLoonBundle, runSurgeBundle } from "./helpers/loon.mjs";

const [{ default: WeatherKit2 }, { default: QPESUMS }] = await Promise.all([import("../src/class/WeatherKit2.mjs"), import("../src/class/QPESUMS.mjs")]);

/**
 * 在「只有 Loon 文件列出的全域」的 node:vm 沙箱裡執行建置好的 Loon bundle（沒有 URL、URLSearchParams、
 * TextEncoder、TextDecoder、clearTimeout；console 只有 log）。沙箱的網路全部是假的，不會連線到任何真實服務
 * （主機名稱用 .invalid 或測試用的授權碼）。同一份輸入也餵給 Surge 的 bundle，結果必須相同。
 */

const CWA_TOKEN = "LOON-CWA-SECRET-TOKEN";
const MOENV_TOKEN = "LOON-MOENV-SECRET-KEY";
const TAIPEI = { latitude: 25.033, longitude: 121.5654 };
const readDist = name => readFile(new URL(`../dist/${name}.bundle.js`, import.meta.url), "utf8");

const station = { sitename: "臺北站", siteid: "1", aqi: "55", pollutant: "", "pm2.5": "12", pm10: "20", o3: "30", no2: "4", so2: "1", co: "0.2", no: "1", nox: "5", publishtime: "2026/10/21 12:00:00", latitude: "25.0330", longitude: "121.5654" };

/** MOENV 回一個測站，其餘一律失敗（URL 含授權碼，錯誤訊息也帶 URL，用來檢查遮蔽）。 */
const moenvOnly = request => (request.url.includes("data.moenv.gov.tw") ? { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify([station]) } : { error: `unreachable ${request.url}` });

const everythingFails = request => ({ error: `unreachable ${request.url}` });

const surgeArgument = (overrides = {}) => argumentFor({ CWA_Token: CWA_TOKEN, MOENV_Token: MOENV_TOKEN, ...overrides });
const loonArgument = (overrides = {}) => loonArgumentFor({ CWA_Token: CWA_TOKEN, MOENV_Token: MOENV_TOKEN, ...overrides });

const appleMetadata = { attributionUrl: "https://weather-data.apple.com/", expireTime: 1, language: "zh-TW", latitude: TAIPEI.latitude, longitude: TAIPEI.longitude, providerName: "Apple Weather", readTime: 1, reportedTime: 1, temporarilyUnavailable: false, sourceType: "MODELED" };
const precipitationByType = Object.fromEntries(["Next1h", "Next24h", "Next6h", "Previous1h", "Previous24h", "Previous6h"].map(name => [`precipitationAmount${name}ByType`, []]));
const chineseProvider = "天氣資料：臺北市中正區 ☔🌧（含 4 位元組字元）";

const weatherUrl = (query = "country=TW&dataSets=currentWeather,forecastDaily,airQuality") => `https://weatherkit.apple.com/api/v2/weather/zh-TW/${TAIPEI.latitude}/${TAIPEI.longitude}?${query}`;
const appleBody = () =>
    WeatherKit2.encode(undefined, {
        currentWeather: { metadata: { ...appleMetadata, providerName: chineseProvider }, ...precipitationByType, temperature: 11.5 },
        forecastDaily: { metadata: { ...appleMetadata, providerName: chineseProvider }, days: [] },
    });
const decode = (bytes, names = ["currentWeather", "forecastDaily", "airQuality"]) => JSON.parse(JSON.stringify(WeatherKit2.decode(new ByteBuffer(Uint8Array.from(bytes)), names)));

/** 每次 `$done` 呼叫都必須帶一個物件：Loon 的 HTTP 腳本呼叫 `$done()` 代表中斷請求（Script.md「http-request」）。 */
function assertHttpDone(result) {
    assert.equal(result.calls.length, 1, `$done 恰好一次：${JSON.stringify(result.calls)}`);
    assert.equal(result.calls[0].length, 1, "HTTP 腳本的 $done 一定帶參數，不能是 $done()");
    assert.ok(result.calls[0][0] !== null && typeof result.calls[0][0] === "object");
}

function assertLogsSafe(result, secrets = [CWA_TOKEN, MOENV_TOKEN]) {
    for (const args of result.logs) assert.equal(args.length, 1, "Loon 的 console.log 一次只收一個主要參數（Script_script_api.md §2.1）");
    for (const secret of secrets) {
        assert.ok(!result.logText.includes(secret), `日誌含有授權碼 ${secret}`);
        assert.ok(!result.logText.includes(encodeURIComponent(secret)));
    }
}

test("Loon bundle 沒有品牌字樣，也沒有 Surge 專屬或 Loon 文件沒列的 API 呼叫", async () => {
    for (const name of ["loon.request", "loon.response", "loon.notify"]) {
        const source = await readDist(name);
        assert.doesNotMatch(source, /nsnanocat|countReset|fetch-cookie|node-fetch/i, name);
        assert.doesNotMatch(source, new RegExp(["i", "ringo"].join(""), "i"), name);
        // 文件只列出 console.log；其他 console 方法在 Loon 可能不存在。
        assert.deepEqual([...new Set([...source.matchAll(/\bconsole\.(\w+)/g)].map(match => match[1]))], ["log"], name);
        // `$persistentStore.remove()` 會清空全部腳本資料；`$config`、`$utils`、`$crypto`、`$dns` 用不到。
        assert.doesNotMatch(source, /\$persistentStore\.remove|\$config|\$utils|\$crypto|\$dns|\$environment|\$network/, name);
        // clearTimeout 在 Loon 文件裡不存在，只允許帶 typeof 判斷的用法。
        const calls = source.match(/clearTimeout\(/g) ?? [];
        const guarded = source.match(/typeof clearTimeout\s*(?:&&|\?)\s*clearTimeout\(/g) ?? [];
        assert.equal(calls.length, guarded.length, `${name}：每個 clearTimeout 呼叫都要先判斷 typeof`);
        // $httpClient 的 insecure 預設是 true（Script_script_api.md），所以必須明確關掉。
        assert.match(source, /insecure:!1/, `${name}：明確驗證 TLS`);
    }
});

test("Surge 的 bundle 不含 Loon 專用程式碼（polyfill、Loon 轉接層）", async () => {
    for (const name of ["request", "response", "notify"]) {
        const source = await readDist(name);
        assert.doesNotMatch(source, /insecure|openUrl|The encoded data was not valid/, name);
    }
});

test("沙箱確實沒有 Web 全域，bundle 載入後由 polyfill 補上這四個，且沒有補其他東西", async () => {
    const result = await runLoonBundle("loon.request", { request: null });
    assert.deepEqual(result.calls, [[{}]]);
    const present = name => vm.runInContext(`typeof ${name}`, result.context);
    for (const name of ["URL", "URLSearchParams", "TextEncoder", "TextDecoder"]) assert.equal(present(name), "function", name);
    for (const name of ["clearTimeout", "structuredClone", "atob", "btoa", "queueMicrotask", "fetch", "performance", "Buffer", "process"]) assert.equal(present(name), "undefined", name);
    assert.equal(vm.runInContext("new URL('https://a.example/p?x=1').searchParams.get('x')", result.context), "1");
    // 補上的是本專案的實作（Invalid URL 的訊息與 Node 的原生錯誤不同；原生會寫 "Invalid URL" 並帶 code）。
    assert.equal(vm.runInContext("(() => { try { new URL('/relative') } catch (e) { return e.code === undefined && e.message } })()", result.context), "Invalid URL");
});

test("request：$request 缺少或不是物件時恰好一次 $done({})", async () => {
    for (const request of [null, undefined]) {
        const result = await runLoonBundle("loon.request", { request });
        assert.deepEqual(result.calls, [[{}]]);
    }
});

test("request：v2 weather 改寫 country，輸出與 Surge 的 bundle 逐字相同，並記下位置", async () => {
    const urls = [
        weatherUrl(),
        weatherUrl("dataSets=currentWeather,forecastDaily&country=TW&timezone=Asia/Taipei"),
        `https://weatherkit.apple.com/api/v2/weather/ja-JP/35.6762/139.6503?country=JP&dataSets=currentWeather,airQuality&timezone=Asia%2FTokyo`,
        "https://weatherkit.apple.com/api/v2/weather/zh-Hant-TW/25.033/121.5654?dataSets=forecastNextHour",
    ];
    for (const url of urls) {
        const input = () => ({ method: "GET", url, headers: { Accept: "*/*", "If-None-Match": '"etag"' } });
        const loon = await runLoonBundle("loon.request", { argument: loonArgument(), request: input });
        const surge = await runSurgeBundle("request", { argument: surgeArgument(), request: input(), handler: everythingFails });
        assertHttpDone(loon);
        assert.deepEqual(Object.keys(loon.calls[0][0]).sort(), ["headers", "url"]);
        assert.deepEqual(loon.calls[0], surge.calls[0], url);
        assert.equal(loon.calls[0][0].headers["If-None-Match"], undefined, "移除 If-None-Match，避免 304");
        const stored = JSON.parse(loon.store.data.get("WeatherKitCWA.LastLocation"));
        const surgeStored = JSON.parse(surge.store.data.get("WeatherKitCWA.LastLocation"));
        assert.deepEqual({ ...stored, updatedAt: 0 }, { ...surgeStored, updatedAt: 0 });
    }
    const taiwan = await runLoonBundle("loon.request", { argument: loonArgument(), request: { method: "GET", url: weatherUrl("country=CN&dataSets=airQuality"), headers: {} } });
    assert.match(taiwan.calls[0][0].url, /country=TW/, "臺灣座標的 country 被改寫成 TW");
});

test("request：AirQuality_CountryOverride 選「None」時不改寫 country；國外座標不改寫", async () => {
    const run = (argument, url) => runLoonBundle("loon.request", { argument, request: { method: "GET", url, headers: {} } });
    const none = await run(loonArgument({ AirQuality_CountryOverride: "None" }), weatherUrl("country=CN&dataSets=airQuality"));
    assert.match(none.calls[0][0].url, /country=CN/);
    const jp = await run(loonArgument({ AirQuality_CountryOverride: "JP" }), weatherUrl("country=CN&dataSets=airQuality"));
    assert.match(jp.calls[0][0].url, /country=JP/);
    const abroad = await run(loonArgument(), "https://weatherkit.apple.com/api/v2/weather/ja-JP/35.6762/139.6503?country=JP&dataSets=airQuality");
    assert.match(abroad.calls[0][0].url, /country=JP/);
});

test("request：airQualityScale 以 mock 回應回覆，與 Surge 相同（Content-Encoding 一律 identity）", async () => {
    const url = "https://weatherkit.apple.com/api/v1/airQualityScale/zh-Hant-TW/TW.AQI";
    const input = () => ({ method: "GET", url, headers: {} });
    const loon = await runLoonBundle("loon.request", { argument: loonArgument(), request: input });
    const surge = await runSurgeBundle("request", { argument: surgeArgument(), request: input(), handler: everythingFails });
    assertHttpDone(loon);
    assert.deepEqual(loon.calls[0], surge.calls[0]);
    const { response } = loon.calls[0][0];
    assert.equal(typeof response.status, "number");
    assert.equal(typeof response.body, "string", "mock 回應的 body 是字串，Loon 文件允許（§11.4）");
    assert.ok(JSON.parse(response.body));
});

test("request：weatherAlerts 全部上游失敗時仍回 200 空陣列；逾時以毫秒、驗證憑證；日誌的授權碼已遮蔽", async () => {
    const http = createLoonHttp(everythingFails);
    const request = { method: "GET", url: `https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-TW&ids=${TAIPEI.latitude},${TAIPEI.longitude}`, headers: {} };
    const result = await runLoonBundle("loon.request", { argument: loonArgument({ LogLevel: "ALL" }), request, http });
    assertHttpDone(result);
    assert.equal(result.calls[0][0].response.status, 200);
    assert.equal(result.calls[0][0].response.body, "[]");
    assert.ok(http.calls.length > 0, "有實際發出（假的）上游請求");
    for (const { options } of http.calls) {
        assert.equal(options.timeout, 6000, "UPSTREAM_TIMEOUT_SECONDS 以毫秒送出");
        assert.equal(options.insecure, false);
        assert.equal(options["binary-mode"], true);
        assert.match(options.url, /^https:\/\/opendata\.cwa\.gov\.tw\//);
        assert.ok(options.url.includes(`Authorization=${CWA_TOKEN}`), "請求本身帶著授權碼（測試要確認遮蔽的是日誌，不是請求）");
    }
    assertLogsSafe(result);
    assert.match(result.logText, /unreachable https:\/\/opendata\.cwa\.gov\.tw\/[^\s]*Authorization=\*\*\*/, "含授權碼的錯誤訊息確實被記錄且已遮蔽");
});

test("response：$response 缺少時恰好一次 $done({})", async () => {
    const request = { method: "GET", url: "https://weatherkit.apple.com/api/v1/availability/en-US/25.033/121.5654", headers: {} };
    const result = await runLoonBundle("loon.response", { argument: loonArgument(), request, response: undefined });
    assert.deepEqual(result.calls, [[{}]]);
});

test("response：availability（JSON 字串）補上缺少的資料集，與 Surge 相同", async () => {
    const request = { method: "GET", url: "https://weatherkit.apple.com/api/v1/availability/en-US/25.033/121.5654", headers: {} };
    const response = () => ({ status: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(["currentWeather"]) });
    const loon = await runLoonBundle("loon.response", { argument: loonArgument(), request, response });
    const surge = await runSurgeBundle("response", { argument: surgeArgument(), request, response: response(), handler: everythingFails });
    assertHttpDone(loon);
    assert.deepEqual(loon.calls[0], surge.calls[0]);
    assert.ok(JSON.parse(loon.calls[0][0].body).includes("forecastNextHour"));
});

test("response：FlatBuffer 經 polyfill 的 TextDecoder／TextEncoder 往返，UTF-8 中文與 4 位元組字元不變", async () => {
    const source = appleBody();
    // 資料集全關：所有資料槽都原樣放行，輸出的位元組與輸入完全相同，且不發出任何請求。
    const off = Object.fromEntries(["airQuality", "currentWeather", "forecastDaily", "forecastHourly", "forecastNextHour", "weatherAlerts"].map(name => [`DataSets_${name}`, false]));
    const http = createLoonHttp(everythingFails);
    const untouched = await runLoonBundle("loon.response", {
        argument: loonArgument(off),
        request: { method: "GET", url: weatherUrl(), headers: {} },
        response: ({ binary }) => ({ status: 200, headers: { "Content-Type": "application/vnd.apple.flatbuffer" }, body: binary(source) }),
        http,
    });
    assertHttpDone(untouched);
    assert.equal(http.calls.length, 0);
    assert.deepEqual([...untouched.calls[0][0].body], [...source]);

    // 資料集全開、上游全部失敗：兩個資料槽經過「解碼 → 保留 Apple 原值 → 編碼」，中文必須完整保留。
    const failing = await runLoonBundle("loon.response", {
        argument: loonArgument(),
        request: { method: "GET", url: weatherUrl(), headers: {} },
        response: ({ binary }) => ({ status: 200, headers: { "Content-Type": "application/vnd.apple.flatbuffer" }, body: binary(source) }),
        http: createLoonHttp(everythingFails),
    });
    assertHttpDone(failing);
    const roundTripped = decode(failing.calls[0][0].body);
    assert.equal(roundTripped.currentWeather.metadata.providerName, chineseProvider);
    assert.equal(roundTripped.forecastDaily.metadata.providerName, chineseProvider);
    assert.ok(failing.calls[0][0].body instanceof Uint8Array);
});

test("response：v2 weather 補上環境部空氣品質（中文測站經二進位回應解碼），輸出與 Surge 的 bundle 完全相同", async () => {
    const source = appleBody();
    const url = weatherUrl();
    const request = { method: "GET", url, headers: {} };
    const headers = { "Content-Type": "application/vnd.apple.flatbuffer" };
    const http = createLoonHttp(moenvOnly);
    const loon = await runLoonBundle("loon.response", { argument: loonArgument({ AirQuality_Provider: "Environment" }), request, response: ({ binary }) => ({ status: 200, headers, body: binary(source) }), http });
    const surge = await runSurgeBundle("response", { argument: surgeArgument({ AirQuality_Provider: "Environment" }), request, response: { status: 200, headers, body: undefined, bodyBytes: source }, handler: moenvOnly });
    assertHttpDone(loon);
    const decoded = decode(loon.calls[0][0].body);
    assert.equal(decoded.airQuality.index, 55);
    assert.equal(decoded.currentWeather.metadata.providerName, chineseProvider);
    assert.deepEqual(decode(loon.calls[0][0].body), decode(surge.calls[0][0].body), "Loon 與 Surge 的解碼結果相同");
    assert.equal(loon.calls[0][0].status, 200);
    assert.deepEqual(loon.calls[0][0].headers, headers);

    const moenvCalls = http.calls.filter(call => call.options.url.includes("data.moenv.gov.tw"));
    assert.ok(moenvCalls.length > 0);
    for (const { options } of moenvCalls) {
        assert.equal(options.timeout, 6000);
        assert.equal(options.insecure, false);
        assert.equal(options["binary-mode"], true, "強制二進位回應，由轉接層解碼");
        assert.ok(options.url.includes(`api_key=${MOENV_TOKEN}`));
    }
    assert.ok(loon.calls[0][0].body.length > 0);
});

test("response：只開空氣品質時只問環境部；日誌（ALL）沒有授權碼，且每次 console.log 只有一個參數", async () => {
    // 環境部請求失敗：錯誤訊息帶著含 api_key 的網址，會被記錄下來，用來確認遮蔽。
    const http = createLoonHttp(everythingFails);
    const result = await runLoonBundle("loon.response", {
        argument: loonArgument({ LogLevel: "ALL", DataSets_currentWeather: false, DataSets_forecastDaily: false, DataSets_forecastHourly: false, DataSets_forecastNextHour: false, DataSets_weatherAlerts: false }),
        request: { method: "GET", url: weatherUrl(), headers: {} },
        response: ({ binary }) => ({ status: 200, headers: { "Content-Type": "application/vnd.apple.flatbuffer" }, body: binary(appleBody()) }),
        http,
    });
    assertHttpDone(result);
    assert.ok(http.calls.length > 0);
    assert.ok(http.calls.every(call => call.options.url.includes("data.moenv.gov.tw")));
    assert.ok(result.logs.length > 20, "ALL 等級確實有大量日誌，否則「沒有授權碼」沒有意義");
    assertLogsSafe(result);
    assert.match(result.logText, /api_key=\*\*\*/);
});

test("response：內容不是合法 FlatBuffer 時放行原回應（$done({})），不拋例外", async () => {
    const result = await runLoonBundle("loon.response", {
        argument: loonArgument(),
        request: { method: "GET", url: weatherUrl(), headers: {} },
        response: ({ binary }) => ({ status: 200, headers: { "Content-Type": "application/vnd.apple.flatbuffer" }, body: binary([1, 2, 3]) }),
        http: createLoonHttp(everythingFails),
    });
    assert.deepEqual(result.calls, [[{}]]);
});

/***************** cron *****************/

/**
 * 假的 QPESUMS：檔案 = 含中文的檔頭 + 逐格數值；Range 以「位元組」切片。
 * 只有目標格的數值是 `value`，其餘格都是無效值，所以位元組偏移只要差一格（例如把中文的 3 位元組當成 1 個字元），就讀不到雨量。
 */
function fakeQpesums({ future, past }) {
    const prefix = Buffer.from(`{"cwaopendata":{"dataset":{"datasetInfo":{"datasetDescription":"臺灣降雨預報（定量降水）","parameterSet":{"DateTime":"${new Date(Date.now() - 5 * 60 * 1000).toISOString()}"}},"contents":{"contentDescription":"說明：中央氣象署","content": "`);
    const target = QPESUMS.Index(QPESUMS.Coordinate(TAIPEI.latitude, TAIPEI.longitude));
    const cell = (index, value) => (index === target ? `${String(value.toFixed(3).replace(/^(\d)\.(\d{3})$/, "$1.$2E+00")).padStart(10, " ")},` : "-9.900E+01,");
    const requests = [];
    const handler = request => {
        requests.push(request);
        if (!request.url.includes("opendata.cwa.gov.tw") && !request.url.includes("storage.invalid")) return { error: `unexpected ${request.url}` };
        const value = request.url.includes(QPESUMS.PastDataset) ? past : future;
        const range = /bytes=(\d+)-(\d+)/.exec(request.headers?.Range ?? "");
        if (!range) return { status: 302, headers: { Location: `https://storage.invalid/${request.url.includes(QPESUMS.PastDataset) ? QPESUMS.PastDataset : QPESUMS.FutureDataset}` } };
        const [start, end] = [Number(range[1]), Number(range[2])];
        const out = Buffer.alloc(end - start + 1);
        for (let position = start; position <= end; position++) {
            out[position - start] = position < prefix.length ? prefix[position] : cell(Math.floor((position - prefix.length) / QPESUMS.ValueStride), value).charCodeAt((position - prefix.length) % QPESUMS.ValueStride);
        }
        return { status: 206, headers: { "Content-Range": `bytes ${start}-${end}/*` }, body: out };
    };
    return { handler, requests, prefixBytes: prefix.length, prefixChars: prefix.toString("utf8").length };
}

const seededStore = (updatedAt = Date.now() - 60 * 60 * 1000) => createLoonStore({ "WeatherKitCWA.LastLocation": JSON.stringify({ ...TAIPEI, name: "", updatedAt }) });

test("cron：假的 QPESUMS 檔頭含中文（位元組偏移 ≠ 字元偏移），Range 讀到目標格並發出 Loon 簽章的通知", async () => {
    const fake = fakeQpesums({ future: 2, past: 0 });
    assert.ok(fake.prefixBytes > fake.prefixChars + 10, "檔頭的位元組數明顯大於字元數，偏移算錯就會讀到無效格");
    const http = createLoonHttp(fake.handler);
    const store = seededStore();
    const result = await runLoonBundle("loon.notify", { argument: loonArgument({ LogLevel: "ALL" }), http, store });
    assert.deepEqual(result.calls, [[]], "cron 的 $done() 恰好一次、沒有參數");
    assert.equal(result.notifications.length, 1);
    const [title, subtitle, body, ...rest] = result.notifications[0];
    assert.equal(title, "1 小時內會下雨");
    assert.match(subtitle, /臺北市/, "地名來自 CWA 的位置對照表");
    assert.match(body, /預估雨量 2 毫米/);
    assert.deepEqual(rest, [], "沒有 attach 與 delay：Surge 的 { sound } 選項在 Loon 沒有對應");

    const ranges = http.calls.filter(call => call.options.headers?.Range);
    assert.equal(ranges.length, 4, "兩個資料集各兩次 Range（檔頭與三列格點）");
    for (const call of http.calls) {
        assert.equal(call.options.timeout, 6000);
        assert.equal(call.options.insecure, false);
        assert.equal(call.options["binary-mode"], true);
    }
    const redirects = http.calls.filter(call => call.options["auto-redirect"] === false);
    assert.equal(redirects.length, 2, "兩個資料集各一次不跟隨轉址的探測");
    assert.ok(redirects.every(call => call.options.url.includes(`Authorization=${CWA_TOKEN}`)));
    assertLogsSafe(result);

    // 冷卻：同一場雨只通知一次；寫入的是明確的鍵，沒有呼叫 remove()。
    assert.ok(Number(JSON.parse(store.data.get("WeatherKitCWA.RainAlertCooldown"))) > 0);
    assert.ok(!store.calls.some(call => call.op === "remove"));
    const again = await runLoonBundle("loon.notify", { argument: loonArgument(), http: createLoonHttp(fakeQpesums({ future: 2, past: 0 }).handler), store });
    assert.equal(again.notifications.length, 0);
    assert.deepEqual(again.calls, [[]]);
});

test("cron：QPESUMS 全部失敗時不通知、cron 仍恰好一次 $done()，日誌的授權碼已遮蔽", async () => {
    const http = createLoonHttp(everythingFails);
    const result = await runLoonBundle("loon.notify", { argument: loonArgument({ LogLevel: "ALL" }), http, store: seededStore() });
    assert.deepEqual(result.calls, [[]]);
    assert.equal(result.notifications.length, 0);
    assert.ok(http.calls.length > 0, "有實際發出（假的）上游請求");
    assert.ok(http.calls.every(call => call.options.url.includes(`Authorization=${CWA_TOKEN}`)), "請求本身帶著授權碼");
    assertLogsSafe(result);
    assert.match(result.logText, /Authorization=\*\*\*/, "失敗訊息確實被記錄，且授權碼已遮蔽");
});

test("cron：RainAlert_Mode=Weather、沒有位置、位置過期或天氣 App 剛更新過時都不發通知也不發請求", async () => {
    const quiet = async (argument, store) => {
        const http = createLoonHttp(fakeQpesums({ future: 2, past: 0 }).handler);
        const result = await runLoonBundle("loon.notify", { argument, http, store });
        assert.deepEqual(result.calls, [[]]);
        assert.equal(result.notifications.length, 0);
        assert.equal(http.calls.length, 0);
    };
    await quiet(loonArgument({ RainAlert_Mode: "Weather" }), seededStore());
    await quiet(loonArgument(), createLoonStore());
    await quiet(loonArgument(), seededStore(Date.now() - 13 * 60 * 60 * 1000));
    await quiet(loonArgument({ RainAlert_Mode: "Auto" }), seededStore(Date.now() - 2 * 60 * 1000));
});

test("cron：RainAlert_Mode=Cron 在天氣 App 剛更新過時仍照常通知", async () => {
    const result = await runLoonBundle("loon.notify", { argument: loonArgument({ RainAlert_Mode: "Cron" }), http: createLoonHttp(fakeQpesums({ future: 2, past: 0 }).handler), store: seededStore(Date.now() - 2 * 60 * 1000) });
    assert.equal(result.notifications.length, 1);
});

test("cron：QPESUMS 全部失敗時不通知、不拋例外，$done() 仍恰好一次", async () => {
    const result = await runLoonBundle("loon.notify", { argument: loonArgument(), http: createLoonHttp(everythingFails), store: seededStore() });
    assert.deepEqual(result.calls, [[]]);
    assert.equal(result.notifications.length, 0);
});
