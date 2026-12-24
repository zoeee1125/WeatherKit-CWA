import assert from "node:assert/strict";
import test from "node:test";
import { ByteBuffer } from "flatbuffers";

import { argumentFor, defaultSettings, withArgument } from "./helpers/surge.mjs";

const [{ default: AirQuality }, { default: AirQualityScale }, { default: WeatherKit2 }, { Request }, { Console }] = await Promise.all([
    import("../src/class/AirQuality.mjs"),
    import("../src/class/AirQualityScale.mjs"),
    import("../src/class/WeatherKit2.mjs"),
    import("../src/process/Request.mjs"),
    import("../src/lib/surge.mjs"),
]);
Console.logLevel = "OFF";

const parameters = { country: "TW", language: "zh-Hant-TW", latitude: 25.033, longitude: 121.5654, version: "v2" };

test("air-quality scale exposes six Traditional Chinese levels with colors", () => {
    const built = new AirQualityScale().Build("zh-Hant-TW", "TW.AQI");
    assert.equal(built.status, 200);
    const scale = JSON.parse(built.body);

    assert.equal(scale.name, "TW.AQI");
    assert.equal(scale.language, "zh-Hant-TW");
    assert.equal(scale.aqi.numerical, true);
    assert.equal(scale.aqi.ascending, true);
    assert.deepEqual(scale.aqi.range, [0, 500]);
    assert.deepEqual(
        scale.aqi.categories.map(({ range }) => range),
        [
            [0, 50],
            [51, 100],
            [101, 150],
            [151, 200],
            [201, 300],
            [301, 500],
        ],
    );
    assert.deepEqual(
        scale.aqi.categories.map(({ categoryNumber }) => categoryNumber),
        [1, 2, 3, 4, 5, 6],
    );
    assert.deepEqual(
        scale.aqi.categories.map(({ categoryName }) => categoryName),
        ["良好", "普通", "對敏感族群不健康", "不健康", "非常不健康", "危害"],
    );
    for (const category of scale.aqi.categories) {
        assert.match(category.color, /^#[0-9A-F]{6}$/i);
        assert.ok(category.recommendation.length > 0);
    }
    assert.ok(scale.aqi.gradient.stops.length > 0);
});

test("air-quality scale falls back to English and rejects unknown scales", () => {
    const english = new AirQualityScale().Build("en-US", "TW.AQI");
    assert.equal(JSON.parse(english.body).language, "en-US");
    assert.equal(JSON.parse(english.body).aqi.categories[0].categoryName, "Good");

    // 未知的「標準」仍然回 undefined，交由呼叫端透傳給 Apple。
    assert.equal(new AirQualityScale().Build("zh-Hant-TW", "UNKNOWN.AQI"), undefined);
    assert.equal(new AirQualityScale().Build("en-GB", "UNKNOWN.AQI"), undefined);
});

test("languages without a local translation fall back to en-US instead of returning undefined", () => {
    // 原本這裡斷言 fr-FR 回 undefined，導致 en-GB、ja-JP 等語言的使用者完全看不到空氣品質卡片。
    // This used to assert that fr-FR yields undefined, which hid the air-quality card for en-GB, ja-JP and the like.
    for (const language of ["en-GB", "en-AU", "ja-JP", "fr-FR", "de-DE", "ko-KR", "zh-Hans-CN", "zh-Hant-HK", "", undefined]) {
        const built = new AirQualityScale().Build(language, "TW.AQI");
        assert.ok(built, String(language));
        assert.equal(built.status, 200, String(language));
        const scale = JSON.parse(built.body);
        assert.equal(scale.language, "en-US", String(language));
        assert.equal(scale.aqi.categories[0].categoryName, "Good", String(language));
    }
    // 有本地翻譯的語言維持原樣。
    assert.equal(JSON.parse(new AirQualityScale().Build("zh-Hant-TW", "TW.AQI").body).language, "zh-Hant-TW");
    assert.equal(JSON.parse(new AirQualityScale().Build("en-US", "TW.AQI").body).language, "en-US");
});

test("scale identifiers lose their trailing numeric version", () => {
    assert.equal(AirQualityScale.StripVersion("TW.AQI.2604"), "TW.AQI");
    assert.equal(AirQualityScale.StripVersion("TW.AQI"), "TW.AQI");
    assert.equal(AirQualityScale.StripVersion(undefined), undefined);
});

test("request answers air-quality scales locally", async () => {
    await withArgument(argumentFor(), async () => {
        for (const [input, expected] of [
            ["TW.AQI", "TW.AQI"],
            ["TW.AQI.2604", "TW.AQI"],
        ]) {
            const { $request, $response } = await Request({
                headers: {},
                method: "GET",
                url: `https://weatherkit.apple.com/api/v1/airQualityScale/zh-Hant-TW/${input}`,
            });

            assert.equal($response?.status, 200, input);
            assert.equal(JSON.parse($response.body).name, expected, input);
            assert.equal(new URL($request.url).pathname, `/api/v1/airQualityScale/zh-Hant-TW/${input}`);
        }
    });
});

test("request answers air-quality scales locally for languages without a translation", async () => {
    await withArgument(argumentFor(), async () => {
        for (const language of ["en-GB", "ja-JP"]) {
            const { $response } = await Request({
                headers: {},
                method: "GET",
                url: `https://weatherkit.apple.com/api/v1/airQualityScale/${language}/TW.AQI.2604`,
            });
            assert.equal($response?.status, 200, language);
            assert.equal(JSON.parse($response.body).language, "en-US", language);
        }
    });
});

test("request leaves unsupported scales to Apple after stripping the version", async () => {
    await withArgument(argumentFor(), async () => {
        const { $request, $response } = await Request({
            headers: {},
            method: "GET",
            url: "https://weatherkit.apple.com/api/v1/airQualityScale/zh-Hant-TW/EPA_NowCast.2604",
        });

        assert.equal($response, undefined);
        assert.equal(new URL($request.url).pathname, "/api/v1/airQualityScale/zh-Hant-TW/EPA_NowCast");
    });
});

test("AQI values map onto the six Taiwan categories", () => {
    const cases = [
        [0, 1],
        [50, 1],
        [51, 2],
        [100, 2],
        [101, 3],
        [150, 3],
        [151, 4],
        [200, 4],
        [201, 5],
        [300, 5],
        [301, 6],
        [500, 6],
    ];
    for (const [aqi, expected] of cases) assert.equal(AirQuality.CategoryNumber(aqi), expected, String(aqi));
    assert.equal(AirQuality.CategoryNumber(undefined), undefined);
});

test("MOENV numeric parsing treats sentinels as absent", () => {
    for (const value of ["", "-", "X", "x", "N/A", "NA", "null", "undefined", null, undefined]) assert.equal(AirQuality.ToNumber(value), undefined, String(value));
    assert.equal(AirQuality.ToNumber(" 20.5 "), 20.5);
    assert.equal(AirQuality.ToNumber("0"), 0);
});

test("MOENV timestamps are parsed as UTC+8", () => {
    assert.equal(AirQuality.ToUnixSeconds("2026/10/21 12:00:00"), Date.parse("2026-10-21T12:00:00+08:00") / 1000);
    assert.equal(AirQuality.ToUnixSeconds(""), undefined);
    assert.equal(AirQuality.ToUnixSeconds("not a time"), undefined);
});

test("air-quality fixture produces a complete WeatherKit fragment", async () => {
    const provider = new AirQuality(parameters, "", { useFixture: true });
    const current = await provider.Current();

    assert.equal(provider.available, true);
    assert.equal(current.scale, AirQualityScale.RequestName);
    assert.equal(current.index, 72);
    assert.equal(current.categoryIndex, 2);
    assert.equal(current.primaryPollutant, "PM2_5");
    assert.equal(current.metadata.providerName, "環境部");
    assert.equal(current.metadata.sourceType, "STATION");
    assert.equal(current.pollutants.length, 8);
    // 單位依污染物而定：PM 是 µg/m³，氣態污染物是 ppb（見下一個測試）。
    // Units depend on the pollutant: PM is µg/m³, the gases are ppb (see the next test).
    const expectedUnits = { PM2_5: "MICROGRAMS_PER_CUBIC_METER", PM10: "MICROGRAMS_PER_CUBIC_METER" };
    for (const pollutant of current.pollutants) {
        assert.equal(typeof pollutant.amount, "number");
        assert.equal(pollutant.units, expectedUnits[pollutant.pollutantType] ?? "PARTS_PER_BILLION", pollutant.pollutantType);
    }
});

test("pollutants carry the units MOENV reports, using only enum values the schema supports", async () => {
    const provider = new AirQuality(parameters, "", { useFixture: true });
    const current = await provider.Current();
    const byType = Object.fromEntries(current.pollutants.map(pollutant => [pollutant.pollutantType, pollutant]));

    // 細懸浮微粒與懸浮微粒：µg/m³。
    assert.deepEqual(byType.PM2_5, { pollutantType: "PM2_5", amount: 20, units: "MICROGRAMS_PER_CUBIC_METER" });
    assert.deepEqual(byType.PM10, { pollutantType: "PM10", amount: 35, units: "MICROGRAMS_PER_CUBIC_METER" });
    // 臭氧、二氧化氮、二氧化硫、一氧化氮、氮氧化物：ppb。
    assert.deepEqual(byType.OZONE, { pollutantType: "OZONE", amount: 58, units: "PARTS_PER_BILLION" });
    assert.deepEqual(byType.NO2, { pollutantType: "NO2", amount: 7, units: "PARTS_PER_BILLION" });
    assert.deepEqual(byType.SO2, { pollutantType: "SO2", amount: 1.6, units: "PARTS_PER_BILLION" });
    assert.deepEqual(byType.NO, { pollutantType: "NO", amount: 1.2, units: "PARTS_PER_BILLION" });
    assert.deepEqual(byType.NOX, { pollutantType: "NOX", amount: 8.2, units: "PARTS_PER_BILLION" });
    // 一氧化碳環境部以 ppm 發布，schema 沒有 ppm 列舉，所以換算成 ppb：0.35 ppm = 350 ppb。
    // MOENV reports CO in ppm and the schema has no ppm enum, so it is converted to ppb.
    assert.deepEqual(byType.CO, { pollutantType: "CO", amount: 350, units: "PARTS_PER_BILLION" });
});

test("air-quality provider requires an API key unless a fixture is used", async () => {
    const withoutKey = new AirQuality(parameters, "");
    assert.equal(withoutKey.available, false);
    assert.equal(await withoutKey.Current(), undefined);

    const withKey = new AirQuality(parameters, "token");
    assert.equal(withKey.available, true);
});

test("air-quality fragment round-trips through the FlatBuffer codec", async () => {
    const provider = new AirQuality(parameters, "", { useFixture: true });
    const current = await provider.Current();
    const apple = {
        metadata: { attributionUrl: "https://weather-data.apple.com/", expireTime: 1, language: "zh-TW", latitude: 25.033, longitude: 121.5654, providerName: "Apple Weather", readTime: 1, reportedTime: 1, temporarilyUnavailable: false, sourceType: "MODELED" },
        scale: "EPA_NowCast",
        index: 40,
        categoryIndex: 1,
        pollutants: [],
        previousDayComparison: "UNKNOWN",
        primaryPollutant: "PM2_5",
        isSignificant: false,
    };
    const merged = { ...apple, ...current, metadata: { ...apple.metadata, ...current.metadata } };

    const rawBody = WeatherKit2.encode(undefined, { airQuality: merged });
    const decoded = WeatherKit2.decode(new ByteBuffer(rawBody), ["airQuality"]);

    // 注入的標準識別碼帶修訂版號，用來讓天氣 App 重新抓取定義（見 AirQualityScale.Revision）。
    // The injected scale carries the revision so the Weather app refetches the definition.
    assert.equal(decoded.airQuality.scale, AirQualityScale.RequestName);
    assert.equal(decoded.airQuality.scale, `TW.AQI.${AirQualityScale.Revision}`);
    assert.equal(decoded.airQuality.index, 72);
    assert.equal(decoded.airQuality.categoryIndex, 2);
    assert.equal(decoded.airQuality.pollutants.length, 8);
    assert.equal(decoded.airQuality.metadata.providerName, "環境部");
});

test("air-quality settings ship with Environment defaults", () => {
    const settings = defaultSettings();
    assert.equal(settings.AirQuality.Provider, "Environment");
    assert.equal(settings.API.Environment.Token, "");
    assert.ok(settings.DataSets.includes("airQuality"));
});
