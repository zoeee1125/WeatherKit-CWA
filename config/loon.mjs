/**
 * 把 config/params.mjs 的參數清單展開成 Loon 插件的 `[Argument]` 項目。
 * 建置（scripts/build-plugin.mjs）與執行階段（src/lib/settings.loon.mjs）共用這一份推導，兩邊不會各算各的。
 *
 * 對應規則（依據 Loon 文件 Plugin.md「[Argument]」）：
 * - `token` → `input`：沒有預設值；使用者沒填時 `$argument` 的欄位是 null（Script_script_v2.md「插件對象參數」）。
 * - `enum` → `select`：第一個候選值是預設值，所以預設值排第一，其餘維持 params.mjs 的順序。
 *   `select` 只有候選值、沒有說明文字，各選項的說明改寫進 `desc`。
 * - `list`（DataSets）→ 每個選項一個 `switch`，名稱是 `<參數名稱>_<選項值>`，預設值是該選項是否在預設清單內。
 *   Loon 沒有多選控制項（Plugin.md 只列 input、select、switch）。
 *
 * 名稱只用英數字與底線；Loon 文件沒有寫參數名稱的字元限制，這裡取最保守的集合。
 */

const NAME_PATTERN = /^[A-Za-z0-9_]+$/;
// `select` 的候選值以逗號分隔、以雙引號包住；Loon 文件沒有寫跳脫規則，所以候選值不可含這些字元，也不可含空白或換行。
const FORBIDDEN_IN_VALUE = /[,:="\s]/;

/**
 * Loon 的 `select` 以候選值當選項，而 Loon 文件（Plugin.md「[Argument]」）沒有說明空字串能不能當候選值。
 * config/params.mjs 裡 `value` 為空字串的選項（AirQuality_CountryOverride 的「不覆寫」）在 Loon 改用這個非空代號，
 * 執行時再由 src/lib/settings.loon.mjs 換回空字串。這個對應只放在 Loon 專用的檔案，不放進 params.mjs：
 * params.mjs 會被打包進 Surge 的 bundle，Surge 的產物不能因為 Loon 而改變。
 */
export const LOON_EMPTY_OPTION = "None";

/**
 * Loon 用的選項值：空字串的選項改用 {@link LOON_EMPTY_OPTION}。
 * @param {{ value: string }} option
 * @returns {string}
 */
export function loonOptionValue(option) {
    const value = option.value === "" ? LOON_EMPTY_OPTION : option.value;
    if (FORBIDDEN_IN_VALUE.test(value)) throw new Error(`Loon 選項值 ${JSON.stringify(value)} 不可含 , : = " 或空白`);
    return value;
}

/**
 * @typedef {object} LoonArgument
 * @property {string} name Loon 參數名稱（也是 `$argument` 的欄位名稱）。
 * @property {"input"|"select"|"switch"} control
 * @property {object} param 來源參數（config/params.mjs）。
 * @property {{ value: string, label: string }} [option] `switch` 對應的清單選項。
 * @property {string[]} [choices] `select` 的候選值（預設值排第一）。
 * @property {boolean} [defaultOn] `switch` 的預設值。
 */

/**
 * @param {Array<object>} params config/params.mjs 的參數清單
 * @returns {LoonArgument[]}
 */
export function loonArguments(params) {
    const result = [];
    for (const param of params) {
        switch (param.type) {
            case "token":
                result.push({ name: param.name, control: "input", param });
                break;
            case "enum": {
                const defaultOption = param.options.find(option => option.value === param.default);
                if (!defaultOption) throw new Error(`參數 ${param.name} 的預設值不在 options 內`);
                const ordered = [defaultOption, ...param.options.filter(option => option !== defaultOption)];
                const choices = ordered.map(loonOptionValue);
                if (new Set(choices).size !== choices.length) throw new Error(`參數 ${param.name} 的 Loon 選項值有重複`);
                result.push({ name: param.name, control: "select", param, choices });
                break;
            }
            case "list":
                for (const option of param.options) {
                    result.push({ name: `${param.name}_${option.value}`, control: "switch", param, option, defaultOn: param.default.includes(option.value) });
                }
                break;
            default:
                throw new Error(`參數 ${param.name} 的類型 ${JSON.stringify(param.type)} 不受支援`);
        }
    }
    const names = result.map(argument => argument.name);
    for (const name of names) if (!NAME_PATTERN.test(name)) throw new Error(`Loon 參數名稱 ${JSON.stringify(name)} 只能用英數字與底線`);
    if (new Set(names).size !== names.length) throw new Error("Loon 參數名稱有重複");
    return result;
}
