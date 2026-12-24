import { params } from "../../config/params.mjs";
import { loonArguments, loonOptionValue } from "../../config/loon.mjs";

/**
 * 把 Loon 的 `$argument` 解析成 Settings。Loon 版的 src/lib/settings.mjs 替身（rollup.config.mjs 在 Loon 的 bundle 換入）。
 *
 * 插件的 Script 行以 `{${名稱}, ...}` 傳參數時，`$argument` 是物件，欄位值保留宣告的型別
 * （Script_script_v2.md「插件對象參數」、Plugin.md「[Argument]」）：
 * - `input`（`token`）：字串；使用者沒填時文件寫欄位值為 null → 當成空字串。
 * - `select`（`enum`）：字串，必須是候選值之一，否則用預設值並 warn。空字串選項以 `None` 表示（config/loon.mjs 的 LOON_EMPTY_OPTION）。
 * - `switch`（`list` 的每個選項）：布林。欄位不是布林（缺值或型別不對）時用該選項的預設值；型別不對才 warn。
 * - `$argument` 不是物件（含 undefined、null）時全部用預設值。文件寫「未配置參數時可能為 undefined 或 null」。
 *
 * 欄位名稱與型別由 config/loon.mjs 推導，與建置出的 `[Argument]` 同源。
 * 結果與 Surge 版 parseSettings 的形狀完全相同（tests/loonSettings.test.mjs 逐項比對）。
 * warn 只記參數名稱，不記值，避免授權碼填錯欄位時被寫進日誌。
 *
 * @param {unknown} argument Loon 傳入的 `$argument`
 * @param {{ warn: (message: string) => void }} [logger]
 * @returns {import("../types").Settings}
 */
export function parseSettings(argument, logger = console) {
    const given = argument !== null && typeof argument === "object" ? argument : {};
    if (argument !== undefined && argument !== null && given !== argument) logger.warn("$argument 不是物件，全部使用預設值");

    // 這幾項不是插件參數：天氣、警特報、未來一小時降水固定使用中央氣象署；UseFixture 是內部值。
    const settings = { Weather: { Provider: "CWA" }, WeatherAlerts: { Provider: "CWA" }, NextHour: { Provider: "CWA" }, AirQuality: { UseFixture: false } };
    const list = new Map();
    for (const argumentDefinition of loonArguments(params)) {
        const { param } = argumentDefinition;
        const value = Object.hasOwn(given, argumentDefinition.name) ? given[argumentDefinition.name] : undefined;
        switch (argumentDefinition.control) {
            case "input":
                if (value !== undefined && value !== null && typeof value !== "string") logger.warn(`參數 ${param.name} 的型別不對，視為沒有填寫`);
                setPath(settings, param.path, typeof value === "string" ? value.trim() : "");
                break;
            case "select": {
                const option = typeof value === "string" ? param.options.find(candidate => loonOptionValue(candidate) === value) : undefined;
                if (value !== undefined && value !== null && option === undefined) logger.warn(`參數 ${param.name} 的值不在可選值內，改用預設值 ${param.default}`);
                setPath(settings, param.path, option === undefined ? param.default : option.value);
                break;
            }
            case "switch": {
                if (value !== undefined && value !== null && typeof value !== "boolean") logger.warn(`參數 ${argumentDefinition.name} 的型別不對，改用預設值`);
                const enabled = typeof value === "boolean" ? value : argumentDefinition.defaultOn;
                if (!list.has(param)) list.set(param, []);
                if (enabled) list.get(param).push(argumentDefinition.option.value);
                break;
            }
            default:
                throw new TypeError(`參數 ${argumentDefinition.name} 的控制項 ${argumentDefinition.control} 不受支援`);
        }
    }
    for (const [param, items] of list) setPath(settings, param.path, items);
    return settings;
}

function setPath(target, path, value) {
    let node = target;
    for (const key of path.slice(0, -1)) node = node[key] ??= {};
    node[path.at(-1)] = value;
}
