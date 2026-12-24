import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LOON_EMPTY_OPTION, loonArguments, loonOptionValue } from "../config/loon.mjs";
import { params } from "../config/params.mjs";
import { buildPlugin, loonText } from "../scripts/build-plugin.mjs";
import { SLOT_DEADLINE_SECONDS } from "../src/lib/slot.mjs";
import { UPSTREAM_TIMEOUT_SECONDS } from "../src/lib/surge.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const template = await readFile(new URL("../scripts/plugin.template", import.meta.url), "utf8");
const plugin = await readFile(new URL("../dist/WeatherKit-CWA.plugin", import.meta.url), "utf8");
const sgmodule = await readFile(new URL("../dist/WeatherKit-CWA.sgmodule", import.meta.url), "utf8");
const releaseBase = "https://github.com/zoeee1125/WeatherKit-CWA/releases/latest/download";

/** 依 `[區段]` 切開；回傳該區段的非空行。 */
function sections(text) {
    const result = { "": [] };
    let current = "";
    for (const line of text.split("\n")) {
        const header = /^\[([A-Za-z ]+)\]$/.exec(line);
        if (header) {
            current = header[1];
            result[current] = [];
        } else if (line.trim() !== "") {
            result[current].push(line);
        }
    }
    return result;
}

const loon = sections(plugin);
const surge = sections(sgmodule);

/** 依逗號切開，但雙引號內的逗號不算。 */
function splitTop(text) {
    const parts = [];
    let depth = false;
    let current = "";
    for (const char of text) {
        if (char === '"') depth = !depth;
        if (char === "," && !depth) {
            parts.push(current);
            current = "";
        } else {
            current += char;
        }
    }
    parts.push(current);
    return parts;
}

function parseArgument(line) {
    const match = /^([A-Za-z0-9_]+) = (input|select|switch),(.*)$/.exec(line);
    assert.ok(match, line);
    const positional = [];
    const keyed = {};
    for (const part of splitTop(match[3])) {
        const keyValue = /^(tag|desc|type)=(.*)$/.exec(part);
        if (keyValue) keyed[keyValue[1]] = keyValue[2];
        else positional.push(part);
    }
    return { name: match[1], control: match[2], positional, keyed };
}

