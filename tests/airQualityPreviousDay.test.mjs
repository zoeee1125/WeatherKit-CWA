import assert from "node:assert/strict";
import test from "node:test";

import "./helpers/surge.mjs";

const [{ default: AirQuality }, { Console }] = await Promise.all([import("../src/class/AirQuality.mjs"), import("../src/lib/surge.mjs")]);
Console.logLevel = "OFF";

const parameters = { country: "TW", language: "zh-Hant-TW", latitude: 25.033, longitude: 121.5654, version: "v2" };

const station = aqi => ({
    sitename: "站",
    siteid: "1",
    aqi: String(aqi),
    publishtime: "2026/10/21 12:00:00",
    latitude: "25.0330",
    longitude: "121.5654",
});

/** 歷史資料集的一列。 / One row of the history dataset. */
const past = (aqi, datacreationdate = "2026-10-20 12:00", siteid = "1") => ({ siteid, aqi: String(aqi), datacreationdate });

/**
 * 依資料集回傳即時與歷史紀錄。 / Answer the live and history datasets separately.
 * @param {number} aqi 目前 AQI / Current AQI.
 * @param {unknown} history 歷史回應；Error 代表請求失敗 / History payload; an Error fails the request.
 */
async function current(aqi, history) {
    const original = globalThis.$httpClient;
    const requests = [];
    globalThis.$httpClient = {
        get(request, done) {
            requests.push(request);
            const isHistory = new URL(request.url).pathname.endsWith("/aqx_p_488");
            if (isHistory && history instanceof Error) return done(history.message);
            const payload = isHistory ? history : [station(aqi)];
            done(null, { status: 200, headers: {} }, typeof payload === "string" ? payload : JSON.stringify(payload));
        },
    };
    try {
        return { result: await new AirQuality(parameters, "token").Current(), requests };
    } finally {
        globalThis.$httpClient = original;
    }
}

test("the trend compares today's AQI level with the same station at the same hour yesterday", async () => {
    for (const [today, yesterday, expected] of [
        [42, 30, "SAME"],
        [42, 55, "BETTER"],
        [120, 80, "WORSE"],
    ]) {
        const { result } = await current(today, [past(yesterday)]);
        assert.equal(result.previousDayComparison, expected, `${today} vs ${yesterday}`);
    }
});

test("only the same station and the same hour count", async () => {
    const rows = [past(200, "2026-10-20 11:00"), past(200, "2026-10-20 13:00"), past(200, "2026-10-20 12:00", "2"), past(200, "2026-10-21 12:00")];
    assert.equal((await current(42, rows)).result.previousDayComparison, "UNKNOWN");
    assert.equal((await current(42, [...rows, past(60)])).result.previousDayComparison, "BETTER");
});

test("a missing or broken history leaves the trend unknown and keeps the reading", async () => {
    for (const history of [[], [past("")], [past("-99")], "not json", {}, new Error("timeout")]) {
        const { result } = await current(42, history);
        assert.equal(result.index, 42);
        assert.equal(result.previousDayComparison, "UNKNOWN");
    }
});

test("a history payload wrapped in records is accepted", async () => {
    assert.equal((await current(42, { records: [past(30)] })).result.previousDayComparison, "SAME");
});

test("the history query asks only for yesterday's hours, in Taiwan time", async t => {
    // 臺灣時間 2026-10-21 12:30。 / 12:30 Taiwan time.
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-10-21T04:30:00Z") });
    const { requests } = await current(42, []);
    const request = requests.find(({ url }) => url.includes("/aqx_p_488"));
    const url = new URL(request.url);
    assert.equal(url.searchParams.get("filters"), "datacreationdate,GR,2026-10-20 09:00:00|datacreationdate,LE,2026-10-20 13:00:00");
    assert.equal(url.searchParams.get("fields"), "siteid,aqi,datacreationdate");
    assert.ok(!request.url.includes("+"), "spaces must be sent as %20");
    assert.ok(request.timeout > 0 && request.timeout <= 6);
});
