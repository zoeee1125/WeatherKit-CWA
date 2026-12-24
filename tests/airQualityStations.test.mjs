import assert from "node:assert/strict";
import test from "node:test";

import "./helpers/surge.mjs";

const [{ default: AirQuality }, { Console }] = await Promise.all([import("../src/class/AirQuality.mjs"), import("../src/lib/surge.mjs")]);
Console.logLevel = "OFF";

const parameters = { country: "TW", language: "zh-Hant-TW", latitude: 25.033, longitude: 121.5654, version: "v2" };

/**
 * 以假的 `$httpClient` 回傳環境部紀錄，並記錄每次請求。
 * Stand in for `$httpClient`, answering with MOENV records and recording every request.
 * @param {Array<object> | string} payload 紀錄陣列，或原始回應字串 / Records, or a raw response string.
 * @param {(requests: object[]) => Promise<unknown>} callback 測試內容 / Test body.
 */
async function withMoenv(payload, callback) {
    const original = globalThis.$httpClient;
    const requests = [];
    globalThis.$httpClient = {
        get(request, done) {
            requests.push(request);
            done(null, { status: 200, headers: {} }, typeof payload === "string" ? payload : JSON.stringify(payload));
        },
    };
    try {
        return await callback(requests);
    } finally {
        globalThis.$httpClient = original;
    }
}

const station = (overrides = {}) => ({
    sitename: "站",
    siteid: "1",
    aqi: "50",
    pollutant: "",
    "pm2.5": "10",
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
    ...overrides,
});

test("stations without a valid AQI are skipped in favour of the next nearest valid one", async () => {
    const records = [
        station({ sitename: "最近但維護中", siteid: "near", aqi: "", latitude: "25.0331", longitude: "121.5655" }),
        station({ sitename: "最近但負值", siteid: "negative", aqi: "-5", latitude: "25.0332", longitude: "121.5656" }),
        station({ sitename: "最近但缺值碼", siteid: "dash", aqi: "-", latitude: "25.0333", longitude: "121.5657" }),
        station({ sitename: "較遠但有效", siteid: "far", aqi: "88", latitude: "25.1", longitude: "121.6" }),
    ];
    await withMoenv(records, async () => {
        const current = await new AirQuality(parameters, "token").Current();
        assert.equal(current.index, 88);
        assert.equal(current.categoryIndex, 2);
    });
});

test("no replacement is produced when no station has a valid AQI", async () => {
    const records = [station({ siteid: "a", aqi: "" }), station({ siteid: "b", aqi: "-1" }), station({ siteid: "c", aqi: "X" })];
    await withMoenv(records, async () => {
        assert.equal(await new AirQuality(parameters, "token").Current(), undefined);
    });
});

test("negative concentrations are dropped instead of being reported", async () => {
    const records = [station({ aqi: "60", "pm2.5": "-3", pm10: "-99", o3: "40", co: "-0.1", no: "-1" })];
    await withMoenv(records, async () => {
        const current = await new AirQuality(parameters, "token").Current();
        assert.deepEqual(current.pollutants.map(({ pollutantType }) => pollutantType).sort(), ["NO2", "NOX", "OZONE", "SO2"]);
    });
});

test("AQI and concentration parsing rejects negatives and missing-value codes", () => {
    for (const value of ["-1", "-99", "-0.5", "", "-", "X", "N/A", null, undefined]) assert.equal(AirQuality.ToAmount(value), undefined, String(value));
    assert.equal(AirQuality.ToAmount("0"), 0);
    assert.equal(AirQuality.ToAmount(" 12.5 "), 12.5);
});

test("an AQI of zero is valid and is kept", async () => {
    await withMoenv([station({ aqi: "0" })], async () => {
        const current = await new AirQuality(parameters, "token").Current();
        assert.equal(current.index, 0);
        assert.equal(current.categoryIndex, 1);
    });
});
