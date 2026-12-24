import assert from "node:assert/strict";
import test from "node:test";
import { loonArguments, loonOptionValue } from "../config/loon.mjs";
import { params } from "../config/params.mjs";
import { parseSettings as parseLoon } from "../src/lib/settings.loon.mjs";
import { parseSettings as parseSurge } from "../src/lib/settings.mjs";
import { loonArgumentFor } from "./helpers/loon.mjs";

/**
 * Loon 的 `$argument`（物件）與 Surge 的 `$argument`（字串）必須解析成完全相同的 Settings。
 * 這裡以 Surge 版為標準，逐項比對，避免兩邊的預設值、驗證規則各改各的。
 */

const silent = { warn() {} };
const SURGE_DEFAULTS = parseSurge(undefined, silent);

/** 把 Surge 風格的 `{ 名稱: 值 }` 換成 Loon 物件（DataSets 陣列 → 每個資料集一個 switch，空字串選項 → LOON_EMPTY_OPTION）。 */
function toLoon(values) {
    const result = loonArgumentFor({ LogLevel: "WARN" });
    for (const [name, value] of Object.entries(values)) {
        const param = params.find(item => item.name === name);
        if (param.type === "list") {
            for (const option of param.options) result[`${name}_${option.value}`] = value.includes(option.value);
        } else if (param.type === "enum") {
            result[name] = loonOptionValue(param.options.find(option => option.value === value));
        } else {
            result[name] = value;
        }
    }
    return result;
}

const surgeString = values =>
    Object.entries(values)
        .map(([name, value]) => `${name}=${Array.isArray(value) ? value.join("|") : value}`)
        .join("&");

test("不給 $argument（undefined、null、空物件、Loon 的預設值）時，與 Surge 的預設 Settings 相同", () => {
    for (const argument of [undefined, null, {}, loonArgumentFor({ LogLevel: "WARN" })]) assert.deepEqual(parseLoon(argument, silent), SURGE_DEFAULTS);
});

const cases = [
    { CWA_Token: "CWA-ABC-123", MOENV_Token: "key-1" },
    { CWA_Token: "  CWA-trim  " },
    { RainAlert_Mode: "Weather" },
    { RainAlert_Mode: "Cron" },
    { AirQuality_Provider: "WeatherKit" },
    { AirQuality_CountryOverride: "" },
    { AirQuality_CountryOverride: "CN" },
    { AirQuality_CountryOverride: "HK" },
    { DataSets: [] },
    { DataSets: ["airQuality"] },
    { DataSets: ["currentWeather", "weatherAlerts"] },
    { LogLevel: "ALL" },
    { LogLevel: "OFF" },
    { CWA_Token: "t", MOENV_Token: "m", RainAlert_Mode: "Cron", AirQuality_Provider: "WeatherKit", AirQuality_CountryOverride: "JP", DataSets: ["forecastHourly", "forecastNextHour"], LogLevel: "DEBUG" },
];

test("每一種有效輸入，Loon 與 Surge 解析出相同的 Settings", () => {
    for (const values of cases) {
        // DataSets 在 Surge 預設全開；只覆寫的欄位以外維持預設。
        assert.deepEqual(parseLoon(toLoon(values), silent), parseSurge(surgeString(values), silent), JSON.stringify(values));
    }
});

test("每個 enum 選項與每個資料集開關都能往返", () => {
    for (const param of params.filter(item => item.type === "enum")) {
        for (const option of param.options) {
            const fromLoon = parseLoon(toLoon({ [param.name]: option.value }), silent);
            assert.deepEqual(fromLoon, parseSurge(surgeString({ [param.name]: option.value }), silent), `${param.name}=${JSON.stringify(option.value)}`);
            assert.equal(param.path.reduce((node, key) => node[key], fromLoon), option.value);
        }
    }
    const settings = parseLoon(toLoon({ AirQuality_CountryOverride: "" }), silent);
    assert.equal(settings.AirQuality.CountryOverride, "", "None 換回空字串（不覆寫）");
    for (const argument of loonArguments(params).filter(item => item.control === "switch")) {
        const on = parseLoon({ ...loonArgumentFor(), [argument.name]: true }, silent).DataSets;
        const off = parseLoon({ ...loonArgumentFor(), [argument.name]: false }, silent).DataSets;
        assert.ok(on.includes(argument.option.value));
        assert.ok(!off.includes(argument.option.value));
        assert.equal(on.length - off.length, 1);
    }
});

test("input 的 null 當成空字串；型別不對時退回預設值並只警告參數名稱", () => {
    const warnings = [];
    const logger = { warn: message => warnings.push(message) };
    assert.equal(parseLoon({ CWA_Token: null }, logger).API.CWA.Token, "");
    assert.deepEqual(warnings, []);

    const settings = parseLoon({ CWA_Token: 12345, RainAlert_Mode: "bogus-SECRET", AirQuality_Provider: 7, DataSets_airQuality: "true", DataSets_currentWeather: 0, LogLevel: ["ALL"] }, logger);
    assert.equal(settings.API.CWA.Token, "");
    assert.equal(settings.RainAlert.Mode, "Auto");
    assert.equal(settings.AirQuality.Provider, "Environment");
    assert.ok(settings.DataSets.includes("airQuality") && settings.DataSets.includes("currentWeather"), "型別不對的開關用預設值（開）");
    assert.equal(settings.LogLevel, "WARN");
    assert.equal(warnings.length, 6);
    for (const warning of warnings) assert.doesNotMatch(warning, /SECRET|12345/, "警告不含值");
});

test("$argument 不是物件時全部使用預設值並警告（例如誤用字串參數）", () => {
    const warnings = [];
    assert.deepEqual(parseLoon("CWA_Token=abc&LogLevel=ALL", { warn: message => warnings.push(message) }), SURGE_DEFAULTS);
    assert.equal(warnings.length, 1);
    assert.doesNotMatch(warnings[0], /abc/);
});

test("原型鏈上的欄位不會被當成參數", () => {
    const polluted = Object.create({ CWA_Token: "from-prototype" });
    assert.equal(parseLoon(polluted, silent).API.CWA.Token, "");
});

test("Settings 不含天氣、警特報、未來一小時的資料源選擇器以外的新欄位", () => {
    assert.deepEqual(Object.keys(parseLoon({}, silent)).sort(), Object.keys(SURGE_DEFAULTS).sort());
    assert.deepEqual(parseLoon({}, silent).Weather, { Provider: "CWA" });
});
