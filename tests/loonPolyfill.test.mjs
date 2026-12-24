import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { installPolyfills, TextDecoderPolyfill, TextEncoderPolyfill, URLPolyfill, URLSearchParamsPolyfill } from "../src/lib/polyfill.loon.mjs";

/**
 * Loon 的 polyfill 以 Node 的原生實作做差異比對：同樣的輸入，結果必須完全相同。
 * Node 只是參照；Loon 本身是否有這些全域，文件沒有承諾，所以 bundle 自帶（見 src/lib/polyfill.loon.mjs）。
 */

const strings = ["", "abc", "天氣", "臺北市中正區", "a b", "☔🌧", "é", "\u{1F600}", "a\u0000b", "x\u007fy", "\ud800", "a\udc00b", "😀\ud83d", "%41", "100%", "~!*'()", "a+b", "a=b&c", "中文 空白+加號"];

test("TextEncoder：與原生一致，孤立代理字元換成 U+FFFD", () => {
    const native = new TextEncoder();
    const polyfill = new TextEncoderPolyfill();
    assert.equal(polyfill.encoding, "utf-8");
    for (const text of strings) assert.deepEqual([...polyfill.encode(text)], [...native.encode(text)], JSON.stringify(text));
    assert.deepEqual([...polyfill.encode()], []);
    assert.ok(polyfill.encode("x") instanceof Uint8Array);
});

test("TextDecoder：合法資料與原生一致，含中文與 4 位元組字元", () => {
    const native = new TextDecoder();
    const polyfill = new TextDecoderPolyfill();
    for (const text of strings) {
        const bytes = new TextEncoder().encode(text);
        assert.equal(polyfill.decode(bytes), native.decode(bytes), JSON.stringify(text));
    }
    const chinese = new TextEncoder().encode("臺北市中正區：晴時多雲 ☀️");
    assert.equal(polyfill.decode(chinese), "臺北市中正區：晴時多雲 ☀️");
    assert.equal(polyfill.decode(chinese.buffer), "臺北市中正區：晴時多雲 ☀️");
    assert.equal(polyfill.decode(new DataView(chinese.buffer)), "臺北市中正區：晴時多雲 ☀️");
    assert.equal(polyfill.decode(), "");
});

test("TextDecoder：不合法與被截斷的序列與原生一致（每個最大不合法前綴一個 U+FFFD）", () => {
    const native = new TextDecoder();
    const polyfill = new TextDecoderPolyfill();
    const cases = [
        [0x80],
        [0xc0, 0x80],
        [0xc1, 0xbf],
        [0xe5, 0xa4],
        [0xe5],
        [0xe5, 0xa4, 0xa9, 0xe6],
        [0xe0, 0x80, 0x80],
        [0xed, 0xa0, 0x80],
        [0xf0, 0x80, 0x80, 0x80],
        [0xf4, 0x90, 0x80, 0x80],
        [0xf5, 0x80, 0x80, 0x80],
        [0xff, 0xfe, 0x41],
        [0x41, 0xe5, 0xa4, 0x42],
        [0xf0, 0x9f, 0x98],
        [0xe5, 0xa4, 0xa9, 0xe5, 0xa4],
    ];
    for (const bytes of cases) assert.equal(polyfill.decode(Uint8Array.from(bytes)), native.decode(Uint8Array.from(bytes)), bytes.map(byte => byte.toString(16)).join(" "));
    // 大量資料不會因為 String.fromCharCode.apply 的引數上限而失敗。
    const large = new TextEncoder().encode("天氣".repeat(60000));
    assert.equal(polyfill.decode(large), "天氣".repeat(60000));
});

test("TextDecoder：BOM、fatal 與標籤", () => {
    const withBom = Uint8Array.from([0xef, 0xbb, 0xbf, 0x41]);
    assert.equal(new TextDecoderPolyfill().decode(withBom), new TextDecoder().decode(withBom));
    assert.equal(new TextDecoderPolyfill("utf-8", { ignoreBOM: true }).decode(withBom), new TextDecoder("utf-8", { ignoreBOM: true }).decode(withBom));
    assert.throws(() => new TextDecoderPolyfill("utf-8", { fatal: true }).decode(Uint8Array.from([0xff])), TypeError);
    assert.equal(new TextDecoderPolyfill("UTF8").encoding, "utf-8");
    assert.throws(() => new TextDecoderPolyfill("gbk"), RangeError);
    assert.throws(() => new TextDecoderPolyfill().decode("not bytes"), TypeError);
});

