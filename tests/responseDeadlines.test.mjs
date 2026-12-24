import assert from "node:assert/strict";
import test from "node:test";
import { ByteBuffer } from "flatbuffers";

import { argumentFor, withArgument } from "./helpers/surge.mjs";

const [{ default: WeatherKit2 }, { default: CWA }, { STATIONS }, { default: Weather }, { Response }, { Request }, { Console }] = await Promise.all([
    import("../src/class/WeatherKit2.mjs"),
    import("../src/class/CWA.mjs"),
    import("../src/function/cwaLocations.mjs"),
    import("../src/class/Weather.mjs"),
    import("../src/process/Response.mjs"),
    import("../src/process/Request.mjs"),
    import("../src/lib/surge.mjs"),
]);
Console.logLevel = "OFF";

const TAIPEI = { latitude: 25.033, longitude: 121.5654 };
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const appleMetadata = { attributionUrl: "https://weather-data.apple.com/", expireTime: 1, language: "en-US", latitude: TAIPEI.latitude, longitude: TAIPEI.longitude, providerName: "Apple Weather", readTime: 1, reportedTime: 1, temporarilyUnavailable: false, sourceType: "MODELED" };

/** 編碼器要求這六個陣列都存在。 / The encoder needs all six of these arrays. */
const precipitationByType = Object.fromEntries(["Next1h", "Next24h", "Next6h", "Previous1h", "Previous24h", "Previous6h"].map(name => [`precipitationAmount${name}ByType`, []]));
const appleCurrentWeather = (extra = {}) => ({ metadata: appleMetadata, ...precipitationByType, ...extra });

/** Apple 原始回應：只含指定的資料槽。 / An Apple payload with just the given slots. */
const applePayload = slots => WeatherKit2.encode(undefined, slots);
const decode = (response, names) => WeatherKit2.decode(new ByteBuffer(new Uint8Array(response.body)), names);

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

/**
 * 假的 `$httpClient`：每個請求交給 `handler(request, reply)`，並記錄下來。
 * Fake `$httpClient`: every request goes to `handler(request, reply)` and is recorded.
 */
async function withHttp(handler, callback) {
    const original = globalThis.$httpClient;
    const requests = [];
    const client = (request, done) => {
        requests.push(request);
        handler(request, {
            ok: (body, delay = 0) => setTimeout(() => done(null, { status: 200, headers: {} }, body), delay),
            fail: (message = "network down", delay = 0) => setTimeout(() => done(message), delay),
            hang: () => {},
        });
    };
    globalThis.$httpClient = { get: client, post: client };
    try {
        return await callback(requests);
    } finally {
        globalThis.$httpClient = original;
    }
}

const isCwa = request => request.url.includes("opendata.cwa.gov.tw");
const isMoenv = request => request.url.includes("data.moenv.gov.tw");

const settings = overrides => argumentFor({ CWA_Token: "cwa-token", MOENV_Token: "moenv-token", Weather_Provider: "CWA", AirQuality_Provider: "Environment", NextHour_Provider: "CWA", WeatherAlerts_Provider: "CWA", ...overrides });

async function respond({ slots, dataSets, deadlineMs, argumentOverrides = {} }) {
    const names = dataSets;
    return withArgument(settings({ DataSets: dataSets, ...argumentOverrides }), async () => {
        const response = await Response(
            { headers: {}, url: `https://weatherkit.apple.com/api/v2/weather/en-US/${TAIPEI.latitude}/${TAIPEI.longitude}?country=TW&dataSets=${dataSets.join(",")}` },
            { bodyBytes: applePayload(slots), headers: { "Content-Type": "application/vnd.apple.flatbuffer" } },
            deadlineMs === undefined ? undefined : { slotDeadlineMs: deadlineMs },
        );
        return decode(response, names);
    });
}

test("every upstream request carries an explicit timeout of at most 6 seconds", async () => {
    await withHttp(
        (_request, reply) => reply.fail(),
        async requests => {
            await respond({ slots: {}, dataSets: ["airQuality", "currentWeather", "forecastDaily", "forecastHourly", "forecastNextHour", "weatherAlerts"] });
            await withArgument(settings({}), () => Request({ headers: {}, method: "GET", url: `https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-TW&ids=${TAIPEI.latitude},${TAIPEI.longitude}` }));

            const hosts = new Set(requests.map(({ url }) => new URL(url).hostname));
            for (const host of ["opendata.cwa.gov.tw", "data.moenv.gov.tw"]) assert.ok(hosts.has(host), `no request reached ${host}`);
            assert.ok(requests.length >= 4);
            for (const request of requests) {
                assert.equal(typeof request.timeout, "number", new URL(request.url).pathname);
                assert.ok(request.timeout > 0 && request.timeout <= 6, `${new URL(request.url).pathname}: timeout ${request.timeout}`);
            }
        },
    );
});

