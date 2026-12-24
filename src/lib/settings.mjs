import { params } from "../../config/params.mjs";

/**
 * 把 Surge 的 `$argument` 字串解析成 Settings。設定只來自 config/params.mjs 的預設值與 `$argument`。
 *
 * `$argument` 由模組的 `argument="名稱={{{名稱}}}&..."` 代入而來：
 * - 以 `&` 分段、每段以第一個 `=` 分鍵值；值不做 URL decode（原樣使用）。
 * - 只認 config/params.mjs 宣告過的鍵，其餘忽略；沒出現的鍵用預設值。
 * - 值若仍是未代入的 `{{{名稱}}}` 佔位符，當成空字串。手冊沒寫「沒有預設值且使用者沒填」時 Surge 代入什麼，這是防禦。
 * - `enum`：值不在可選值內就用預設值並 warn。
 * - `list`：以 `|` 分割，去掉空項；空字串是空陣列（全部資料集原樣透傳）；不認得的項目略過並 warn。
 * - `token`：去頭尾空白。
 * - `$argument` 不是字串（含 undefined、null）時全部用預設值。
 *
 * warn 只記參數名稱，不記值，避免授權碼填錯欄位時被寫進日誌。
 *
 * @param {unknown} argument Surge 傳入的 `$argument`
 * @param {{ warn: (message: string) => void }} [logger]
 * @returns {import("../types").Settings}
 */
export function parseSettings(argument, logger = console) {
    const given = new Map();
    if (typeof argument === "string") {
        for (const segment of argument.split("&")) {
            const index = segment.indexOf("=");
            if (index < 0) continue;
            given.set(segment.slice(0, index), segment.slice(index + 1));
        }
    }

    // 這幾項不是模組參數：天氣、警特報、未來一小時降水固定使用中央氣象署；UseFixture 是內部值。
    const settings = { Weather: { Provider: "CWA" }, WeatherAlerts: { Provider: "CWA" }, NextHour: { Provider: "CWA" }, AirQuality: { UseFixture: false } };
    for (const param of params) {
        let value = given.get(param.name);
        if (value !== undefined && /^\{\{\{[A-Za-z0-9_]*\}\}\}$/.test(value)) value = "";
        setPath(settings, param.path, value === undefined ? defaultOf(param) : resolve(param, value, logger));
    }
    return settings;
}

function resolve(param, value, logger) {
    switch (param.type) {
        case "token":
            return value.trim();
        case "enum":
            if (param.options.some(option => option.value === value)) return value;
            logger.warn(`參數 ${param.name} 的值不在可選值內，改用預設值 ${param.default}`);
            return param.default;
        case "list": {
            const items = value.split("|").filter(item => item !== "");
            const known = items.filter(item => param.options.some(option => option.value === item));
            if (known.length !== items.length) logger.warn(`參數 ${param.name} 含有不認得的項目，已略過`);
            return known;
        }
        default:
            throw new TypeError(`參數 ${param.name} 的類型 ${param.type} 不受支援`);
    }
}

function defaultOf(param) {
    return Array.isArray(param.default) ? [...param.default] : param.default;
}

function setPath(target, path, value) {
    let node = target;
    for (const key of path.slice(0, -1)) node = node[key] ??= {};
    node[path.at(-1)] = value;
}
