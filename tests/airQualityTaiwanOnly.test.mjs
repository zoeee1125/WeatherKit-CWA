import assert from "node:assert/strict";
import test from "node:test";
import { Builder, ByteBuffer } from "flatbuffers";

import { argumentFor, withArgument } from "./helpers/surge.mjs";

const [{ default: WeatherKit2 }, { Response }, { Console }] = await Promise.all([
    import("../src/class/WeatherKit2.mjs"),
    import("../src/process/Response.mjs"),
    import("../src/lib/surge.mjs"),
]);
Console.logLevel = "OFF";

/** 沒有任何 slot 的根資料表，模擬 Apple 省略 airQuality。 / A root table without slots. */
function emptyRoot() {
    const builder = new Builder(64);
    builder.startObject(10);
    builder.finish(builder.endObject());
    return builder.asUint8Array().slice();
}

const taipeiStation = {
    sitename: "臺北站",
    siteid: "1",
    aqi: "55",
    pollutant: "細懸浮微粒",
    "pm2.5": "12",
    pm10: "20",
    o3: "30",
    no2: "4",
    so2: "1",
    co: "0.2",
    no: "1",
    nox: "5",
    publishtime: "2026/10/21 12:00:00",
    latitude: "25.0330",
    longitude: "121.5654",
};

/**
 * 用假的 `$httpClient` 執行 Response，並回傳送出去的網址。
 * Run Response against a fake `$httpClient` and report the URLs that were requested.
 */
async function respond({ latitude, longitude, country, settings = {} }) {
    const original = globalThis.$httpClient;
    const urls = [];
    globalThis.$httpClient = {
        get(request, done) {
            urls.push(request.url);
            done(null, { status: 200, headers: {} }, request.url.includes("data.moenv.gov.tw") ? JSON.stringify([taipeiStation]) : "{}");
        },
    };
    try {
        return await withArgument(argumentFor({ AirQuality_Provider: "Environment", DataSets: ["airQuality"], MOENV_Token: "moenv-token", CWA_Token: "cwa-token", ...settings }), async () => {
            const response = await Response(
                { headers: {}, url: `https://weatherkit.apple.com/api/v2/weather/en-US/${latitude}/${longitude}?country=${country}&dataSets=airQuality` },
                { bodyBytes: emptyRoot(), headers: { "Content-Type": "application/vnd.apple.flatbuffer" } },
            );
            const decoded = WeatherKit2.decode(new ByteBuffer(new Uint8Array(response.body)), ["airQuality"]);
            return { urls, airQuality: decoded.airQuality };
        });
    } finally {
        globalThis.$httpClient = original;
    }
}

const moenvRequests = urls => urls.filter(url => url.includes("data.moenv.gov.tw"));
const datasets = urls => moenvRequests(urls).map(url => new URL(url).pathname.split("/").at(-1)).sort();

test("control: Taiwan coordinates request the live and history datasets and replace the air quality", async () => {
    const { urls, airQuality } = await respond({ latitude: 25.033, longitude: 121.5654, country: "TW" });
    assert.deepEqual(datasets(urls), ["aqx_p_432", "aqx_p_488"]);
    assert.equal(airQuality?.index, 55);
    assert.equal(airQuality?.metadata?.providerName, "環境部");
});

test("coordinates outside Taiwan never send a request to MOENV", async () => {
    for (const [name, latitude, longitude, country] of [
        ["Tokyo", 35.6762, 139.6503, "JP"],
        ["New York", 40.7128, -74.006, "US"],
        ["Hong Kong", 22.3193, 114.1694, "HK"],
        ["Okinawa", 26.2124, 127.6809, "JP"],
    ]) {
        const { urls, airQuality } = await respond({ latitude, longitude, country });
        assert.deepEqual(moenvRequests(urls), [], name);
        assert.equal(airQuality, undefined, `${name} keeps Apple's (absent) slot`);
    }
});

// 注意：「是否在臺灣」沿用 CWA 的鄉鎮中心 50 公里判斷，廈門等緊鄰金馬的境外座標仍會被視為臺灣
// （稽核 #9，本次不處理），所以這裡不測。
// Note: "in Taiwan" reuses the CWA 50 km township check, so foreign points right next to Kinmen or
// Matsu (Xiamen, ...) still count as Taiwan (audit #9, out of scope), hence no such case here.

test("an offshore Taiwan location such as Kinmen still counts as Taiwan", async () => {
    const { urls } = await respond({ latitude: 24.4493, longitude: 118.3767, country: "TW" });
    assert.deepEqual(datasets(urls), ["aqx_p_432", "aqx_p_488"]);
});