const searchCases = ["", "?", "a=1", "?a=1&b=2", "a=1&a=2&b", "a=%E5%A4%A9&b=%zz&c=%4", "q=a+b%20c", "dataSets=currentWeather%2CforecastDaily&country=TW", "=x&=&&y=", "a=b=c", "中文=值"];

test("URLSearchParams：解析、查詢與序列化與原生一致", () => {
    for (const input of searchCases) {
        const native = new URLSearchParams(input);
        const polyfill = new URLSearchParamsPolyfill(input);
        assert.deepEqual([...polyfill], [...native], input);
        assert.equal(polyfill.toString(), native.toString(), input);
        assert.equal(polyfill.size, native.size, input);
        for (const name of ["a", "b", "q", "country", "中文", "missing"]) {
            assert.equal(polyfill.get(name), native.get(name), `${input} get ${name}`);
            assert.deepEqual(polyfill.getAll(name), native.getAll(name), `${input} getAll ${name}`);
            assert.equal(polyfill.has(name), native.has(name), `${input} has ${name}`);
        }
    }
});

test("URLSearchParams：set / append / delete / sort 與原生一致，值逐位元組編碼", () => {
    const operations = [
        params => params.set("a", "新值"),
        params => params.set("new", "a b+c&d=e/f?g#h~i*j'k(l)m!n"),
        params => params.append("a", "x"),
        params => params.delete("b"),
        params => params.sort(),
        params => params.set("x", "\ud800"),
    ];
    for (const input of ["a=1&b=2&a=3", "", "z=1&a=2&z=3"]) {
        for (const operation of operations) {
            const native = new URLSearchParams(input);
            const polyfill = new URLSearchParamsPolyfill(input);
            operation(native);
            operation(polyfill);
            assert.equal(polyfill.toString(), native.toString(), `${input} / ${operation}`);
        }
    }
    assert.equal(new URLSearchParamsPolyfill({ s: "秘密 token+/=" }).toString(), new URLSearchParams({ s: "秘密 token+/=" }).toString());
    assert.equal(new URLSearchParamsPolyfill([["a", "1"], ["b", "2"]]).toString(), "a=1&b=2");
});

const urls = [
    "https://weatherkit.apple.com/api/v2/weather/zh-Hant-TW/25.033/121.5654?dataSets=currentWeather,forecastDaily&country=TW&timezone=Asia/Taipei",
    "https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-Hant-TW&ids=25.033,121.5654",
    "HTTPS://WeatherKit.Apple.COM:443/api/v1/availability/en-US/25.033/121.5654",
    "http://example.com:80/a/b/../c/./d?x=1#frag",
    "https://example.com:8443/",
    "https://example.com",
    "https://example.com?x=1",
    "https://example.com/中文/路徑?q=天氣#片段",
    "https://example.com/a b?c d#e f",
    "https://example.com/path?a=%E5%A4%A9&b=1+2",
    "https://opendata.cwa.gov.tw/api/v1/rest/datastore/F-C0032-001?Authorization=CWA-ABC-123&format=JSON&locationName=臺北市",
    "https://data.moenv.gov.tw/api/v2/aqx_p_432?api_key=abc&format=json&limit=1000&sort=ImportDate%20desc",
    "https://user:pa%20ss@example.com/x",
    "https://[::1]:8080/x",
    "https://example.com/a\\b",
    "  https://example.com/trim  ",
    "https://example.com/?",
    "https://example.com/#",
    "https://example.com/a//b///c",
    "https://example.com/%7Euser/%2e%2e/x",
    "https://example.com/a?b'c\"d<e>f",
    "https://example.com/x^y|z`{w}",
    "wss://example.com:443/socket",
];

const describe = url => ({ href: url.href, origin: url.origin, protocol: url.protocol, username: url.username, password: url.password, host: url.host, hostname: url.hostname, port: url.port, pathname: url.pathname, search: url.search, hash: url.hash, json: url.toJSON(), string: url.toString() });

test("URL：解析結果與原生一致", () => {
    for (const input of urls) assert.deepEqual(describe(new URLPolyfill(input)), describe(new URL(input)), input);
});

