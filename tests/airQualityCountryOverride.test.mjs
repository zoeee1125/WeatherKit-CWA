import assert from "node:assert/strict";
import test from "node:test";
import { argumentFor, defaultSettings, withArgument } from "./helpers/surge.mjs";

const { Request } = await import("../src/process/Request.mjs");

const weatherUrl = "https://weatherkit.apple.com/api/v2/weather/zh-Hant-TW/24.793/120.926?dataSets=airQuality,currentWeather&country=TW";

async function requestCountry(argument) {
    return withArgument(argument, async () => {
        const { $request } = await Request({ headers: {}, method: "GET", url: weatherUrl });
        return new URL($request.url).searchParams.get("country");
    });
}

test("air-quality country override rewrites the country sent to Apple", async () => {
    assert.equal(await requestCountry(argumentFor()), "TW");
    assert.equal(await requestCountry(argumentFor({ AirQuality_CountryOverride: "CN" })), "CN");
    assert.equal(await requestCountry(argumentFor({ AirQuality_CountryOverride: "JP" })), "JP");
});

test("air-quality country override leaves places outside Taiwan alone", async () => {
    const tokyo = "https://weatherkit.apple.com/api/v2/weather/ja-JP/35.681/139.767?dataSets=airQuality&country=JP";
    for (const argument of [argumentFor(), argumentFor({ AirQuality_CountryOverride: "US" })]) {
        await withArgument(argument, async () => {
            const { $request } = await Request({ headers: {}, method: "GET", url: tokyo });
            assert.equal(new URL($request.url).searchParams.get("country"), "JP");
        });
    }
});

test("air-quality country override fills in TW for a Taiwan coordinate", async () => {
    await withArgument(argumentFor(), async () => {
        const { $request } = await Request({ headers: {}, method: "GET", url: weatherUrl.replace("&country=TW", "") });
        assert.equal(new URL($request.url).searchParams.get("country"), "TW");
    });
});

test("air-quality country override ships TW by default", () => {
    const settings = defaultSettings();
    assert.equal(settings.AirQuality.CountryOverride, "TW");
    assert.equal(settings.AirQuality.Provider, "Environment");
});