function parseWith(text) {
    const fields = {};
    for (const match of text.matchAll(/(\w+)=("[^"]*"|[^,\s]+)/g)) fields[match[1]] = match[2].startsWith('"') ? match[2].slice(1, -1) : match[2];
    return fields;
}

function parseScripts(lines) {
    return lines.map(line => {
        const object = String.raw`(\{(?:\$\{[A-Za-z0-9_]+\}(?:, )?)+\})`;
        const http = new RegExp(String.raw`^(request|response) if (.+) then script\("([^"]+)", ${object}\) with (.+)$`).exec(line);
        const cron = new RegExp(String.raw`^cron "([^"]+)" then script\("([^"]+)", ${object}\) with (.+)$`).exec(line);
        assert.ok(http || cron, `不符合新版 Script 語法：${line}`);
        if (http) return { type: http[1], condition: http[2], path: http[3], object: http[4], options: parseWith(http[5]), line };
        return { type: "cron", cron: cron[1], path: cron[2], object: cron[3], options: parseWith(cron[4]), line };
    });
}

const scripts = parseScripts(loon.Script);
const surgeScripts = surge.Script.map(line => ({
    name: line.split(" = ")[0].replace("🌤 ", ""),
    pattern: /pattern=("([^"]*)"|[^,\s]+)/.exec(line)?.[2] ?? /pattern=([^,\s]+)/.exec(line)?.[1],
    timeout: Number(/timeout=(\d+)/.exec(line)[1]),
    type: /type=(\S+?),/.exec(line)[1],
}));

test("檔頭使用新版 Script 所需的 Loon 版本，並有完整的插件資訊", () => {
    const header = Object.fromEntries(loon[""].map(line => /^#!(\w+) = (.*)$/.exec(line)).filter(Boolean).map(match => [match[1], match[2]]));
    assert.equal(header.loon_version, "3.5.1(983)");
    assert.equal(header.name, pkg.displayName);
    assert.equal(header.homepage, pkg.homepage);
    assert.equal(header.icon, pkg.icon);
    assert.match(header.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(header.system, "iOS,iPadOS,macOS");
    assert.equal(header.system_version, undefined, "文件沒寫 system_version 是否分系統；不設，避免擋掉 macOS");
    for (const contributor of pkg.contributors) assert.ok(header.author.includes(contributor), contributor);
    assert.ok(!plugin.includes("\r"));
});

test("只用 [Argument]、[Rule]、[Script]、[Mitm] 四個區段，且沒有舊版 Script 語法", () => {
    assert.deepEqual(Object.keys(loon).filter(Boolean), ["Argument", "Rule", "Script", "Mitm"]);
    assert.doesNotMatch(plugin, /^(http-request|http-response|network-changed|generic) /m);
    assert.doesNotMatch(plugin, /script-path=|requires-body=|binary-body-mode=|argument="|engine=|script-update-interval|wake-system/);
});

test("[Argument]：每個項目都符合 Plugin.md 的格式，名稱與型別對應 config/params.mjs", () => {
    const parsed = loon.Argument.map(parseArgument);
    assert.deepEqual(
        parsed.map(item => item.name),
        loonArguments(params).map(item => item.name),
    );
    assert.deepEqual(
        parsed.map(item => item.name),
        ["CWA_Token", "MOENV_Token", "RainAlert_Mode", "AirQuality_Provider", "AirQuality_CountryOverride", "DataSets_airQuality", "DataSets_currentWeather", "DataSets_forecastDaily", "DataSets_forecastHourly", "DataSets_forecastNextHour", "DataSets_weatherAlerts", "LogLevel"],
    );
    for (const item of parsed) {
        assert.ok(item.keyed.tag?.length > 0 && item.keyed.desc?.length > 0, `${item.name} 要有 tag 與 desc`);
        assert.doesNotMatch(item.keyed.tag + item.keyed.desc, /["=]/, `${item.name} 的 tag/desc 不可含 " 或 =`);
        assert.equal(item.keyed.type, undefined, "預設型別與控制項相同時省略 type=");
        assert.doesNotMatch(item.keyed.tag + item.keyed.desc, /,/, `${item.name} 的 tag/desc 不可含半形逗號`);
    }
    for (const item of parsed.filter(argument => argument.control === "input")) assert.deepEqual(item.positional, [], `${item.name}：input 沒有預設值`);
    for (const item of parsed.filter(argument => argument.control === "switch")) assert.deepEqual(item.positional, ["true"], `${item.name}：資料集預設全開`);
});

test("[Argument]：select 的第一個候選值是預設值，且候選值與 params.mjs 一一對應", () => {
    const parsed = Object.fromEntries(loon.Argument.map(parseArgument).map(item => [item.name, item]));
    const candidates = name => parsed[name].positional.map(value => value.replace(/^"|"$/g, ""));
    for (const param of params.filter(item => item.type === "enum")) {
        const values = candidates(param.name);
        const expectedDefault = param.options.find(option => option.value === param.default);
        assert.equal(values[0], loonOptionValue(expectedDefault), `${param.name} 預設值排第一`);
        assert.deepEqual([...values].sort(), param.options.map(loonOptionValue).sort(), param.name);
        assert.ok(parsed[param.name].positional.every(value => /^"[^",:=]+"$/.test(value)), "候選值都加雙引號且非空");
        for (const value of values) assert.ok(parsed[param.name].keyed.desc.includes(value), `${param.name} 的 desc 說明 ${value}`);
    }
    assert.deepEqual(candidates("AirQuality_CountryOverride"), ["TW", "None", "CN", "JP", "US", "HK"]);
});

test("不新增天氣、警特報、未來一小時的資料源選擇器；DataSets 展開成每個資料集一個 switch", () => {
    for (const name of ["Weather_Provider", "WeatherAlerts_Provider", "NextHour_Provider"]) assert.ok(!plugin.includes(name), name);
    const switches = loon.Argument.map(parseArgument).filter(item => item.control === "switch");
    const dataSets = params.find(param => param.name === "DataSets");
    assert.deepEqual(
        switches.map(item => item.name),
        dataSets.options.map(option => `DataSets_${option.value}`),
    );
    assert.equal(switches.length, 6);
    assert.ok(!loon.Argument.some(line => /^DataSets = /.test(line)), "Loon 沒有多選控制項，不出現單一的 DataSets");
});

test("[Argument]：與 Surge 模組參數一一對應（名稱不變，只有 DataSets 展開）", () => {
    const surgeNames = /^#!arguments=(.*)$/m
        .exec(sgmodule)[1]
        .split(",")
        .map(item => item.split(":")[0]);
    const loonNames = loon.Argument.map(parseArgument).map(item => item.name);
    for (const name of surgeNames.filter(item => item !== "DataSets")) assert.ok(loonNames.includes(name), name);
    assert.equal(loonNames.length, surgeNames.length - 1 + 6);
});

const quicRules = ["AND,((PROTOCOL,QUIC),(DOMAIN,weatherkit.apple.com)),REJECT-NO-DROP", "AND,((PROTOCOL,QUIC),(OR,((IP-ASN,714,no-resolve),(IP-ASN,6185,no-resolve)))),REJECT-NO-DROP"];

test("[Rule]：沿用 Surge 的三條遙測封鎖規則，另加兩條 QUIC 拒絕（天氣網域、Apple 的 ASN）", () => {
    const surgeRules = surge.Rule.map(line => line.replace(/,extended-matching$/, ""));
    assert.equal(surgeRules.length, 3);
    assert.deepEqual(loon.Rule.slice(0, 3), surgeRules);
    // QUIC 用 REJECT-NO-DROP：Policy.md 寫普通的 REJECT 反覆命中時 Loon 可能自動改成 REJECT-DROP（靜默丟棄），
    // 那樣 App 就得等 QUIC 逾時才會改走 TCP；-NO-DROP 版本保留原本的拒絕行為（對可回包的 IPv4 首包回 ICMP 連接埠不可達）。
    // 第二條以 ASN 比對：Loon 有時讀不到 QUIC 的 SNI，連線只有 IP 沒有網域，網域規則不會命中（v4.1.1）。
    assert.deepEqual(loon.Rule.slice(3), quicRules);
    // 插件規則只能用 DIRECT、REJECT 系列與 PROXY（Plugin.md「插件規則可用策略」）。
    for (const rule of loon.Rule) assert.match(rule, /,(REJECT-NO-DROP|REJECT-DROP)\)?$/, rule);
    // 除了 Apple 的兩個 ASN，沒有更寬泛的 QUIC 或 UDP 封鎖；Surge 模組不含這些規則。
    assert.doesNotMatch(surge.Rule.join("\n"), /QUIC|IP-ASN/);
    assert.doesNotMatch(plugin, /^PROTOCOL,/m);
    assert.doesNotMatch(plugin, /DEST-PORT|GEOIP|IP-CIDR/);
});

test("[Script]：六條規則，網址比對與 Surge 模組逐條一致，逾時（秒）相同", () => {
    assert.equal(scripts.length, surgeScripts.length);
    assert.equal(scripts.length, 6);
    for (const [index, script] of scripts.entries()) {
        const counterpart = surgeScripts[index];
        assert.equal(script.options.tag, `🌤 ${counterpart.name.replace(/ = .*/, "")}`);
        assert.equal(Number(script.options.timeout), counterpart.timeout, script.options.tag);
        if (script.type === "cron") {
            assert.equal(counterpart.type, "cron");
            assert.equal(script.cron, "*/30 * * * *");
            continue;
        }
        assert.equal(counterpart.type, `http-${script.type}`);
        const regex = /^\$\{url\} ~= \/(.+)\/$/.exec(script.condition);
        assert.ok(regex, `條件只有 URL 比對：${script.condition}`);
        assert.equal(regex[1], counterpart.pattern, script.options.tag);
    }
});

test("[Script]：每一條都傳入全部參數（物件形式），且只引用已宣告的名稱", () => {
    const declared = loonArguments(params).map(item => item.name);
    for (const script of scripts) {
        const names = [...script.object.matchAll(/\$\{([A-Za-z0-9_]+)\}/g)].map(match => match[1]);
        assert.deepEqual(names, declared, script.options.tag);
        assert.equal(script.object.replace(/\$\{[A-Za-z0-9_]+\}/g, "").replace(/[{}, ]/g, ""), "", "物件裡只有 ${名稱}");
    }
});

test("[Script]：只用文件列出的 with 欄位；Response 有 URL Guard；Body 設定符合各腳本的需求", () => {
    const allowed = new Set(["enable", "tag", "img_url", "timeout", "debug", "requires_body", "binary_body_mode"]);
    const tags = new Set();
    for (const script of scripts) {
        for (const key of Object.keys(script.options)) assert.ok(allowed.has(key), `${script.options.tag}：未知欄位 ${key}`);
        assert.ok(!tags.has(script.options.tag), "tag 不重複");
        tags.add(script.options.tag);
        assert.ok(Number(script.options.timeout) > 0 && Number.isFinite(Number(script.options.timeout)));
        if (script.type === "response") assert.match(script.condition, /^\$\{url\} ~= \//, "URL Guard 是整個條件");
        if (script.type === "cron") {
            assert.equal(script.options.requires_body, undefined, "Cron 不能設 requires_body");
            assert.equal(script.options.binary_body_mode, undefined);
        }
    }
    const byTag = tag => scripts.find(script => script.options.tag.endsWith(tag));
    // request 腳本不讀 body（Request.mjs 只用網址與標頭），所以不要求 body。
    for (const script of scripts.filter(item => item.type === "request")) assert.equal(script.options.requires_body, undefined, script.options.tag);
    assert.equal(byTag("availability.response").options.requires_body, "true");
    assert.equal(byTag("availability.response").options.binary_body_mode, undefined, "availability 是 JSON 字串");
    assert.equal(byTag("v2.weather.response").options.requires_body, "true");
    assert.equal(byTag("v2.weather.response").options.binary_body_mode, "true", "FlatBuffer 要 Uint8Array");
});

test("[Script]：腳本逾時（秒）高於資料槽截止時間與單次上游請求逾時", () => {
    // 只有兩條路徑會用資料槽截止時間：weatherAlerts 的 request 腳本與 v2 weather 的 response 腳本。
    const guarded = scripts.filter(script => /weatherAlerts\.api\.request|v2\.weather\.response/.test(script.options.tag));
    assert.equal(guarded.length, 2);
    for (const script of guarded) {
        assert.ok(SLOT_DEADLINE_SECONDS < Number(script.options.timeout), `${script.options.tag}：截止時間 ${SLOT_DEADLINE_SECONDS} 秒必須小於腳本逾時 ${script.options.timeout} 秒`);
        // 截止時間之後還要留時間給編碼與回應。
        assert.ok(Number(script.options.timeout) - SLOT_DEADLINE_SECONDS >= 5, script.options.tag);
    }
    // 一次上游請求（6 秒）要在資料槽截止時間（10 秒）內放得下，截止時間才有意義。
    assert.ok(UPSTREAM_TIMEOUT_SECONDS < SLOT_DEADLINE_SECONDS);
    // 其餘腳本不會等上游：逾時只要是正數即可，已在上一個測試檢查。
});

test("[Script]：腳本網址指向最新發行版的 Loon bundle，且建置確實產生這些檔案", async () => {
    const paths = new Set(scripts.map(script => script.path));
    assert.deepEqual([...paths].sort(), ["loon.notify", "loon.request", "loon.response"].map(name => `${releaseBase}/${name}.bundle.js`).sort());
    for (const name of ["loon.request", "loon.response", "loon.notify"]) await access(new URL(`../dist/${name}.bundle.js`, import.meta.url));
    for (const script of scripts) {
        const expected = script.type === "cron" ? "loon.notify" : `loon.${script.type}`;
        assert.ok(script.path.endsWith(`/${expected}.bundle.js`), script.options.tag);
    }
});

test("[Script]：網址比對對 Apple 的實際路徑命中，對其他路徑不命中", () => {
    const match = (tag, url) => new RegExp(/^\$\{url\} ~= \/(.+)\/$/.exec(scripts.find(script => script.options.tag.endsWith(tag)).condition)[1]).test(url);
    const base = "https://weatherkit.apple.com/api";
    assert.ok(match("v2.weather.request", `${base}/v2/weather/zh-TW/25.03/121.56?dataSets=currentWeather`));
    assert.ok(match("v2.weather.response", `${base}/v2/weather/zh-TW/25.03/121.56`));
    assert.ok(!match("v2.weather.response", `${base}/v1/weather/zh-TW/25.03/121.56`));
    assert.ok(match("availability.response", `${base}/v1/availability/zh-TW/25.03/121.56`));
    assert.ok(match("airQualityScale.request", `${base}/v1/airQualityScale/zh-Hant-TW/WAQI`));
    assert.ok(match("weatherAlerts.api.request", `${base}/v1/weatherAlerts?ids=25.03,121.56&lang=zh-TW`));
    assert.ok(match("weatherAlerts.api.request", `${base}/v1/weatherAlerts?lang=zh-TW&ids=-25.03,121.56`));
    assert.ok(!match("weatherAlerts.api.request", `${base}/v1/weatherAlerts?ids=abc`), "ids 不是座標時不處理");
    assert.ok(!match("weatherAlerts.api.request", `${base}/v1/weatherAlerts?ids=1,2#x`), "片段中的 ids 不算");
    assert.ok(!match("v2.weather.request", "https://example.com/api/v2/weather/x"));
});

test("[Mitm]：只解密 weatherkit.apple.com", () => {
    assert.deepEqual(loon.Mitm, ["hostname = weatherkit.apple.com"]);
});

test("模板每個 @@記號@@ 都有對應的值，產生器拒絕不一致的輸入", () => {
    assert.doesNotMatch(plugin, /@@/);
    const build = overrides => buildPlugin({ params, template, pkg, env: { SOURCE_DATE_EPOCH: "1800000000" }, ...overrides });
    assert.equal(build({}), build({}), "同樣輸入、同樣輸出");
    assert.match(build({}), /#!date = 2027-01-15\n/, "SOURCE_DATE_EPOCH 以臺灣時間換算");
    assert.throws(() => build({ template: `${template}\n@@UNKNOWN@@` }), /不認得的記號/);
    assert.throws(() => build({ template: template.replace("timeout=30", "timeout=${Nope}") }), /未宣告的參數 \$\{Nope\}/);
    assert.throws(() => build({ template: template.replaceAll("@@SCRIPT_ARGUMENT@@", '"mode=1"') }), /沒有被模板用到/);
    assert.throws(() => build({ pkg: { ...pkg, homepage: "" } }), /homepage/);
    // 空字串選項在 Loon 以 LOON_EMPTY_OPTION 代表；若另一個選項也叫這個名字就會混淆，必須擋下。
    const colliding = structuredClone(params);
    colliding.find(param => param.name === "AirQuality_CountryOverride").options.push({ value: LOON_EMPTY_OPTION, label: "撞名" });
    assert.throws(() => build({ params: colliding }), /重複/);
    // 候選值不可含會破壞 [Argument] 語法的字元（逗號、冒號、等號、雙引號、空白）。
    for (const bad of ["a,b", "a:b", "a=b", 'a"b', "a b", "a\nb"]) {
        const unsafe = structuredClone(params);
        unsafe.find(param => param.name === "AirQuality_CountryOverride").options.push({ value: bad, label: "壞值" });
        assert.throws(() => build({ params: unsafe }), /不可含/, JSON.stringify(bad));
    }
});

test("空字串選項在 Loon 的候選值是 LOON_EMPTY_OPTION，其餘選項原樣輸出", () => {
    assert.equal(loonOptionValue({ value: "" }), LOON_EMPTY_OPTION);
    assert.equal(loonOptionValue({ value: "TW" }), "TW");
});

test("tag 與 desc 的文字處理：半形逗號與等號換全形、換行換空白、拒絕雙引號", () => {
    assert.equal(loonText("a,b=c\nd"), "a，b＝c d");
    assert.throws(() => loonText('say "hi"'), /雙引號/);
});

test("README、docs/loon.md 與 CHANGELOG 涵蓋 Loon 的訂閱網址、每個參數、QUIC 規則與版本", async () => {
    const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
    const guide = await readFile(new URL("../docs/loon.md", import.meta.url), "utf8");
    const changelog = await readFile(new URL("../CHANGELOG.md", import.meta.url), "utf8");
    assert.ok(readme.includes(`${releaseBase}/WeatherKit-CWA.plugin`));
    for (const rule of quicRules) assert.ok(readme.includes(rule) && guide.includes(rule), rule);
    // ASN 規則會擋到天氣以外的 Apple 服務，兩份文件都要講明。
    for (const text of [readme, guide]) assert.match(text, /不只天氣/);
    assert.ok(readme.includes("docs/loon.md"));
    // 每個 Loon 參數都要以反引號包住的名稱出現在 docs/loon.md；DataSets 的開關若以「DataSets_<值>」成組描述也算。
    for (const { name, param } of loonArguments(params)) {
        assert.ok(guide.includes(`\`${name}\``) || guide.includes(`\`${param.name}_`), `docs/loon.md 沒有提到 ${name}`);
    }
    for (const file of ["loon.request.bundle.js", "loon.response.bundle.js", "loon.notify.bundle.js", "WeatherKit-CWA.plugin"]) assert.ok(readme.includes(file), file);
    assert.match(changelog, /^## v4\.1\.0$/m);
    assert.equal(/^## v(\d+\.\d+\.\d+)$/m.exec(changelog)[1], pkg.version, "CHANGELOG 最上面一筆是目前的版本");
    // 文件沒寫的事項必須明說，不能被寫成已驗證。
    assert.match(guide, /文件沒寫、需要在真機驗證/);
    assert.doesNotMatch(guide + readme, /已在 Loon 真機驗證|實機驗證通過/);
});

test("指令列：node scripts/build-plugin.mjs 產生與 buildPlugin 相同的檔案；錯誤以結束碼 1 失敗", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "loon-plugin-"));
    try {
        const out = path.join(directory, "out.plugin");
        const run = spawnSync(process.execPath, [path.join(ROOT, "scripts/build-plugin.mjs"), "--out", out], { env: { ...process.env, SOURCE_DATE_EPOCH: "1800000000" }, encoding: "utf8" });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(await readFile(out, "utf8"), buildPlugin({ params, template, pkg, env: { SOURCE_DATE_EPOCH: "1800000000" } }));
        const bad = spawnSync(process.execPath, [path.join(ROOT, "scripts/build-plugin.mjs"), "--template", path.join(directory, "missing.template")], { encoding: "utf8" });
        assert.equal(bad.status, 1);
        assert.match(bad.stderr, /產生插件失敗/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
