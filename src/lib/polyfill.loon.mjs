/**
 * Loon 專用的小型 polyfill：TextEncoder、TextDecoder、URLSearchParams、URL。只進 Loon 的 bundle。
 *
 * Loon 的 Script API 文件（Script_script_api.md「12. 公開 API 清單」）只列出 console.log、setTimeout、
 * setInterval 與 `$` 開頭的物件，沒有承諾上述四個 Web 全域。Surge 版靠 `engine=webview` 取得它們，
 * Loon 沒有這個引擎選項。這份檔案只在全域缺少時才安裝（`typeof` 判斷），已有原生實作就不動。
 *
 * 只實作 bundle 與所用函式庫會呼叫的部分：
 * - TextEncoder.encode、TextDecoder.decode：flatbuffers 的 Builder / ByteBuffer 建構時就會 new 它們
 *   （node_modules/flatbuffers/mjs/builder.js、byte-buffer.js），QPESUMS 也用 TextEncoder 換算位元組偏移。
 *   FlatBuffer 的字串（含中文）全靠這兩者轉換。
 * - URLSearchParams：get / set / append / delete / has / getAll / toString / 迭代；redact() 與各資料源組網址使用。
 * - URL：只接受絕對的 http(s) 類網址（Loon 給的 `$request.url` 與本專案自己組的網址）；不支援 base 參數、
 *   IDN（非 ASCII 主機名稱會拋 TypeError）、IPv6 縮寫正規化。hostname / port / protocol 等為唯讀。
 * 序列化規則依 WHATWG URL 規格（application/x-www-form-urlencoded、各段的 percent-encode 集合），
 * tests/loonPolyfill.test.mjs 以 Node 原生實作做差異比對。
 */

/***************** UTF-8 *****************/

const REPLACEMENT = 0xfffd;

/**
 * 字串轉 UTF-8 位元組；孤立的代理字元換成 U+FFFD（與 TextEncoder 相同）。
 * @param {string} input
 * @returns {Uint8Array}
 */
function utf8Encode(input) {
    const text = String(input);
    const bytes = [];
    for (let index = 0; index < text.length; index++) {
        let code = text.charCodeAt(index);
        if (code >= 0xd800 && code <= 0xdbff) {
            const next = index + 1 < text.length ? text.charCodeAt(index + 1) : 0;
            if (next >= 0xdc00 && next <= 0xdfff) {
                code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
                index++;
            } else {
                code = REPLACEMENT;
            }
        } else if (code >= 0xdc00 && code <= 0xdfff) {
            code = REPLACEMENT;
        }
        if (code < 0x80) {
            bytes.push(code);
        } else if (code < 0x800) {
            bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
        } else if (code < 0x10000) {
            bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        } else {
            bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        }
    }
    return Uint8Array.from(bytes);
}

/**
 * UTF-8 位元組轉字串，依 WHATWG Encoding 規格的解碼器：不合法的序列換成 U+FFFD（每個「最大不合法前綴」一個）。
 * @param {Uint8Array} bytes
 * @param {boolean} fatal 遇到不合法序列時拋 TypeError，而不是替換。
 * @returns {string}
 */
function utf8Decode(bytes, fatal) {
    const units = [];
    let output = "";
    const flush = () => {
        output += String.fromCharCode.apply(null, units);
        units.length = 0;
    };
    const fail = () => {
        if (fatal) throw new TypeError("The encoded data was not valid for encoding utf-8");
        units.push(REPLACEMENT);
    };
    const length = bytes.length;
    let index = 0;
    while (index < length) {
        const first = bytes[index++];
        if (first < 0x80) {
            units.push(first);
        } else {
            let needed = 0;
            let code = 0;
            let lower = 0x80;
            let upper = 0xbf;
            if (first >= 0xc2 && first <= 0xdf) {
                needed = 1;
                code = first & 0x1f;
            } else if (first >= 0xe0 && first <= 0xef) {
                if (first === 0xe0) lower = 0xa0;
                if (first === 0xed) upper = 0x9f;
                needed = 2;
                code = first & 0x0f;
            } else if (first >= 0xf0 && first <= 0xf4) {
                if (first === 0xf0) lower = 0x90;
                if (first === 0xf4) upper = 0x8f;
                needed = 3;
                code = first & 0x07;
            }
            if (needed === 0) {
                fail();
            } else {
                let valid = true;
                for (let seen = 0; seen < needed; seen++) {
                    const next = index < length ? bytes[index] : -1;
                    // 不合法或被截斷：只吃掉已讀的前綴，這個位元組留給下一輪重新判讀。
                    if (next < lower || next > upper) {
                        valid = false;
                        break;
                    }
                    lower = 0x80;
                    upper = 0xbf;
                    code = (code << 6) | (next & 0x3f);
                    index++;
                }
                if (!valid) {
                    fail();
                } else if (code > 0xffff) {
                    code -= 0x10000;
                    units.push(0xd800 + (code >> 10), 0xdc00 + (code & 0x3ff));
                } else {
                    units.push(code);
                }
            }
        }
        if (units.length >= 8192) flush();
    }
    flush();
    return output;
}

