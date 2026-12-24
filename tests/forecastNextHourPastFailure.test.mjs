import assert from "node:assert/strict";
import test from "node:test";

import { store } from "./helpers/surge.mjs";

const [{ default: ForecastNextHour }, { default: QPESUMS }, { Console }] = await Promise.all([
    import("../src/class/ForecastNextHour.mjs"),
    import("../src/class/QPESUMS.mjs"),
    import("../src/lib/surge.mjs"),
]);
Console.logLevel = "OFF";

const location = { latitude: 25.033, longitude: 121.5654, language: "zh-Hant-TW" };

/** 一格的字串：寬度 10 加逗號。 / One cell: ten characters plus the separator. */
const cell = value => `${String(value).padStart(10, " ").slice(0, 10)},`;

/**
 * 假的 QPESUMS：Range 從 0 開始時回檔頭，其餘回整塊相同的格點值。
 * Fake QPESUMS: a Range from 0 answers the header, any other Range answers a block of identical cells.
 * @param {{future: number, past: number | "fail"}} rain 兩個資料集的雨量，`fail` 代表請求失敗 / Rain per dataset; `fail` fails the request.
 */
async function withQpesums({ future, past }, callback) {
    const original = globalThis.$httpClient;
    const issued = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const header = `{"cwaopendata":{"dataset":{"DateTime":"${issued}","contents":{"content": "`.padEnd(QPESUMS.HeaderBytes, " ");
    globalThis.$httpClient = {
        get(request, done) {
            const dataset = request.url.includes(QPESUMS.PastDataset) ? "past" : "future";
            const value = dataset === "past" ? past : future;
            if (value === "fail") return done("network down");
            const range = /bytes=(\d+)-(\d+)/.exec(request.headers?.Range ?? "");
            if (!range) return done(null, { status: 200, headers: {} }, "");
            const [start, end] = [Number(range[1]), Number(range[2])];
            if (start === 0) return done(null, { status: 206, headers: {} }, header);
            const length = end - start + 1;
            return done(null, { status: 206, headers: {} }, cell(value).repeat(Math.ceil(length / QPESUMS.ValueStride)).slice(0, length));
        },
    };
    try {
        return await callback();
    } finally {
        globalThis.$httpClient = original;
    }
}

const onsetKeys = () => [...store.data.keys()].filter(key => key.startsWith("WeatherKitCWA.RainOnset."));

test("fake QPESUMS control: a dry past hour and a wet next hour build an onset", async () => {
    store.data.clear();
    await withQpesums({ future: 2, past: 0 }, async () => {
        const slot = await new ForecastNextHour(location, "token").NextHour();
        assert.ok(slot, "the control case must produce a slot, otherwise the fake is wrong");
        assert.ok(slot.minutes.length > 0);
        assert.equal((await new ForecastNextHour(location, "token").Alert()).reason, "STARTING");
    });
    assert.equal(onsetKeys().length, 1, "an onset anchor is stored for the control case");
});

test("a failed past-hour read creates no rain transition and stores no onset", async () => {
    store.data.clear();
    await withQpesums({ future: 2, past: "fail" }, async () => {
        const slot = await new ForecastNextHour(location, "token").NextHour();
        assert.equal(slot, undefined);
    });
    assert.deepEqual(onsetKeys(), []);
});

test("a failed past-hour read never triggers a rain notification", async () => {
    await withQpesums({ future: 2, past: "fail" }, async () => {
        const result = await new ForecastNextHour(location, "token").Alert();
        assert.equal(result.past, undefined);
        assert.equal(result.alert, false);
        assert.equal(result.reason, "NONE");
    });
});

test("a failed past-hour read does not hide a dry forecast", async () => {
    store.data.clear();
    await withQpesums({ future: 0, past: "fail" }, async () => {
        const slot = await new ForecastNextHour(location, "token").NextHour();
        assert.ok(slot, "a dry next hour is still reported");
        assert.equal(slot.summary.every(({ condition }) => condition === "CLEAR"), true);
    });
});
