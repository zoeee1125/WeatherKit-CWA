import assert from "node:assert/strict";
import test from "node:test";
import { store } from "./helpers/surge.mjs";

const { default: RainAnchor } = await import("../src/function/rainAnchor.mjs");

/** 對齊到分鐘的固定起點（Unix 秒）。 / Fixed minute-aligned start in Unix seconds. */
const Start = 1_700_000_040;
const Lead = 600;
const Taipei = { latitude: 25.033, longitude: 121.5654 };
const Hsinchu = { latitude: 24.793, longitude: 120.926 };

/**
 * 清空紀錄並回傳目前時間（毫秒）。
 * Clear the records and return a base timestamp in milliseconds.
 * @returns {number}
 */
function reset() {
    store.data.clear();
    store.calls.length = 0;
    return Start * 1000 + 30_000;
}

/**
 * 以指定時間詢問起雨時間。
 * Resolve the onset at a given moment.
 * @param {number} now 毫秒 / Milliseconds.
 * @param {object} [options] 覆寫選項 / Overrides.
 * @returns {number | undefined}
 */
function onsetAt(now, options = {}) {
    const timestamp = Math.trunc(now / 1000);
    return RainAnchor.Onset({
        ...Taipei,
        forecastStart: timestamp - (timestamp % 60),
        lead: Lead,
        rain: true,
        ongoing: false,
        now,
        ...options,
    });
}

test("第一次偵測到雨時建立起雨時間", () => {
    const now = reset();
    const timestamp = Math.trunc(now / 1000);
    const forecastStart = timestamp - (timestamp % 60);

    assert.equal(onsetAt(now), forecastStart + Lead);
});

test("同一場雨每次刷新都沿用同一個起雨時間", () => {
    const now = reset();
    const first = onsetAt(now);

    // 五分鐘後再問一次，預報起點已經往後移，但起雨時間不該跟著滑。
    // Five minutes later the forecast start has moved on, but the onset must not.
    const later = onsetAt(now + 5 * 60 * 1000);
    const laterAgain = onsetAt(now + 9 * 60 * 1000);

    assert.equal(later, first);
    assert.equal(laterAgain, first);
});

test("不同地點各自記錄起雨時間", () => {
    const now = reset();
    const taipei = onsetAt(now);
    const hsinchu = onsetAt(now + 5 * 60 * 1000, Hsinchu);

    assert.notEqual(hsinchu, taipei);
    // 兩個地點都不該被對方的請求覆蓋。
    // Neither location may be overwritten by the other's request.
    assert.equal(onsetAt(now + 6 * 60 * 1000), taipei);
    assert.equal(onsetAt(now + 6 * 60 * 1000, Hsinchu), hsinchu);
});

test("雨停不久後又下雨時仍沿用原本的起雨時間", () => {
    const now = reset();
    const first = onsetAt(now);

    // 10 分鐘時 QPESUMS 回了一個低於門檻的值：緩衝期內不該重置。
    // A below-threshold reading ten minutes later must not reset the onset inside the grace period.
    assert.equal(onsetAt(now + 10 * 60 * 1000, { rain: false }), undefined);
    assert.equal(onsetAt(now + 15 * 60 * 1000), first);
});

test("雨停超過緩衝期後重新計算起雨時間", () => {
    const now = reset();
    const first = onsetAt(now);

    // 25 分鐘都沒有雨的訊號（超過 20 分鐘緩衝），這場雨視為結束。
    // Twenty-five minutes without a rain signal ends the event.
    assert.equal(onsetAt(now + 25 * 60 * 1000, { rain: false }), undefined);

    const next = onsetAt(now + 26 * 60 * 1000);
    assert.notEqual(next, first);
    assert.equal(next, Math.trunc((now + 26 * 60 * 1000) / 1000) - (Math.trunc((now + 26 * 60 * 1000) / 1000) % 60) + Lead);
});

test("正在下雨時時間軸從預報起點就開始下雨", () => {
    const now = reset();
    const timestamp = Math.trunc(now / 1000);
    const forecastStart = timestamp - (timestamp % 60);

    assert.equal(onsetAt(now, { ongoing: true }), forecastStart);
    // 已經在下雨不會建立「起雨」紀錄，下一場雨才會重新計算。
    // An ongoing event creates no onset record, so the next rain starts fresh.
    assert.equal(store.data.has(RainAnchor.Key(Taipei.latitude, Taipei.longitude)), false);
});

test("沿用時間超過保留期限後重新計算", () => {
    const now = reset();
    const first = onsetAt(now);
    const later = onsetAt(now + (RainAnchor.Retention + 60) * 1000);

    assert.notEqual(later, first);
});

test("每個地點各用自己的儲存鍵，鍵名格式固定", () => {
    const now = reset();
    onsetAt(now);
    onsetAt(now, Hsinchu);

    assert.deepEqual([...store.data.keys()].sort(), ["WeatherKitCWA.RainOnset.24.79_120.93", "WeatherKitCWA.RainOnset.25.03_121.57"]);
    for (const key of store.data.keys()) assert.match(key, /^[A-Za-z0-9._-]+$/);
});

test("每次讀寫都帶明確鍵名，只動自己的那一筆", () => {
    const now = reset();
    onsetAt(now);
    onsetAt(now, Hsinchu);
    store.calls.length = 0;

    // 台北沿用紀錄且已過更新間隔時只會改寫台北自己的鍵；新竹的值原封不動。
    // Refreshing Taipei rewrites only Taipei's key; Hsinchu's value stays byte-for-byte.
    const hsinchuKey = RainAnchor.Key(Hsinchu.latitude, Hsinchu.longitude);
    const before = store.data.get(hsinchuKey);
    onsetAt(now + 5 * 60 * 1000);

    assert.ok(store.calls.length > 0);
    for (const call of store.calls) {
        assert.equal(typeof call.key, "string");
        assert.match(call.key, /^WeatherKitCWA\.RainOnset\.25\.03_121\.57$/);
    }
    assert.equal(store.data.get(hsinchuKey), before);
});

test("記錄被刪除或內容壞掉時當成沒有紀錄", () => {
    const now = reset();
    onsetAt(now);
    const key = RainAnchor.Key(Taipei.latitude, Taipei.longitude);

    store.data.set(key, "not json");
    const timestamp = Math.trunc((now + 60_000) / 1000);
    assert.equal(onsetAt(now + 60_000), timestamp - (timestamp % 60) + Lead);

    store.data.set(key, JSON.stringify({ onset: "x" }));
    assert.equal(onsetAt(now + 120_000), Math.trunc((now + 120_000) / 1000) - (Math.trunc((now + 120_000) / 1000) % 60) + Lead);
});
