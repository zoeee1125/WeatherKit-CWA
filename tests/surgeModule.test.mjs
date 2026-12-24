import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { params } from "../config/params.mjs";
import { buildModule } from "../scripts/build-module.mjs";
import { parseSettings } from "../src/lib/settings.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BUILD_SCRIPT = path.join(ROOT, "scripts/build-module.mjs");
const coordinatePattern = String.raw`-?[0-9]+(?:\.[0-9]+)?,-?[0-9]+(?:\.[0-9]+)?`;
const weatherAlertsCoordinateHandlerPattern = String.raw`^https?:\/\/weatherkit\.apple\.com\/api\/v1\/weatherAlerts[^#]*[?&]ids=${coordinatePattern}(?:&|$)`;
const unsafeOpenEndedQuantifier = "{6" + ",}";
// 上游品牌字樣不得寫進 repo，這裡拆開組字串。
// The upstream branding must not appear in the repo, so the pattern is assembled at runtime.
const upstreamBranding = new RegExp(["i", "Ringo"].join(""), "i");
const releaseBase = "https://github.com/zoeee1125/WeatherKit-CWA/releases/latest/download";

const expectedArguments =
    "CWA_Token,MOENV_Token,Weather_Provider:CWA,WeatherAlerts_Provider:CWA,NextHour_Provider:CWA,RainAlert_Mode:Auto,AirQuality_Provider:Environment,AirQuality_CountryOverride,DataSets:airQuality|currentWeather|forecastDaily|forecastHourly|forecastNextHour|weatherAlerts,LogLevel:WARN";
const expectedScriptArgument =
    "CWA_Token={{{CWA_Token}}}&MOENV_Token={{{MOENV_Token}}}&Weather_Provider={{{Weather_Provider}}}&WeatherAlerts_Provider={{{WeatherAlerts_Provider}}}&NextHour_Provider={{{NextHour_Provider}}}&RainAlert_Mode={{{RainAlert_Mode}}}&AirQuality_Provider={{{AirQuality_Provider}}}&AirQuality_CountryOverride={{{AirQuality_CountryOverride}}}&DataSets={{{DataSets}}}&LogLevel={{{LogLevel}}}";
const defaultSettings = {
    DataSets: ["airQuality", "currentWeather", "forecastDaily", "forecastHourly", "forecastNextHour", "weatherAlerts"],
    Weather: { Provider: "CWA" },
    WeatherAlerts: { Provider: "CWA" },
    NextHour: { Provider: "CWA" },
    RainAlert: { Mode: "Auto" },
    AirQuality: { Provider: "Environment", CountryOverride: "", UseFixture: false },
    API: { CWA: { Token: "" }, Environment: { Token: "" } },
    LogLevel: "WARN",
};

const readModule = () => readFile(new URL("../dist/WeatherKit-CWA.sgmodule", import.meta.url), "utf8");
const readTemplate = () => readFile(new URL("../scripts/module.template", import.meta.url), "utf8");

/** 把模組拆成中繼資料與各區段的行。 / Split the module into metadata and section lines. */
function parseModule(text) {
    const metadata = new Map();
    const sections = new Map();
    let current;
    for (const line of text.split("\n")) {
        if (line.startsWith("#!")) {
            const index = line.indexOf("=");
            assert.ok(!metadata.has(line.slice(2, index)), `重複的中繼資料 ${line}`);
            metadata.set(line.slice(2, index), line.slice(index + 1));
        } else if (/^\[.+\]$/.test(line)) {
            current = line.slice(1, -1);
            sections.set(current, []);
        } else if (line.trim() !== "") {
            assert.ok(current, `區段外的內容 ${line}`);
            sections.get(current).push(line);
        }
    }
    return { metadata, sections };
}

/** 解析 `名稱 = k=v, k="v,含逗號"`；引號內的逗號不分段。 / Parse a script line, keeping commas inside quotes. */
function parseScriptLine(line) {
    const separator = line.indexOf(" = ");
    const name = line.slice(0, separator);
    const fields = [];
    let field = "";
    let quoted = false;
    for (const char of line.slice(separator + 3)) {
        if (char === '"') quoted = !quoted;
        if (char === "," && !quoted) {
            fields.push(field.trim());
            field = "";
        } else field += char;
    }
    fields.push(field.trim());
    const values = new Map();
    for (const item of fields) {
        const index = item.indexOf("=");
        const key = item.slice(0, index);
        assert.ok(!values.has(key), `${name} 重複的參數 ${key}`);
        values.set(key, item.slice(index + 1));
    }
    return { name, values };
}