test("URL：searchParams 的讀取、修改與重新序列化與原生一致（本專案實際用到的操作）", () => {
    for (const input of urls) {
        const native = new URL(input);
        const polyfill = new URLPolyfill(input);
        assert.deepEqual([...polyfill.searchParams], [...native.searchParams], input);
        assert.equal(polyfill.searchParams.get("ids"), native.searchParams.get("ids"), input);
        native.searchParams.set("country", "TW");
        polyfill.searchParams.set("country", "TW");
        assert.equal(polyfill.href, native.href, `set ${input}`);
        native.searchParams.set("Authorization", "秘 密+/=");
        polyfill.searchParams.set("Authorization", "秘 密+/=");
        assert.equal(polyfill.toString(), native.toString(), `set again ${input}`);
        native.searchParams.delete("country");
        polyfill.searchParams.delete("country");
        assert.equal(polyfill.search, native.search, `delete ${input}`);
    }
});

test("URL：未修改 searchParams 時保留原本的查詢字串；清空時移除問號", () => {
    const polyfill = new URLPolyfill("https://example.com/p?dataSets=a,b&x=1");
    assert.equal(polyfill.toString(), "https://example.com/p?dataSets=a,b&x=1");
    polyfill.searchParams.delete("dataSets");
    polyfill.searchParams.delete("x");
    assert.equal(polyfill.toString(), "https://example.com/p");
    assert.equal(polyfill.search, "");
});

test("URL：pathname、search、hash 的設定與原生一致", () => {
    const base = "https://weatherkit.apple.com/api/v1/airQualityScale/zh-Hant-TW/WAQI.InstantCast?x=1#top";
    for (const [property, value] of [
        ["pathname", "/api/v1/airQualityScale/zh-Hant-TW/WAQI"],
        ["pathname", "no-leading-slash/中文 路徑"],
        ["pathname", "/a/./b/../c"],
        ["search", "?a=1&b=天氣"],
        ["search", ""],
        ["search", "z=1"],
        ["hash", "section 2"],
        ["hash", ""],
    ]) {
        const native = new URL(base);
        const polyfill = new URLPolyfill(base);
        native[property] = value;
        polyfill[property] = value;
        assert.equal(polyfill.href, native.href, `${property} = ${JSON.stringify(value)}`);
        assert.deepEqual([...polyfill.searchParams], [...native.searchParams], `${property} searchParams`);
    }
    const polyfill = new URLPolyfill("https://example.com/p?a=1");
    polyfill.search = "?b=2";
    assert.equal(polyfill.searchParams.get("b"), "2");
    assert.equal(polyfill.searchParams.get("a"), null);
});

test("URL：不合法的輸入拋 TypeError（與原生同樣拒絕）", () => {
    for (const input of ["", "not a url", "/relative/path", "https://", "https://exa mple.com/", "https://example.com:99999/", "https://example.com:abc/", "https://[::1/"]) {
        assert.throws(() => new URL(input), TypeError, `native ${input}`);
        assert.throws(() => new URLPolyfill(input), TypeError, input);
    }
    assert.throws(() => new URLPolyfill("/x", "https://example.com"), TypeError, "不支援 base");
});

test("installPolyfills：只安裝缺少的全域，已有的原生實作不覆蓋", () => {
    const target = { URL: class NativeURL {} };
    const installed = installPolyfills(target);
    assert.deepEqual(installed.sort(), ["TextDecoder", "TextEncoder", "URLSearchParams"]);
    assert.equal(target.URL.name, "NativeURL");
    assert.equal(target.TextEncoder, TextEncoderPolyfill);
    assert.deepEqual(installPolyfills(target), [], "第二次不再安裝");
    // 在沒有這些全域的 vm 沙箱裡，載入模組本身就會安裝（見 loonBundles.test.mjs 的完整 bundle 測試）。
    const context = vm.createContext({});
    assert.equal(vm.runInContext("typeof URL + typeof TextDecoder", context), "undefinedundefined");
    assert.deepEqual(installPolyfills(context).sort(), ["TextDecoder", "TextEncoder", "URL", "URLSearchParams"]);
    assert.equal(vm.runInContext('new URL("https://example.com/a?b=1").searchParams.get("b")', context), "1");
});