test("a slot that misses its deadline keeps Apple's value while the other slots are still encoded", async () => {
    await withHttp(
        (request, reply) => {
            if (isCwa(request)) reply.hang();
            else if (isMoenv(request)) reply.ok(JSON.stringify([station]));
            else reply.fail();
        },
        async () => {
            const started = Date.now();
            const decoded = await respond({
                slots: { currentWeather: appleCurrentWeather({ temperature: 11.5, conditionCode: "CLOUDY" }) },
                dataSets: ["currentWeather", "airQuality"],
                deadlineMs: 150,
            });
            assert.ok(Date.now() - started < 3000, "the response must not wait for the hung request");
            // 逾時的槽：Apple 原值。
            assert.equal(decoded.currentWeather.metadata.providerName, "Apple Weather");
            assert.equal(Math.round(decoded.currentWeather.temperature * 10) / 10, 11.5);
            // 其他槽照常替換。
            assert.equal(decoded.airQuality.index, 55);
            assert.equal(decoded.airQuality.metadata.providerName, "環境部");
        },
    );
});

/** 離臺北最近的觀測站與一份有效的觀測回應，氣溫 30.5。 / The nearest station to Taipei and a valid observation at 30.5 °C. */
function observation() {
    const [id] = STATIONS.reduce((nearest, station) => (CWA.Distance(TAIPEI.latitude, TAIPEI.longitude, station[1], station[2]) < CWA.Distance(TAIPEI.latitude, TAIPEI.longitude, nearest[1], nearest[2]) ? station : nearest));
    return JSON.stringify({
        success: "true",
        records: { Station: [{ StationName: "測試站", StationId: id, ObsTime: { DateTime: new Date().toISOString() }, WeatherElement: { Weather: "晴", AirTemperature: "30.5", RelativeHumidity: "60" } }] },
    });
}

test("control: a valid CWA observation within the deadline replaces Apple's temperature", async () => {
    await withHttp(
        (request, reply) => (isCwa(request) ? reply.ok(observation(), 10) : reply.fail()),
        async () => {
            const decoded = await respond({ slots: { currentWeather: appleCurrentWeather({ temperature: 8.25 }) }, dataSets: ["currentWeather"], deadlineMs: 1000 });
            assert.equal(decoded.currentWeather.metadata.providerName, "中央氣象署");
            assert.equal(Math.round(decoded.currentWeather.temperature * 10) / 10, 30.5);
        },
    );
});

test("a valid result that arrives after the deadline never changes the body or throws", async () => {
    const unhandled = [];
    const listener = reason => unhandled.push(reason);
    process.on("unhandledRejection", listener);
    try {
        await withHttp(
            (request, reply) => (isCwa(request) ? reply.ok(observation(), 300) : reply.fail()),
            async requests => {
                const decoded = await respond({ slots: { currentWeather: appleCurrentWeather({ temperature: 8.25 }) }, dataSets: ["currentWeather"], deadlineMs: 100 });
                const before = JSON.stringify(decoded);
                await sleep(600);
                assert.ok(requests.some(isCwa), "the CWA request really was issued and answered late");
                assert.equal(JSON.stringify(decoded), before);
                assert.equal(decoded.currentWeather.metadata.providerName, "Apple Weather");
                assert.equal(Math.round(decoded.currentWeather.temperature * 100) / 100, 8.25);
            },
        );
        assert.deepEqual(unhandled, []);
    } finally {
        process.off("unhandledRejection", listener);
    }
});

test("no timer is left pending once every slot has finished", async () => {
    await withHttp(
        (request, reply) => (isMoenv(request) ? reply.ok(JSON.stringify([station])) : reply.fail()),
        async () => {
            // 測試執行器自己也有計時器，所以比較前後的數量，而不是要求為 0。
            // The test runner owns timers too, so compare the count before and after instead of expecting zero.
            const timers = () => process.getActiveResourcesInfo().filter(name => name === "Timeout").length;
            const before = timers();
            await respond({ slots: {}, dataSets: ["airQuality"] });
            assert.equal(timers(), before, "the deadline timer must be cleared once the slot finishes");
        },
    );
});

