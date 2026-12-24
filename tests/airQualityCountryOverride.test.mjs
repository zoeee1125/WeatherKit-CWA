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

test("air-quality country override ships empty by default", () => {
    const settings = defaultSettings();
    assert.equal(settings.AirQuality.CountryOverride, "");
    assert.equal(settings.AirQuality.Provider, "Environment");
});
