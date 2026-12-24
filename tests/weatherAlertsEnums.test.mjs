import assert from "node:assert/strict";
import test from "node:test";
import { Certainty, ImportanceType, ResponseType, Severity, SignificanceType, Urgency } from "weatherkit-schema";

import "./helpers/surge.mjs";

const [{ default: WeatherAlerts }, { Console }] = await Promise.all([import("../src/class/WeatherAlerts.mjs"), import("../src/lib/surge.mjs")]);
Console.logLevel = "OFF";

/**
 * 列舉名稱是否真的在 schema 裡：數字列舉會有「名稱 → 數字」的對照，沒命名的位置只有 `UNKNOWN<n>` 佔位名稱。
 * Whether a name is really in the schema: a numeric enum maps name → number, and unnamed slots only carry
 * `UNKNOWN<n>` placeholders.
 */
const inSchema = (schema, name) => typeof schema[name] === "number" && !/^UNKNOWN\d+$/.test(name);

function source(overrides = {}) {
    return {
        metadata: { attributionUrl: "https://www.cwa.gov.tw/V8/C/P/Warning.html", language: "zh-TW", providerName: "中央氣象署", sourceType: "MODELED", temporarilyUnavailable: false },
        detailsUrl: "https://weatherkit.apple.com/alertDetails/index.html",
        areaName: "臺北市",
        source: "中央氣象署",
        alerts: [
            {
                areaId: "10017",
                areaName: "臺北市",
                certainty: "likely",
                description: "強風特報",
                effectiveTime: "2026-10-22T16:00:00+08:00",
                eventOnsetTime: "2026-10-22T16:00:00+08:00",
                expireTime: "2026-10-23T04:00:00+08:00",
                guidelines: ["特別留意強陣風"],
                identifier: "W-C0033-006:臺北市:1",
                issuedTime: "2026-10-22T16:00:00+08:00",
                message: "沿海強風。",
                phenomenon: "Met",
                responses: [],
                severity: "severe",
                source: "中央氣象署",
                standard: "",
                token: "W-C0033-006",
                urgency: "immediate",
                ...overrides,
            },
        ],
    };
}

const context = {
    attributionUrl: "https://www.cwa.gov.tw/V8/C/P/Warning.html",
    countryCode: "TW",
    eventSource: "中央氣象署",
    identifier: "25.033,121.5654",
    language: "zh-TW",
    latitude: 25.033,
    longitude: 121.5654,
    providerName: "中央氣象署",
};

const flatResponses = overrides => WeatherAlerts.BuildCollection(source(overrides), context).alerts[0].responses;
const restResponses = overrides => WeatherAlerts.Build(source(overrides), context)[0].responses;

test("「特別」「個別」「分別」裡的別不是否定詞，不會被判成 AVOID", () => {
    for (const guideline of ["特別留意強陣風", "個別地區請留意", "分別於沿海地區留意", "類別不同，請持續關注", "請特別留意落石"]) {
        assert.deepEqual(flatResponses({ guidelines: [guideline] }), ["MONITOR"], guideline);
        assert.deepEqual(restResponses({ guidelines: [guideline] }), ["monitor"], guideline);
    }
});

test("真正的否定祈使句仍然判成 AVOID", () => {
    for (const guideline of ["別靠近海邊", "請別在海邊逗留", "勿靠近海岸", "請勿前往山區", "不要涉水", "切勿登山", "遠離海邊", "避免戶外活動", "民眾千萬別出門", "注意安全，別下水"]) {
        assert.deepEqual(flatResponses({ guidelines: [guideline] }), ["AVOID"], guideline);
        assert.deepEqual(restResponses({ guidelines: [guideline] }), ["avoid"], guideline);
    }
});

test("「特別」之外的動作判斷維持原本的優先序", () => {
    assert.deepEqual(flatResponses({ guidelines: ["特別留意強陣風", "請勿靠近海邊"] }), ["MONITOR", "AVOID"]);
    assert.deepEqual(flatResponses({ guidelines: ["做好防颱準備"] }), ["PREPARE"]);
    assert.deepEqual(flatResponses({ guidelines: ["立即撤離低窪地區"] }), ["EVACUATE"]);
});

test("輸出的列舉值都存在於 schema：不會出現 WATCH、EMERGENCY、ASSESS", () => {
    const collection = WeatherAlerts.BuildCollection(
        source({
            guidelines: ["評估受損情形", "檢查門窗"],
            responses: ["Assess"],
            significance: "emergency",
        }),
        context,
    );
    const [alert] = collection.alerts;
    assert.ok(inSchema(SignificanceType, alert.significance), `significance: ${alert.significance}`);
    for (const response of alert.responses) assert.ok(inSchema(ResponseType, response), `response: ${response}`);
    assert.ok(alert.responses.length > 0, "action guidance is kept as the nearest valid action instead of being dropped");
    assert.ok(inSchema(Severity, alert.severity), alert.severity);
    assert.ok(inSchema(Urgency, alert.urgency), alert.urgency);
    assert.ok(inSchema(Certainty, alert.certainty), alert.certainty);
    assert.ok(inSchema(ImportanceType, alert.importance), alert.importance);
});

test("來源給 watch 或 emergency 時，significance 改用嚴重度推導的值", () => {
    for (const significance of ["watch", "WATCH", "emergency", "EMERGENCY"]) {
        const [alert] = WeatherAlerts.BuildCollection(source({ significance, severity: "severe" }), context).alerts;
        assert.equal(alert.significance, "WARNING", significance);
    }
    // schema 有的值照常通過。
    for (const [significance, expected] of [["advisory", "ADVISORY"], ["warning", "WARNING"], ["statement", "STATEMENT"]]) {
        const [alert] = WeatherAlerts.BuildCollection(source({ significance }), context).alerts;
        assert.equal(alert.significance, expected, significance);
    }
});

test("來源指定的動作若 schema 沒有，就不輸出；有的照舊輸出", () => {
    assert.deepEqual(restResponses({ guidelines: [], responses: ["Assess"] }), []);
    assert.deepEqual(flatResponses({ guidelines: [], responses: ["Assess"] }), []);
    assert.deepEqual(flatResponses({ guidelines: [], responses: ["Shelter", "AllClear", "None"] }), ["SHELTER", "ALLCLEAR", "NONE"]);
    assert.deepEqual(restResponses({ guidelines: [], responses: ["Prepare"] }), ["Prepare"]);
});