test("an exception inside one slot leaves that slot as Apple sent it and does not affect the others", async () => {
    const original = CWA.prototype.CurrentWeather;
    CWA.prototype.CurrentWeather = () => {
        throw new Error("boom in current weather");
    };
    try {
        await withHttp(
            (request, reply) => (isMoenv(request) ? reply.ok(JSON.stringify([station])) : reply.fail()),
            async () => {
                const decoded = await respond({
                    slots: { currentWeather: appleCurrentWeather({ temperature: 11.5 }) },
                    dataSets: ["currentWeather", "airQuality"],
                });
                assert.equal(decoded.currentWeather.metadata.providerName, "Apple Weather");
                assert.equal(decoded.airQuality.index, 55);
            },
        );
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
        await withHttp(
            (request, reply) => (isMoenv(request) ? reply.ok(JSON.stringify([station])) : reply.fail()),
            async () => {
                const decoded = await respond({
                    slots: { currentWeather: appleCurrentWeather({ temperature: 11.5 }) },
                    dataSets: ["currentWeather", "airQuality"],
                });
                assert.equal(decoded.currentWeather.metadata.providerName, "Apple Weather");
                assert.equal(decoded.airQuality.index, 55);
            },
        );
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
        await withHttp(
            (_request, reply) => reply.fail(),
            async () => {
                const decoded = await respond({
                    slots: { forecastDaily: { metadata: appleMetadata, days: [] } },
                    dataSets: ["forecastDaily"],
                });
                assert.equal(decoded.forecastDaily.metadata.providerName, "Apple Weather");
                assert.equal(decoded.forecastDaily.metadata.attributionUrl, "https://weather-data.apple.com/");
            },
        );
    } finally {
        CWA.prototype.Daily = originalDaily;
        Weather.mergeForecast = originalMerge;
    }
});

test("the daily forecast requests sunrise/sunset together with the township forecast", async () => {
    const pending = [];
    await withHttp(
        (request, reply) => {
            if (isCwa(request)) pending.push({ request, reply });
            else reply.fail();
        },
        async () => {
            const cwa = new CWA({ ...TAIPEI, country: "TW", language: "zh-Hant-TW" }, "cwa-token");
            const daily = cwa.Daily();
            await sleep(30);
            const datasets = pending.map(({ request }) => new URL(request.url).pathname.split("/").at(-1));
            // 兩邊都已發出，卻都還沒回應：代表是並行，不是等預報回來才抓日出日沒。
            assert.ok(datasets.includes("F-D0047-093"), datasets.join());
            assert.ok(datasets.includes("A-B0062-001"), `sunrise was not requested alongside the forecast: ${datasets.join()}`);
            assert.ok(datasets.includes("A-B0063-001"), datasets.join());
            for (const { reply } of pending) reply.fail();
            await daily;
        },
    );
});

test("the weatherAlerts request script answers within its deadline even when CWA hangs", async () => {
    await withHttp(
        (_request, reply) => reply.hang(),
        async () => {
            const started = Date.now();
            const { $response } = await withArgument(settings({}), () =>
                Request({ headers: {}, method: "GET", url: `https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-TW&ids=${TAIPEI.latitude},${TAIPEI.longitude}` }, { deadlineMs: 150 }),
            );
            assert.ok(Date.now() - started < 3000);
            assert.equal($response.status, 200);
            assert.equal($response.body, "[]");
        },
    );
});

test("the deadlines sit well below the module timeouts and the per-request timeout", async () => {
    const { SLOT_DEADLINE_SECONDS } = await import("../src/lib/slot.mjs");
    const { UPSTREAM_TIMEOUT_SECONDS } = await import("../src/lib/surge.mjs");
    assert.ok(UPSTREAM_TIMEOUT_SECONDS <= 6);
    assert.ok(SLOT_DEADLINE_SECONDS >= UPSTREAM_TIMEOUT_SECONDS, "a slot must be allowed at least one full request");
    assert.ok(SLOT_DEADLINE_SECONDS <= 10, "the deadline must leave room before the 20 s module timeout");
});

test("withDeadline reports the first outcome only, and cloneData isolates nested data", async () => {
    const { withDeadline, cloneData } = await import("../src/lib/slot.mjs");

    assert.deepEqual(await withDeadline(async () => 7, 1000), { status: "ok", value: 7 });
    const slow = await withDeadline(() => sleep(200).then(() => "late"), 30);
    assert.equal(slow.status, "timeout");
    assert.equal("value" in slow, false);
    const failed = await withDeadline(() => {
        throw new Error("sync");
    }, 1000);
    assert.equal(failed.status, "error");
    assert.equal(failed.error.message, "sync");
    assert.equal((await withDeadline(() => Promise.reject(new Error("async")), 1000)).status, "error");

    const source = { a: { b: [1, { c: 2 }] }, bytes: new Uint8Array([1, 2]), n: 0 };
    const copy = cloneData(source);
    assert.deepEqual(copy, source);
    copy.a.b[1].c = 99;
    copy.bytes[0] = 9;
    assert.equal(source.a.b[1].c, 2);
    assert.equal(source.bytes[0], 1);
    assert.equal(cloneData(undefined), undefined);
});