/** 轉成 Uint8Array 視圖（ArrayBuffer、TypedArray、DataView 皆可）。 */
function toBytes(input) {
    if (input === undefined) return new Uint8Array(0);
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    throw new TypeError("The provided value is not of type '(ArrayBuffer or ArrayBufferView)'");
}

export class TextEncoderPolyfill {
    get encoding() {
        return "utf-8";
    }

    /**
     * @param {string} [input]
     * @returns {Uint8Array}
     */
    encode(input = "") {
        return utf8Encode(input);
    }
}

export class TextDecoderPolyfill {
    #fatal;
    #ignoreBOM;

    /**
     * @param {string} [label] 只接受 UTF-8 的標籤。
     * @param {{ fatal?: boolean, ignoreBOM?: boolean }} [options]
     */
    constructor(label = "utf-8", options = {}) {
        const normalized = String(label).trim().toLowerCase();
        if (normalized !== "utf-8" && normalized !== "utf8" && normalized !== "unicode-1-1-utf-8") throw new RangeError(`The encoding label provided ('${label}') is invalid.`);
        this.#fatal = Boolean(options?.fatal);
        this.#ignoreBOM = Boolean(options?.ignoreBOM);
    }

    get encoding() {
        return "utf-8";
    }

    get fatal() {
        return this.#fatal;
    }

    get ignoreBOM() {
        return this.#ignoreBOM;
    }

