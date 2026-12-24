import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { argumentFor, installSurge, withArgument } from "./helpers/surge.mjs";

const [{ Request }, { Notify }, { default: ForecastNextHour }, { default: RainAnchor }, { StoreKeys }] = await Promise.all([
    import("../src/process/Request.mjs"),
    import("../src/process/Notify.mjs"),
    import("../src/class/ForecastNextHour.mjs"),
    import("../src/function/rainAnchor.mjs"),
    import("../src/lib/surge.mjs"),
]);

const keyPattern = /^[A-Za-z0-9._-]+$/;
const weatherUrl = lat => `https://weatherkit.apple.com/api/v2/weather/zh-Hant-TW/${lat}/121.5654?dataSets=currentWeather&country=TW`;

test("儲存鍵各司其職、格式符合 $persistentStore 的限制，且都有專案前綴", () => {
    assert.deepEqual(StoreKeys, {
        LastLocation: "WeatherKitCWA.LastLocation",
        RainAlertCooldown: "WeatherKitCWA.RainAlertCooldown",
        RainOnsetPrefix: "WeatherKitCWA.RainOnset.",
    });
    for (const key of [StoreKeys.LastLocation, StoreKeys.RainAlertCooldown, RainAnchor.Key(25.033, 121.5654)]) {
        assert.match(key, keyPattern);
        assert.ok(key.startsWith("WeatherKitCWA."));
    }
});

test("天氣請求只寫入 LastLocation 這個鍵，內容是位置 JSON", async () => {
    const store = installSurge();
    await Request({ method: "GET", url: weatherUrl(25.033), headers: {} });

    assert.deepEqual([...store.data.keys()], ["WeatherKitCWA.LastLocation"]);
    const saved = JSON.parse(store.data.get("WeatherKitCWA.LastLocation"));
    assert.equal(saved.latitude, 25.033);
    assert.equal(saved.longitude, 121.5654);
    assert.equal(typeof saved.updatedAt, "number");
    for (const call of store.calls) assert.equal(typeof call.key, "string");
});

test("後一次查詢只覆蓋位置，不影響其他鍵", async () => {
    const store = installSurge();
    store.data.set("WeatherKitCWA.RainAlertCooldown", "123");
    store.data.set("WeatherKitCWA.RainOnset.25.03_121.57", JSON.stringify({ onset: 1, createdAt: 1, lastSeen: 1 }));
    await Request({ method: "GET", url: weatherUrl(25.033), headers: {} });
    await Request({ method: "GET", url: weatherUrl(24.793), headers: {} });

    assert.equal(JSON.parse(store.data.get("WeatherKitCWA.LastLocation")).latitude, 24.793);
    assert.equal(store.data.get("WeatherKitCWA.RainAlertCooldown"), "123");
    assert.equal(store.data.get("WeatherKitCWA.RainOnset.25.03_121.57"), JSON.stringify({ onset: 1, createdAt: 1, lastSeen: 1 }));
    // 不會讀寫其他模組的儲存鍵。
    for (const call of store.calls) assert.ok(String(call.key).startsWith("WeatherKitCWA."), String(call.key));
});

test("排程通知：位置來自 LastLocation，通知後寫入冷卻鍵，冷卻期間不重複通知", async () => {
    const store = installSurge();
    const posted = [];
    globalThis.$notification = { post: (...args) => posted.push(args) };
    store.data.set("WeatherKitCWA.LastLocation", JSON.stringify({ latitude: 25.033, longitude: 121.5654, name: "", updatedAt: Date.now() - 3 * 60 * 60 * 1000 }));

    const originalAlert = ForecastNextHour.prototype.Alert;
    let queried;
    ForecastNextHour.prototype.Alert = async function () {
        queried = { latitude: this.latitude, longitude: this.longitude };
        return { alert: true, reason: "STARTING", future: 2.4, past: 0, time: undefined };
    };
    try {
        await withArgument(argumentFor({ RainAlert_Mode: "Cron", CWA_Token: "token" }), async () => {
            await Notify();
            assert.equal(posted.length, 1);
            assert.equal(posted[0][3].sound, true);
            assert.equal(queried?.latitude, 25.033);
            assert.equal(queried?.longitude, 121.5654);
            const cooldown = JSON.parse(store.data.get("WeatherKitCWA.RainAlertCooldown"));
            assert.equal(typeof cooldown, "number");
            assert.ok(Date.now() - cooldown < 5000);

            await Notify();
            assert.equal(posted.length, 1, "冷卻期間不該再通知");

            // 冷卻鍵過期後可再通知。
            store.data.set("WeatherKitCWA.RainAlertCooldown", JSON.stringify(Date.now() - (ForecastNextHour.AlertCooldown + 60) * 1000));
            await Notify();
            assert.equal(posted.length, 2);
        });
    } finally {
        ForecastNextHour.prototype.Alert = originalAlert;
    }
    for (const call of store.calls) assert.match(String(call.key), keyPattern);
});

test("排程通知：RainAlert_Mode=Weather 只用原生通知，不查詢也不通知", async () => {
    const store = installSurge();
    const posted = [];
    globalThis.$notification = { post: (...args) => posted.push(args) };
    store.data.set("WeatherKitCWA.LastLocation", JSON.stringify({ latitude: 25.033, longitude: 121.5654, name: "", updatedAt: Date.now() - 3 * 60 * 60 * 1000 }));
    await withArgument(argumentFor({ RainAlert_Mode: "Weather" }), () => Notify());
    assert.equal(posted.length, 0);
});

test("原始碼不再讀寫其他模組的儲存鍵，也沒有舊的整包儲存鍵", async () => {
    for (const file of ["../src/process/Request.mjs", "../src/process/Notify.mjs", "../src/function/rainAnchor.mjs", "../src/lib/surge.mjs"]) {
        const source = await readFile(new URL(file, import.meta.url), "utf8");
        assert.doesNotMatch(source, /Location\.Caches|@\w+\.WeatherKit|Storage\.(getItem|setItem)|nsnanocat/, file);
    }
});