const unquote = value => (value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value);

async function scriptLines() {
    const { sections } = parseModule(await readModule());
    return sections.get("Script").map(parseScriptLine);
}

/**
 * 模擬 Surge：使用者值優先，其次 `#!arguments` 的預設值；沒有預設值又沒填的參數代入 noDefault（null 表示佔位符原樣保留）。
 * Simulate Surge: user value first, then the `#!arguments` default; undeclared defaults use noDefault (null keeps the placeholder).
 */
async function substitute(user = {}, noDefault = "") {
    const { metadata } = parseModule(await readModule());
    const defaults = new Map();
    for (const item of metadata.get("arguments").split(",")) {
        const index = item.indexOf(":");
        if (index < 0) defaults.set(item, undefined);
        else defaults.set(item.slice(0, index), item.slice(index + 1));
    }
    const requestLine = (await scriptLines()).find(line => line.name.includes("v2.weather.request"));
    const argument = unquote(requestLine.values.get("argument"));
    return argument.replace(/\{\{\{([A-Za-z0-9_]+)\}\}\}/g, (placeholder, name) => {
        assert.ok(defaults.has(name), `佔位符 ${name} 沒有在 #!arguments 宣告`);
        if (Object.hasOwn(user, name)) return user[name];
        if (defaults.get(name) !== undefined) return defaults.get(name);
        return noDefault ?? placeholder;
    });
}

function collectingLogger() {
    const messages = [];
    return { messages, warn: message => messages.push(message) };
}

const packageJson = async () => JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

test("WeatherAlerts hooks accept coordinate ids as the first or a later query parameter", async () => {
    const line = (await scriptLines()).find(item => item.name.includes("weatherAlerts.api.request"));
    assert.equal(line.values.get("pattern"), `"${weatherAlertsCoordinateHandlerPattern}"`, "pattern 含逗號，必須整段加引號");
    const coordinateHandlerRegex = new RegExp(unquote(line.values.get("pattern")));
    assert.match("https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-Hant-TW&ids=25.037,121.566", coordinateHandlerRegex);
    assert.match("https://weatherkit.apple.com/api/v1/weatherAlerts?timezone=Asia%2FTaipei&ids=25.037,121.566&country=TW", coordinateHandlerRegex);
    // ids 是第一個參數時也要命中。 / ids as the first query parameter must match too.
    assert.match("https://weatherkit.apple.com/api/v1/weatherAlerts?ids=25.037,121.566", coordinateHandlerRegex);
    assert.match("https://weatherkit.apple.com/api/v1/weatherAlerts?ids=25.037,121.566&lang=zh-Hant-TW", coordinateHandlerRegex);
    assert.match("http://weatherkit.apple.com/api/v1/weatherAlerts?ids=-25,-121.5", coordinateHandlerRegex);
    assert.doesNotMatch("https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-Hant-TW&ids=25.037%2C121.566", coordinateHandlerRegex);
    assert.doesNotMatch("https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-Hant-TW&ids=25.037%2c121.566", coordinateHandlerRegex);
    assert.doesNotMatch("https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-Hant-TW&ids=.037,121.566", coordinateHandlerRegex);
    assert.doesNotMatch("https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-Hant-TW", coordinateHandlerRegex);
    assert.doesNotMatch("https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-Hant-TW&ids=35889ee6-fa82-5f9f-8e49-fad78c4f383a", coordinateHandlerRegex);
    assert.doesNotMatch("https://weatherkit.apple.com/api/v1/weatherAlerts?ids=35889ee6-fa82-5f9f-8e49-fad78c4f383a", coordinateHandlerRegex);
    // ids 前面必須是 ? 或 &，fragment 內的 ids 不算。 / ids must follow ? or &, and never inside the fragment.
    assert.doesNotMatch("https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-Hant-TW&xids=25.037,121.566", coordinateHandlerRegex);
    assert.doesNotMatch("https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-Hant-TW#&ids=25.037,121.566", coordinateHandlerRegex);
    assert.doesNotMatch("https://weatherkit.apple.com/api/v1/availability/25.037/121.566?ids=25.037,121.566", coordinateHandlerRegex);
});