    /**
     * 一次解完整段資料（不支援 `stream` 選項）。
     * @param {ArrayBuffer | ArrayBufferView} [input]
     * @returns {string}
     */
    decode(input) {
        let bytes = toBytes(input);
        if (!this.#ignoreBOM && bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3);
        return utf8Decode(bytes, this.#fatal);
    }
}

/***************** URLSearchParams *****************/

/** application/x-www-form-urlencoded 的序列化：空白變 `+`，只保留英數字與 `*-._`，其餘逐位元組 `%XX`（大寫）。 */
function formEncode(value) {
    const bytes = utf8Encode(value);
    let output = "";
    for (let index = 0; index < bytes.length; index++) {
        const byte = bytes[index];
        if (byte === 0x20) output += "+";
        else if ((byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a) || byte === 0x2a || byte === 0x2d || byte === 0x2e || byte === 0x5f) output += String.fromCharCode(byte);
        else output += `%${(byte < 16 ? "0" : "") + byte.toString(16).toUpperCase()}`;
    }
    return output;
}

const isHex = byte => (byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x46) || (byte >= 0x61 && byte <= 0x66);

/** percent-decode 後以寬鬆的 UTF-8 解碼。 */
function percentDecode(value) {
    const bytes = utf8Encode(value);
    const output = [];
    for (let index = 0; index < bytes.length; index++) {
        const byte = bytes[index];
        if (byte === 0x25 && index + 2 < bytes.length && isHex(bytes[index + 1]) && isHex(bytes[index + 2])) {
            output.push(Number.parseInt(String.fromCharCode(bytes[index + 1], bytes[index + 2]), 16));
            index += 2;
        } else {
            output.push(byte);
        }
    }
    return utf8Decode(Uint8Array.from(output), false);
}

function parseForm(input) {
    const list = [];
    for (const sequence of input.split("&")) {
        if (sequence === "") continue;
        const equals = sequence.indexOf("=");
        const name = equals < 0 ? sequence : sequence.slice(0, equals);
        const value = equals < 0 ? "" : sequence.slice(equals + 1);
        list.push([percentDecode(name.replace(/\+/g, " ")), percentDecode(value.replace(/\+/g, " "))]);
    }
    return list;
}

const toScalar = value => utf8Decode(utf8Encode(String(value)), false);

export class URLSearchParamsPolyfill {
    #list = [];
    #onChange = null;

    /**
     * @param {string | Iterable<[string, string]> | Record<string, string>} [init]
     */
    constructor(init = "") {
        if (typeof init === "string") {
            this.#list = parseForm(init.startsWith("?") ? init.slice(1) : init);
        } else if (init !== null && typeof init === "object") {
            if (typeof init[Symbol.iterator] === "function") {
                for (const pair of init) {
                    const items = [...pair];
                    if (items.length !== 2) throw new TypeError("Each query pair must be an iterable [name, value] tuple");
                    this.#list.push([toScalar(items[0]), toScalar(items[1])]);
                }
            } else {
                for (const name of Object.keys(init)) this.#list.push([toScalar(name), toScalar(init[name])]);
            }
        } else {
            this.#list = parseForm(String(init ?? ""));
        }
    }

    /** 內部使用：URL 以此連結查詢字串，並在變動時收到通知。 */
    static _attach(params, list, onChange) {
        params.#list = list;
        params.#onChange = onChange;
    }

    #changed() {
        if (this.#onChange) this.#onChange(this.toString());
    }

    /** 就地換掉清單內容：URL 與這個物件共用同一個陣列，不能換成新陣列。 */
    #replaceWith(next) {
        this.#list.splice(0, this.#list.length, ...next);
        this.#changed();
    }

    get size() {
        return this.#list.length;
    }

    append(name, value) {
        this.#list.push([toScalar(name), toScalar(value)]);
        this.#changed();
    }

    delete(name) {
        const target = toScalar(name);
        this.#replaceWith(this.#list.filter(([key]) => key !== target));
    }

    get(name) {
        const target = toScalar(name);
        const found = this.#list.find(([key]) => key === target);
        return found ? found[1] : null;
    }

    getAll(name) {
        const target = toScalar(name);
        return this.#list.filter(([key]) => key === target).map(([, value]) => value);
    }

    has(name) {
        const target = toScalar(name);
        return this.#list.some(([key]) => key === target);
    }

    set(name, value) {
        const key = toScalar(name);
        const text = toScalar(value);
        const index = this.#list.findIndex(([item]) => item === key);
        if (index < 0) {
            this.#list.push([key, text]);
            this.#changed();
        } else {
            this.#list[index][1] = text;
            this.#replaceWith(this.#list.filter(([item], position) => item !== key || position === index));
        }
    }

    sort() {
        const sorted = this.#list.map((pair, position) => ({ pair, position }));
        // 依名稱的 UTF-16 碼元排序，同名維持原順序（穩定排序）。
        sorted.sort((a, b) => (a.pair[0] < b.pair[0] ? -1 : a.pair[0] > b.pair[0] ? 1 : a.position - b.position));
        this.#replaceWith(sorted.map(({ pair }) => pair));
    }

    forEach(callback, thisArg) {
        for (const [name, value] of this.#list) callback.call(thisArg, value, name, this);
    }

    *keys() {
        for (const [name] of this.#list) yield name;
    }

    *values() {
        for (const [, value] of this.#list) yield value;
    }

    *entries() {
        for (const [name, value] of this.#list) yield [name, value];
    }

    [Symbol.iterator]() {
        return this.entries();
    }

    toString() {
        return this.#list.map(([name, value]) => `${formEncode(name)}=${formEncode(value)}`).join("&");
    }
}

/***************** URL *****************/

const DEFAULT_PORTS = { "http:": "80", "https:": "443", "ws:": "80", "wss:": "443", "ftp:": "21" };

function percentEncodeSet(value, shouldEncode) {
    const bytes = utf8Encode(value);
    let output = "";
    for (let index = 0; index < bytes.length; index++) {
        const byte = bytes[index];
        if (byte <= 0x20 || byte >= 0x7f || shouldEncode(byte)) output += `%${(byte < 16 ? "0" : "") + byte.toString(16).toUpperCase()}`;
        else output += String.fromCharCode(byte);
    }
    return output;
}

// C0 控制字元、空白與非 ASCII 一律編碼（percentEncodeSet 處理），下面只列額外的字元。
const encodeQuery = (value, special) => percentEncodeSet(value, byte => byte === 0x22 || byte === 0x23 || byte === 0x3c || byte === 0x3e || (special && byte === 0x27));
const encodePath = value => percentEncodeSet(value, byte => byte === 0x22 || byte === 0x23 || byte === 0x3c || byte === 0x3e || byte === 0x3f || byte === 0x5e || byte === 0x60 || byte === 0x7b || byte === 0x7d);
const encodeFragment = value => percentEncodeSet(value, byte => byte === 0x22 || byte === 0x3c || byte === 0x3e || byte === 0x60);
const encodeUserinfo = value => percentEncodeSet(value, byte => [0x22, 0x23, 0x3c, 0x3e, 0x3f, 0x60, 0x7b, 0x7d, 0x2f, 0x3a, 0x3b, 0x3d, 0x40, 0x5b, 0x5c, 0x5d, 0x5e, 0x7c].includes(byte));

function normalizePath(path) {
    const segments = [];
    const parts = path.split("/");
    // 第一個空字串是開頭的 `/`。
    for (let index = 1; index < parts.length; index++) {
        const part = parts[index];
        const last = index === parts.length - 1;
        const lowered = part.toLowerCase();
        if (lowered === ".." || lowered === ".%2e" || lowered === "%2e." || lowered === "%2e%2e") {
            segments.pop();
            if (last) segments.push("");
        } else if (lowered === "." || lowered === "%2e") {
            if (last) segments.push("");
        } else {
            segments.push(part);
        }
    }
    return `/${segments.join("/")}`;
}

const INVALID = () => new TypeError("Invalid URL");

export class URLPolyfill {
    #protocol = "";
    #username = "";
    #password = "";
    #hostname = "";
    #port = "";
    #pathname = "/";
    /** @type {string | null} */
    #query = null;
    /** @type {string | null} */
    #fragment = null;
    #searchParams;
    #list = [];

    /**
     * @param {string} input 絕對網址。
     * @param {string} [base] 不支援。
     */
    constructor(input, base) {
        if (base !== undefined) throw new TypeError("URL polyfill does not support a base URL");
        // 規格：去掉頭尾的 C0 控制字元與空白，並移除所有的 tab 與換行。
        // biome-ignore lint/suspicious/noControlCharactersInRegex: 規格要求處理 C0 控制字元。
        const text = String(input).replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "").replace(/[\t\n\r]/g, "");
        const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):[/\\]{2}([^/\\?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/.exec(text);
        if (!scheme) throw INVALID();
        this.#protocol = `${scheme[1].toLowerCase()}:`;
        const special = this.#protocol in DEFAULT_PORTS;
        if (!special) throw INVALID();

        let authority = scheme[2];
        const at = authority.lastIndexOf("@");
        if (at >= 0) {
            const userinfo = authority.slice(0, at);
            authority = authority.slice(at + 1);
            const colon = userinfo.indexOf(":");
            this.#username = encodeUserinfo(colon < 0 ? userinfo : userinfo.slice(0, colon));
            this.#password = colon < 0 ? "" : encodeUserinfo(userinfo.slice(colon + 1));
        }
        let host = authority;
        let port = "";
        const portMatch = /:([^:\]]*)$/.exec(authority);
        if (portMatch) {
            host = authority.slice(0, portMatch.index);
            port = portMatch[1];
        }
        if (port !== "") {
            if (!/^[0-9]+$/.test(port) || Number(port) > 65535) throw INVALID();
            port = String(Number(port));
            if (port === DEFAULT_PORTS[this.#protocol]) port = "";
        }
        host = percentDecode(host).toLowerCase();
        // 非 ASCII 主機名稱需要 IDNA（punycode）；這裡不實作，寧可拒絕也不產生錯的主機名稱。
        // 只收 ASCII 的註冊名稱（字母、數字與 -._~!$&'()*+,;=）或方括號的 IPv6 字面值。
        if (!/^(?:\[[0-9a-f:.]+\]|[a-z0-9\-._~!$&'()*+,;=]+)$/.test(host)) throw INVALID();
        this.#hostname = host;
        this.#port = port;

        this.#pathname = normalizePath(encodePath(scheme[3] === "" ? "/" : scheme[3].replace(/\\/g, "/")));
        this.#query = scheme[4] === undefined ? null : encodeQuery(scheme[4].slice(1), special);
        this.#fragment = scheme[5] === undefined ? null : encodeFragment(scheme[5].slice(1));
        this.#list = parseForm(this.#query ?? "");
        this.#searchParams = new URLSearchParamsPolyfill();
        URLSearchParamsPolyfill._attach(this.#searchParams, this.#list, serialized => {
            this.#query = serialized === "" ? null : serialized;
        });
    }

    get protocol() {
        return this.#protocol;
    }

    get username() {
        return this.#username;
    }

    get password() {
        return this.#password;
    }

    get hostname() {
        return this.#hostname;
    }

    get port() {
        return this.#port;
    }

    get host() {
        return this.#port === "" ? this.#hostname : `${this.#hostname}:${this.#port}`;
    }

    get origin() {
        return `${this.#protocol}//${this.host}`;
    }

    get pathname() {
        return this.#pathname;
    }

    set pathname(value) {
        const path = String(value);
        this.#pathname = normalizePath(encodePath(path.startsWith("/") ? path : `/${path}`));
    }

    get search() {
        return this.#query === null || this.#query === "" ? "" : `?${this.#query}`;
    }

    set search(value) {
        const text = String(value);
        const query = text.startsWith("?") ? text.slice(1) : text;
        this.#query = text === "" ? null : encodeQuery(query, true);
        // 就地換掉清單內容，searchParams 與這份清單共用同一個陣列。
        this.#list.splice(0, this.#list.length, ...parseForm(this.#query ?? ""));
    }

    get searchParams() {
        return this.#searchParams;
    }

    get hash() {
        return this.#fragment === null || this.#fragment === "" ? "" : `#${this.#fragment}`;
    }

    set hash(value) {
        const text = String(value);
        this.#fragment = text === "" ? null : encodeFragment(text.startsWith("#") ? text.slice(1) : text);
    }

    get href() {
        const credentials = this.#username === "" && this.#password === "" ? "" : `${this.#username}${this.#password === "" ? "" : `:${this.#password}`}@`;
        return `${this.#protocol}//${credentials}${this.host}${this.#pathname}${this.#query === null ? "" : `?${this.#query}`}${this.#fragment === null ? "" : `#${this.#fragment}`}`;
    }

    toString() {
        return this.href;
    }

    toJSON() {
        return this.href;
    }
}

/***************** 安裝 *****************/

/**
 * 取得全域物件；`globalThis` 不存在的舊引擎改用 `Function("return this")()`。
 * @returns {Record<string, unknown> | undefined}
 */
function globalScope() {
    if (typeof globalThis !== "undefined") return globalThis;
    try {
        return Function("return this")();
    } catch {
        return undefined;
    }
}

/**
 * 全域缺少時才安裝；已存在的原生實作一律不覆蓋。
 * @param {Record<string, unknown>} [target]
 * @returns {string[]} 實際安裝的名稱
 */
export function installPolyfills(target = globalScope()) {
    const installed = [];
    if (!target) return installed;
    const entries = [
        ["TextEncoder", TextEncoderPolyfill],
        ["TextDecoder", TextDecoderPolyfill],
        ["URLSearchParams", URLSearchParamsPolyfill],
        ["URL", URLPolyfill],
    ];
    for (const [name, implementation] of entries) {
        if (typeof target[name] === "undefined") {
            Object.defineProperty(target, name, { value: implementation, configurable: true, writable: true, enumerable: false });
            installed.push(name);
        }
    }
    return installed;
}

installPolyfills();
