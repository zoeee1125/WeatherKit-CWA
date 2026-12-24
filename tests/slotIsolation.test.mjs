import assert from "node:assert/strict";
import test from "node:test";
import { ByteBuffer } from "flatbuffers";

import { argumentFor, withArgument } from "./helpers/surge.mjs";

const [{ default: WeatherKit2 }, { default: CWA }, { default: Weather }, { Response }, { cloneData }, { Console }] = await Promise.all([
    import("../src/class/WeatherKit2.mjs"),
    import("../src/class/CWA.mjs"),
    import("../src/class/Weather.mjs"),
    import("../src/process/Response.mjs"),
    import("../src/lib/slot.mjs"),
    import("../src/lib/surge.mjs"),
]);
Console.logLevel = "OFF";

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const TAIPEI = { latitude: 25.033, longitude: 121.5654 };
const appleMetadata = { attributionUrl: "https://weather-data.apple.com/", expireTime: 1, language: "en-US", latitude: TAIPEI.latitude, longitude: TAIPEI.longitude, providerName: "Apple Weather", readTime: 1, reportedTime: 1, temporarilyUnavailable: false, sourceType: "MODELED" };

/** 編碼器要求這六個陣列都存在。 / The encoder needs all six of these arrays. */
const precipitationByType = Object.fromEntries(["Next1h", "Next24h", "Next6h", "Previous1h", "Previous24h", "Previous6h"].map(name => [`precipitationAmount${name}ByType`, []]));
const appleCurrentWeather = (extra = {}) => ({ metadata: appleMetadata, ...precipitationByType, ...extra });

const station = {
    sitename: "臺北站",
    siteid: "1",
    aqi: "55",
    pollutant: "",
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

/** 假的 `$httpClient`：環境部回一個測站，其餘一律失敗。 / Fake `$httpClient`: MOENV answers with one station, everything else fails. */
async function withMoenvOnly(callback) {
    const original = globalThis.$httpClient;
    const client = (request, done) => {
        if (request.url.includes("data.moenv.gov.tw")) done(null, { status: 200, headers: {} }, JSON.stringify([station]));
        else done("network down");
    };
    globalThis.$httpClient = { get: client, post: client };
    try {
        return await callback();
    } finally {
        globalThis.$httpClient = original;
    }
}

async function respond({ slots, dataSets }) {
    return withArgument(
        argumentFor({ CWA_Token: "cwa-token", MOENV_Token: "moenv-token", Weather_Provider: "CWA", AirQuality_Provider: "Environment", DataSets: dataSets }),
        async () => {
            const response = await Response(
                { headers: {}, url: `https://weatherkit.apple.com/api/v2/weather/en-US/${TAIPEI.latitude}/${TAIPEI.longitude}?country=TW&dataSets=${dataSets.join(",")}` },
                { bodyBytes: WeatherKit2.encode(undefined, slots), headers: { "Content-Type": "application/vnd.apple.flatbuffer" } },
            );
            return WeatherKit2.decode(new ByteBuffer(new Uint8Array(response.body)), dataSets);
        },
    );
}

test("control: with nothing broken, the Apple slot is replaced and air quality is added", async () => {
    await withMoenvOnly(async () => {
        const decoded = await respond({ slots: { currentWeather: appleCurrentWeather({ temperature: 11.5 }) }, dataSets: ["currentWeather", "airQuality"] });
        // 沒有授權的 CWA 回應（請求失敗）時，目前天氣維持 Apple 原值；環境部的空氣品質照常補上。
        assert.equal(decoded.currentWeather.metadata.providerName, "Apple Weather");
        assert.equal(decoded.airQuality.index, 55);
    });
});

test("an exception inside one slot leaves that slot as Apple sent it and does not affect the others", async () => {
    const original = CWA.prototype.CurrentWeather;
    CWA.prototype.CurrentWeather = () => {
        throw new Error("boom in current weather");
    };
    try {
        await withMoenvOnly(async () => {
            const decoded = await respond({ slots: { currentWeather: appleCurrentWeather({ temperature: 11.5 }) }, dataSets: ["currentWeather", "airQuality"] });
            assert.equal(decoded.currentWeather.metadata.providerName, "Apple Weather");
            assert.equal(decoded.airQuality.index, 55);
        });
    } finally {
        CWA.prototype.CurrentWeather = original;
    }
});

test("an asynchronous rejection inside one slot is contained the same way", async () => {
    const original = CWA.prototype.CurrentWeather;
    CWA.prototype.CurrentWeather = async () => {
        await sleep(5);
        throw new Error("async boom");
    };
    try {
        await withMoenvOnly(async () => {
            const decoded = await respond({ slots: { currentWeather: appleCurrentWeather({ temperature: 11.5 }) }, dataSets: ["currentWeather", "airQuality"] });
            assert.equal(decoded.currentWeather.metadata.providerName, "Apple Weather");
            assert.equal(decoded.airQuality.index, 55);
        });
    } finally {
        CWA.prototype.CurrentWeather = original;
    }
});

test("a slot that fails halfway through merging does not leave a half-modified Apple value", async () => {
    const originalDaily = CWA.prototype.Daily;
    const originalMerge = Weather.mergeForecast;
    CWA.prototype.Daily = async () => ({ metadata: { providerName: "中央氣象署", attributionUrl: "https://www.cwa.gov.tw/" }, days: [] });
    Weather.mergeForecast = () => {
        throw new Error("merge failed after the metadata was already assigned");
    };
    try {
        await withMoenvOnly(async () => {
            const decoded = await respond({ slots: { forecastDaily: { metadata: appleMetadata, days: [] } }, dataSets: ["forecastDaily"] });
            assert.equal(decoded.forecastDaily.metadata.providerName, "Apple Weather");
            assert.equal(decoded.forecastDaily.metadata.attributionUrl, "https://weather-data.apple.com/");
        });
    } finally {
        CWA.prototype.Daily = originalDaily;
        Weather.mergeForecast = originalMerge;
    }
});

test("cloneData isolates nested data, typed arrays and primitives", () => {
    const source = { a: { b: [1, { c: 2 }] }, bytes: new Uint8Array([1, 2]), n: 0, text: "x", nothing: null };
    const copy = cloneData(source);
    assert.deepEqual(copy, source);
    copy.a.b[1].c = 99;
    copy.bytes[0] = 9;
    assert.equal(source.a.b[1].c, 2);
    assert.equal(source.bytes[0], 1);
    assert.equal(cloneData(undefined), undefined);
    assert.equal(cloneData(null), null);
    assert.equal(cloneData(5), 5);
});