test("Surge module hooks Apple weatherAlerts coordinates without QWeather page redirects", async () => {
    const content = await readModule();
    assert.ok(content.includes(`pattern="${weatherAlertsCoordinateHandlerPattern}"`));
    assert.match(content, /api\\\/v1\\\/weatherAlerts\[\^#\]\*\[\?&\]ids=/);
    assert.ok(!content.includes(unsafeOpenEndedQuantifier));
    assert.doesNotMatch(content, /alertDetails\.index\.response/);
    assert.doesNotMatch(content, /party=qweather/);
    assert.doesNotMatch(content, /www\.qweather\.com/);
    assert.doesNotMatch(content, /-[0-9]\{9\}/);
    assert.match(content, /weatherkit\.apple\.com/);
});

test("package scripts build the bundles and the module without the old argument builder", async () => {
    const pkg = await packageJson();
    assert.equal(pkg.scripts.build, "rollup -c && node scripts/build-module.mjs");
    assert.equal(pkg.scripts.test, "npm run build && node --test tests/*.test.mjs");
    const text = JSON.stringify(pkg);
    assert.doesNotMatch(text, /arguments-builder|sgmoudle|npm-run-all|puppeteer|surge2egern/);
    assert.equal(pkg.overrides, undefined);
    assert.equal(pkg.openUrl, undefined, "BoxJs 的 openUrl 已移除");
});

test("Surge module hooks the v2 weather request so country overrides apply", async () => {
    // country 覆寫在 Request 腳本；正式版若沒有 v2 天氣的 request hook，覆寫永遠不會執行。
    // The country override lives in the Request script; without a v2 weather request hook in the
    // production module it never runs.
    const template = await readTemplate();
    assert.ok(template.includes("api.v2.weather.request"));
    assert.ok(template.includes("api\\/v2\\/weather\\/"));

    // 產生出的正式模組也要帶到這個 hook。
    const line = (await scriptLines()).find(item => item.name === "🌤 WeatherKit.api.v2.weather.request");
    assert.ok(line, "sgmodule 缺少 v2 天氣 request hook");
    assert.equal(line.values.get("type"), "http-request");
    assert.equal(line.values.get("pattern"), String.raw`^https?:\/\/weatherkit\.apple\.com\/api\/v2\/weather\/`);
    assert.equal(line.values.get("script-path"), `${releaseBase}/request.bundle.js`);
});

test("script arguments pass every module parameter as raw {{{placeholders}}}", async () => {
    // 被 HTML 轉義的 argument（例如 DataSets&#x3D;&quot;...&quot;）會讓 Surge 的 {{{變數}}} 佔位符無法代入，
    // 腳本等於拿不到任何模組參數。產生器不做 HTML 轉義，也不得替換 Surge 的佔位符。
    // An HTML-escaped argument (e.g. DataSets&#x3D;&quot;...&quot;) keeps Surge's {{{name}}} placeholders from
    // resolving; the generator must neither escape nor substitute them.
    const content = await readModule();
    assert.doesNotMatch(content, /&#x3D;|&quot;|&amp;/, "argument 被 HTML 轉義");
    assert.doesNotMatch(content, /(?<!\{)\{\{(?!\{)|@@/, "殘留產生器的記號或雙大括號");
    const lines = await scriptLines();
    assert.equal(lines.length, 6);
    for (const line of lines) {
        assert.equal(line.values.get("argument"), `"${expectedScriptArgument}"`, `${line.name} 的 argument 不對`);
    }
    const requestLine = lines.find(line => line.name.includes("api.v2.weather.request"));
    assert.ok(requestLine.values.get("argument").includes("DataSets={{{DataSets}}}"), "請求腳本參數未正確展開");
});

test("CWA-only settings expose the provider, datasets, token, and Traditional Chinese copy", async () => {
    const [paramsText, database, types, module] = await Promise.all([
        readFile(new URL("../config/params.mjs", import.meta.url), "utf8"),
        readFile(new URL("../src/function/database.mjs", import.meta.url), "utf8"),
        readFile(new URL("../src/types.d.ts", import.meta.url), "utf8"),
        readModule(),
    ]);
    const byName = Object.fromEntries(params.map(param => [param.name, param]));
    const values = param => param.options.map(option => option.value);

    // 參數名稱只用英數字與底線，並各自對應到 Settings 的路徑；Storage 與 BoxJs 已移除。
    // Parameter names only use letters, digits and underscores, each mapped to a Settings path; Storage and BoxJs are gone.
    assert.deepEqual(Object.fromEntries(params.map(param => [param.name, param.path.join(".")])), {
        CWA_Token: "API.CWA.Token",
        MOENV_Token: "API.Environment.Token",
        Weather_Provider: "Weather.Provider",
        WeatherAlerts_Provider: "WeatherAlerts.Provider",
        NextHour_Provider: "NextHour.Provider",
        RainAlert_Mode: "RainAlert.Mode",
        AirQuality_Provider: "AirQuality.Provider",
        AirQuality_CountryOverride: "AirQuality.CountryOverride",
        DataSets: "DataSets",
        LogLevel: "LogLevel",
    });
    assert.doesNotMatch(paramsText + module, /Storage|BoxJs|PersistentStore/);

    // 天氣與天氣警特報只提供 WeatherKit 與中央氣象署。
    // Weather and weather alerts only offer WeatherKit and CWA.
    assert.equal(byName.Weather_Provider.default, "CWA");
    assert.deepEqual(values(byName.Weather_Provider), ["WeatherKit", "CWA"]);
    assert.equal(byName.WeatherAlerts_Provider.default, "CWA");
    assert.deepEqual(values(byName.WeatherAlerts_Provider), ["WeatherKit", "CWA"]);
    assert.doesNotMatch(paramsText + module, /ColorfulClouds|QWeather|WAQI/);
    assert.equal(byName.AirQuality_Provider.default, "Environment");
    assert.deepEqual(values(byName.AirQuality_Provider), ["WeatherKit", "Environment"]);
    assert.equal(byName.MOENV_Token.type, "token");

    // 發布版資料集只包含中央氣象署實際提供的項目。
    // The released dataset list only contains what CWA actually provides.
    const dataSets = byName.DataSets;
    assert.equal(dataSets.title, "[資料集]");
    assert.deepEqual(dataSets.default, ["airQuality", "currentWeather", "forecastDaily", "forecastHourly", "forecastNextHour", "weatherAlerts"]);
    assert.deepEqual(
        dataSets.options.map(option => [option.value, option.label]),
        [
            ["airQuality", "空氣品質"],
            ["currentWeather", "目前天氣"],
            ["forecastDaily", "每日預報"],
            ["forecastHourly", "逐時預報"],
            ["forecastNextHour", "未來一小時降水"],
            ["weatherAlerts", "天氣警特報"],
        ],
    );
    assert.doesNotMatch(paramsText + module, /news|locationInfo|trendComparison|weatherChange/);
    assert.equal(dataSets.description, "選擇需要解析並處理的資料集；未選擇的資料槽始終保持原樣透傳，不作修改。");

    // 降雨通知方式預設交給天氣 App 原生通知，排程只在天氣 App 沒有更新時補送。
    // The notification mode defaults to native-first, with the scheduled script only as a fallback.
    assert.equal(byName.RainAlert_Mode.default, "Auto");
    assert.deepEqual(values(byName.RainAlert_Mode), ["Auto", "Weather", "Cron"]);

    // 不給 $argument 時的完整預設設定；Settings 的預設值只存在於 config/params.mjs。
    // The complete default Settings without any $argument; their only source is config/params.mjs.
    assert.deepEqual(parseSettings(undefined), {
        API: { CWA: { Token: "" }, Environment: { Token: "" } },
        AirQuality: { CountryOverride: "", Provider: "Environment", UseFixture: false },
        DataSets: ["airQuality", "currentWeather", "forecastDaily", "forecastHourly", "forecastNextHour", "weatherAlerts"],
        LogLevel: "WARN",
        NextHour: { Provider: "CWA" },
        RainAlert: { Mode: "Auto" },
        Weather: { Provider: "CWA" },
        WeatherAlerts: { Provider: "CWA" },
    });
    assert.doesNotMatch(database, /\bSettings:\s*\{/);

    assert.match(types, /Provider: 'WeatherKit' \| 'CWA'/);
    assert.match(types, /Mode: 'Auto' \| 'Weather' \| 'Cron'/);
    assert.doesNotMatch(types, /Storage/);
    assert.doesNotMatch(types, upstreamBranding);

    // 設定介面不得殘留簡體中文。
    // The settings UI must not keep Simplified Chinese copy.
    assert.doesNotMatch(paramsText, /[数气预调选换围权单浓质码标记]/);
    assert.doesNotMatch(module, /[数气预调选换围权单浓质码标记]/);
});

test("Surge module hooks the air-quality scale so the local TW.AQI definition is served", async () => {
    // Request.mjs 會在本地回應 /api/v1/airQualityScale/；沒有 request hook 就永遠不會執行，
    // 天氣 App 只能向 Apple 取得不存在的 TW.AQI 定義，空氣品質卡片也就不會渲染。
    // Request.mjs answers /api/v1/airQualityScale/ locally; without a request hook the Weather app
    // only ever asks Apple for a TW.AQI definition that does not exist.
    const template = await readTemplate();
    assert.ok(template.includes("api.v1.airQualityScale.request"), "module.template 缺少空氣品質標準 request hook");
    assert.ok(template.includes("api\\/v1\\/airQualityScale\\/"), "module.template 缺少空氣品質標準的 URL 規則");

    // 產生出的模組也要帶到這個 hook。
    const line = (await scriptLines()).find(item => item.name === "🌤 WeatherKit.api.v1.airQualityScale.request");
    assert.ok(line, "sgmodule 缺少空氣品質標準 request hook");
    assert.equal(line.values.get("pattern"), String.raw`^https?:\/\/weatherkit\.apple\.com\/api\/v1\/airQualityScale\/`);
});

test("Surge module schedules the rain alert", async () => {
    // 降雨通知由排程腳本執行；沒有排程條目就永遠不會發通知。
    // The rain alert runs from a scheduled script; without a schedule entry it never fires.
    const content = await readModule();
    assert.match(content, /type=cron, cronexp="\*\/30 \* \* \* \*"/, "Surge 排程表達式");
    const line = (await scriptLines()).find(item => item.name === "🌤 WeatherKit.rainAlert.cron");
    assert.ok(line, "sgmodule 缺少降雨通知排程");
    assert.equal(line.values.get("cronexp"), '"*/30 * * * *"');
    assert.equal(line.values.get("wake-system"), "true", "Surge 需要 wake-system 才不會漏觸發");
    assert.equal(line.values.get("script-path"), `${releaseBase}/notify.bundle.js`, "Surge 排程腳本路徑");
});

test("Surge module refreshes remote scripts hourly", async () => {
    // Surge 的外置資源預設 24 小時才檢查一次，使用者要等一天才拿到新腳本。
    // Surge checks remote resources once a day by default, so users wait a full day for a new script.
    for (const line of await scriptLines()) {
        assert.equal(line.values.get("script-update-interval"), "3600", line.name);
    }
});

test("every [Script] line declares its type, engine, timeout, booleans, and script path", async () => {
    const expected = {
        "🌤 WeatherKit.api.v1.availability.response": {
            type: "http-response",
            pattern: String.raw`^https?:\/\/weatherkit\.apple\.com\/api\/v1\/availability\/`,
            "requires-body": "true",
            timeout: "10",
            script: "response",
        },
        "🌤 WeatherKit.api.v1.airQualityScale.request": {
            type: "http-request",
            pattern: String.raw`^https?:\/\/weatherkit\.apple\.com\/api\/v1\/airQualityScale\/`,
            timeout: "10",
            script: "request",
        },
        "🌤 WeatherKit.api.v1.weatherAlerts.api.request": {
            type: "http-request",
            pattern: `"${weatherAlertsCoordinateHandlerPattern}"`,
            timeout: "20",
            script: "request",
        },
        "🌤 WeatherKit.api.v2.weather.request": {
            type: "http-request",
            pattern: String.raw`^https?:\/\/weatherkit\.apple\.com\/api\/v2\/weather\/`,
            timeout: "10",
            script: "request",
        },
        "🌤 WeatherKit.api.v2.weather.response": {
            type: "http-response",
            pattern: String.raw`^https?:\/\/weatherkit\.apple\.com\/api\/v2\/weather\/`,
            "requires-body": "true",
            "binary-body-mode": "true",
            timeout: "20",
            script: "response",
        },
        "🌤 WeatherKit.rainAlert.cron": {
            type: "cron",
            cronexp: '"*/30 * * * *"',
            "wake-system": "true",
            timeout: "30",
            script: "notify",
        },
    };
    const lines = await scriptLines();
    assert.deepEqual(
        lines.map(line => line.name),
        Object.keys(expected),
    );
    for (const line of lines) {
        const { script, ...fields } = expected[line.name];
        const actual = Object.fromEntries(line.values);
        assert.deepEqual(actual, {
            ...fields,
            engine: "webview",
            "script-path": `${releaseBase}/${script}.bundle.js`,
            "script-update-interval": "3600",
            argument: `"${expectedScriptArgument}"`,
        });
    }
});

test("[Rule] keeps the three telemetry blocks and drops the ASN/QUIC rule", async () => {
    const { sections } = parseModule(await readModule());
    assert.deepEqual(sections.get("Rule"), [
        "DOMAIN,weather-analytics-events.apple.com,REJECT-DROP",
        "DOMAIN-SUFFIX,tthr.apple.com,REJECT-DROP,extended-matching",
        "DOMAIN,tether.edge.apple,REJECT-DROP,extended-matching",
    ]);
    const content = await readModule();
    assert.doesNotMatch(content, /IP-ASN|QUIC/);
    assert.deepEqual(sections.get("MITM"), ["hostname = %APPEND% weatherkit.apple.com"]);
    assert.deepEqual([...sections.keys()], ["Rule", "Script", "MITM"]);
});

test("module metadata comes from package.json and declares the parameter table", async () => {
    const content = await readModule();
    const pkg = await packageJson();
    const { metadata } = parseModule(content);
    assert.deepEqual([...metadata.keys()], ["name", "desc", "author", "homepage", "icon", "category", "date", "version", "arguments", "arguments-desc"]);
    assert.equal(metadata.get("name"), "🌤 WeatherKit-CWA");
    assert.equal(metadata.get("desc"), "iOS 18 & macOS 15 & watchOS 11\\n1.解鎖全部天氣功能\\n2.將天氣資料改為中央氣象署（臺灣）\\n3.將天氣警特報改為中央氣象署（臺灣）");
    assert.equal(
        metadata.get("author"),
        "VirgilClyne[https://github.com/VirgilClyne],WordlessEcho[https://github.com/WordlessEcho],001[https://github.com/001ProMax],hhh2210[https://github.com/hhh2210]",
    );
    assert.equal(metadata.get("homepage"), "https://github.com/zoeee1125/WeatherKit-CWA");
    assert.equal(metadata.get("icon"), pkg.icon);
    assert.equal(metadata.get("category"), "WeatherKit-CWA");
    assert.match(metadata.get("date"), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.equal(metadata.get("version"), pkg.version);
    assert.equal(metadata.get("arguments"), expectedArguments);

    const desc = metadata.get("arguments-desc");
    assert.ok(desc.includes("以 | 分隔"), "要說明清單以 | 分隔");
    assert.ok(desc.includes("不可含 & 與雙引號"), "要說明值不可含 & 與雙引號");
    for (const param of params) assert.ok(desc.includes(`${param.name} ${param.title}`), `arguments-desc 缺少 ${param.name}`);
    assert.equal(desc.split("\\n").length, params.length + 1, "每個參數一行，用字面 \\n 分行");

    assert.doesNotMatch(content, upstreamBranding);
    assert.doesNotMatch(content, /openUrl|boxjs/i);
});

test("module defaults round-trip through Surge substitution into the expected Settings", async () => {
    // 全部預設；沒有預設值的參數代入空字串，或佔位符原樣保留（手冊沒寫 Surge 會代入什麼）。
    // All defaults; parameters without a default become empty or keep the raw placeholder (the manual does not say which).
    for (const noDefault of ["", null]) {
        const logger = collectingLogger();
        assert.deepEqual(parseSettings(await substitute({}, noDefault), logger), defaultSettings);
        assert.deepEqual(logger.messages, []);
    }

    // 使用者覆寫授權碼、資料集與資料源；授權碼去頭尾空白。
    // User overrides for tokens, datasets and providers; tokens are trimmed.
    assert.deepEqual(
        parseSettings(
            await substitute({
                CWA_Token: " CWA-12345678-ABCD-EF01-2345-6789ABCDEF01 ",
                MOENV_Token: "moenv-key",
                DataSets: "currentWeather|weatherAlerts",
                Weather_Provider: "WeatherKit",
                AirQuality_Provider: "WeatherKit",
                AirQuality_CountryOverride: "JP",
                RainAlert_Mode: "Cron",
                LogLevel: "DEBUG",
            }),
            collectingLogger(),
        ),
        {
            ...defaultSettings,
            DataSets: ["currentWeather", "weatherAlerts"],
            Weather: { Provider: "WeatherKit" },
            RainAlert: { Mode: "Cron" },
            AirQuality: { Provider: "WeatherKit", CountryOverride: "JP", UseFixture: false },
            API: { CWA: { Token: "CWA-12345678-ABCD-EF01-2345-6789ABCDEF01" }, Environment: { Token: "moenv-key" } },
            LogLevel: "DEBUG",
        },
    );

    // 使用者清空 DataSets：空陣列，全部資料集原樣透傳。
    // A cleared DataSets is an empty list, so every dataset passes through untouched.
    assert.deepEqual(parseSettings(await substitute({ DataSets: "" }), collectingLogger()).DataSets, []);

    // 只填其中一個授權碼，另一個沒有預設值的參數保持空白。
    // Filling one token leaves the other no-default parameters empty.
    for (const noDefault of ["", null]) {
        const settings = parseSettings(await substitute({ MOENV_Token: "only-moenv" }, noDefault), collectingLogger());
        assert.deepEqual(settings.API, { CWA: { Token: "" }, Environment: { Token: "only-moenv" } });
        assert.equal(settings.AirQuality.CountryOverride, "");
    }

    // 非法的列舉值退回預設值並 warn；warn 只帶參數名稱，不帶值。
    // Invalid enum values fall back to the default and warn with the parameter name only.
    const logger = collectingLogger();
    const invalid = parseSettings(await substitute({ Weather_Provider: "QWeather", LogLevel: "verbose", AirQuality_CountryOverride: "TW" }), logger);
    assert.equal(invalid.Weather.Provider, "CWA");
    assert.equal(invalid.LogLevel, "WARN");
    assert.equal(invalid.AirQuality.CountryOverride, "");
    assert.equal(logger.messages.length, 3);
    assert.ok(logger.messages.some(message => message.includes("Weather_Provider")));
    assert.ok(logger.messages.every(message => !/QWeather|verbose|TW/.test(message)));

    // 值含等號：只在第一個 = 分鍵值，其餘保留在值裡；值不做 URL decode。
    // Values containing "=" split on the first "=" only; values are not URL-decoded.
    const withEquals = parseSettings(await substitute({ CWA_Token: "abc=def==", MOENV_Token: "a%20b" }), collectingLogger());
    assert.equal(withEquals.API.CWA.Token, "abc=def==");
    assert.equal(withEquals.API.Environment.Token, "a%20b");
});

test("settings parser ignores unknown keys, drops unknown datasets, and defaults non-string arguments", () => {
    for (const argument of [undefined, null, 42, { CWA_Token: "x" }, ""]) {
        assert.deepEqual(parseSettings(argument, collectingLogger()), defaultSettings);
    }
    const logger = collectingLogger();
    const settings = parseSettings("Storage=PersistentStore&Weather.Provider=WeatherKit&novalue&DataSets=news|currentWeather||weatherAlerts", logger);
    assert.deepEqual(settings, { ...defaultSettings, DataSets: ["currentWeather", "weatherAlerts"] });
    assert.equal(logger.messages.length, 1);
    assert.ok(logger.messages[0].includes("DataSets"));
    // 未代入的佔位符一律當成空字串。 / Unsubstituted placeholders are treated as empty.
    assert.equal(parseSettings("CWA_Token={{{CWA_Token}}}", collectingLogger()).API.CWA.Token, "");
    // 每次回傳獨立的物件，不共用預設值陣列。 / Each call returns fresh objects, never the shared default array.
    parseSettings(undefined).DataSets.push("mutated");
    assert.deepEqual(parseSettings(undefined).DataSets, defaultSettings.DataSets);
});

test("buildModule keeps Surge placeholders, uses SOURCE_DATE_EPOCH, and matches the generated module", async () => {
    const [template, pkg, module] = await Promise.all([readTemplate(), packageJson(), readModule()]);
    const output = buildModule({ params, template, pkg, env: { SOURCE_DATE_EPOCH: "1767225600" } });
    assert.ok(output.includes("#!date=2026-01-01 08:00:00\n"), "SOURCE_DATE_EPOCH 以臺灣時間輸出");
    assert.equal(output.split("\n").filter(line => line.includes(`argument="${expectedScriptArgument}"`)).length, 6);
    const withoutDate = text => text.replace(/^#!date=.*$/m, "");
    assert.equal(withoutDate(output), withoutDate(module), "dist 模組與 buildModule 的輸出一致");
    const fixed = buildModule({ params, template, pkg, env: {}, now: () => new Date(Date.UTC(2026, 11, 24, 16, 30, 5)) });
    assert.ok(fixed.includes("#!date=2026-12-25 00:30:05\n"));
});

test("buildModule rejects invalid parameters, templates, and package metadata", async () => {
    const [template, pkg] = await Promise.all([readTemplate(), packageJson()]);
    const withParam = (index, patch) => params.map((param, i) => (i === index ? { ...param, ...patch } : param));
    const weather = params.findIndex(param => param.name === "Weather_Provider");
    const dataSets = params.findIndex(param => param.name === "DataSets");
    const cases = [
        ["點號名稱", { params: withParam(weather, { name: "Weather.Provider" }) }, /只能用英數字與底線/],
        ["重複名稱", { params: [...params, params[weather]] }, /重複/],
        ["預設值含逗號", { params: withParam(dataSets, { default: ["airQuality,currentWeather"] }) }, /不可含/],
        ...[":", "=", "&", '"'].map(char => [
            `選項含 ${char}`,
            { params: withParam(weather, { options: [...params[weather].options, { value: `C${char}WA`, label: "x" }] }) },
            /不可含/,
        ]),
        ["預設值不在選項內", { params: withParam(weather, { default: "QWeather" }) }, /不在 options 內/],
        ["清單項目含 |", { params: withParam(dataSets, { options: [...params[dataSets].options, { value: "a|b", label: "x" }] }) }, /不可為空或含 \|/],
        ["不支援的類型", { params: withParam(weather, { type: "boolean" }) }, /不受支援/],
        ["空參數清單", { params: [] }, /參數清單/],
        ["模板用到未宣告的參數", { template: `${template}\n# {{{Unknown}}}\n` }, /未宣告的參數/],
        ["參數沒被用到", { template: template.replaceAll("@@SCRIPT_ARGUMENT@@", "") }, /沒有被模板用到/],
        ["不認得的記號", { template: `${template}@@NOPE@@\n` }, /不認得的記號/],
        ["空模板", { template: "" }, /模板/],
        ["缺少版本", { pkg: { ...pkg, version: undefined } }, /缺少欄位 version/],
        ["缺少貢獻者", { pkg: { ...pkg, contributors: [] } }, /缺少欄位 contributors/],
        ["SOURCE_DATE_EPOCH 不是整數", { env: { SOURCE_DATE_EPOCH: "yesterday" } }, /SOURCE_DATE_EPOCH/],
    ];
    for (const [label, patch, message] of cases) {
        assert.throws(() => buildModule({ params, template, pkg, env: {}, ...patch }), message, label);
    }
});

test("build-module CLI exits non-zero on bad input and writes the module on success", async () => {
    const run = (...args) => spawnSync(process.execPath, [BUILD_SCRIPT, ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, SOURCE_DATE_EPOCH: "1767225600" } });
    const dir = await mkdtemp(path.join(tmpdir(), "weatherkit-cwa-module-"));
    try {
        const badParams = path.join(dir, "params.mjs");
        await writeFile(badParams, `export const params = [{ name: "Weather.Provider", path: ["Weather", "Provider"], type: "enum", default: "CWA", options: [{ value: "CWA", label: "x" }], title: "t", description: "d" }];\n`);
        const badOut = path.join(dir, "bad.sgmodule");
        for (const [label, args] of [
            ["壞參數", ["--params", badParams, "--out", badOut]],
            ["模板不存在", ["--template", path.join(dir, "missing.template"), "--out", badOut]],
            ["參數檔不存在", ["--params", path.join(dir, "missing.mjs"), "--out", badOut]],
            ["寫檔失敗", ["--out", path.join(ROOT, "package.json", "module.sgmodule")]],
            ["不認得的旗標", ["--nope", "x"]],
        ]) {
            const result = run(...args);
            assert.equal(result.status, 1, `${label}：${result.stderr}`);
            assert.match(result.stderr, /產生模組失敗/, label);
        }
        await assert.rejects(readFile(badOut), { code: "ENOENT" }, "失敗時不寫出模組");

        const out = path.join(dir, "WeatherKit-CWA.sgmodule");
        const result = run("--out", out);
        assert.equal(result.status, 0, result.stderr);
        const [template, pkg] = await Promise.all([readTemplate(), packageJson()]);
        assert.equal(await readFile(out, "utf8"), buildModule({ params, template, pkg, env: { SOURCE_DATE_EPOCH: "1767225600" } }));
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
