/**
 * 產生 Loon 插件 dist/WeatherKit-CWA.plugin。純 Node，沒有第三方相依。
 *
 * 與 scripts/build-module.mjs 共用 config/params.mjs（參數的單一來源），並沿用它的參數檢查與建置日期規則。
 * 模板是純字串替換：只替換 `@@名稱@@`；`${名稱}` 是 Loon 的變數語法（Script_script_v2.md），原樣留給 Loon 代入。
 * Loon 與 Surge 的參數模型不同，展開規則在 config/loon.mjs（建置與執行階段共用）：
 * `input` / `select` / `switch` 三種控制項，沒有多選，所以 DataSets 展開成每個資料集一個 `switch`。
 *
 * 任何錯誤都印出訊息並以結束碼 1 結束。
 * 用法：node scripts/build-plugin.mjs [--params 檔案] [--template 檔案] [--package 檔案] [--out 檔案]
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loonArguments, loonOptionValue } from "../config/loon.mjs";
import { buildDate, formatDate, validateParams } from "./build-module.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REQUIRED_PACKAGE_FIELDS = ["displayName", "description", "contributors", "homepage", "icon", "organizationName", "version"];
// 這些 `${名稱}` 是 Loon 內建的條件變數（Script_script_v2.md「可用變數」），不是插件參數。
const LOON_BUILTIN_VARIABLES = new Set(["url"]);

/**
 * `tag=` 與 `desc=` 的值：Loon 文件沒有寫引號或跳脫規則，而 `[Argument]` 以逗號分隔欄位、以 `=` 分隔鍵值，
 * 所以把半形逗號與等號換成全形，換行換成空白；雙引號沒有安全的替代，直接拒絕。
 * @param {string} text
 * @returns {string}
 */
export function loonText(text) {
    const result = String(text).replace(/\s*[\r\n]+\s*/g, " ").replace(/,/g, "，").replace(/=/g, "＝").trim();
    if (result.includes('"')) throw new Error(`Loon 的 tag/desc 不可含雙引號：${result}`);
    return result;
}

function choiceList(options) {
    return options.map(option => `${loonOptionValue(option)}＝${option.label}`).join("；");
}

/**
 * @param {import("../config/loon.mjs").LoonArgument} argument
 * @returns {string} 一行 `[Argument]`
 */
function argumentLine(argument) {
    const { param } = argument;
    switch (argument.control) {
        case "input":
            // 預設值省略（Plugin.md：input 的預設值可省略）；使用者沒填時 `$argument` 的欄位是 null。
            return `${argument.name} = input,tag=${loonText(param.title)},desc=${loonText(param.description)}`;
        case "select": {
            const choices = argument.choices.map(choice => `"${choice}"`).join(",");
            // select 只有候選值、沒有說明文字，各選項的意義寫進 desc。預設值排第一（Plugin.md：第一個候選值為預設值）。
            const ordered = [param.options.find(option => option.value === param.default), ...param.options.filter(option => option.value !== param.default)];
            const description = `${param.description} 可選值：${choiceList(ordered)}。預設：${loonOptionValue(ordered[0])}。`;
            return `${argument.name} = select,${choices},tag=${loonText(param.title)},desc=${loonText(description)}`;
        }
        case "switch": {
            const description = `開啟：處理「${argument.option.label}」資料集（${argument.option.value}）；關閉：這個資料槽原樣放行，不作修改。`;
            return `${argument.name} = switch,${argument.defaultOn},tag=${loonText(`${param.title} ${argument.option.label}`)},desc=${loonText(description)}`;
        }
        default:
            throw new Error(`參數 ${argument.name} 的控制項 ${argument.control} 不受支援`);
    }
}

/**
 * @param {object} input
 * @param {Array<object>} input.params config/params.mjs 的參數清單
 * @param {string} input.template 插件模板
 * @param {Record<string, unknown>} input.pkg package.json 內容
 * @param {Record<string, string | undefined>} [input.env] 環境變數，用來讀 SOURCE_DATE_EPOCH
 * @param {() => Date} [input.now] 沒有 SOURCE_DATE_EPOCH 時取現在時間
 * @returns {string} 插件內容
 */
export function buildPlugin({ params, template, pkg, env = {}, now = () => new Date() }) {
    validateParams(params);
    if (typeof template !== "string" || template === "") throw new Error("模板是空的或不是字串");
    if (!pkg || typeof pkg !== "object") throw new Error("package.json 內容不是物件");
    for (const field of REQUIRED_PACKAGE_FIELDS) {
        const value = pkg[field];
        if (Array.isArray(value) ? value.length === 0 : typeof value !== "string" || value.trim() === "") {
            throw new Error(`package.json 缺少欄位 ${field}`);
        }
    }

    const arguments_ = loonArguments(params);
    const values = {
        NAME: pkg.displayName.trim(),
        // Loon 文件沒有說明 `#!desc` 的換行語法，全部接成單行。
        DESC: pkg.description.trim().replace(/\s*[\r\n]+\s*/g, " "),
        AUTHOR: [pkg.contributors].flat().join(","),
        HOMEPAGE: pkg.homepage.trim(),
        ICON: pkg.icon.trim(),
        // Loon 的 `#!date` 範例是 yyyy-MM-dd（Plugin.md），並「按原樣顯示」，所以只取日期。
        DATE: formatDate(buildDate(env, now)).slice(0, 10),
        CATEGORY: pkg.organizationName.trim(),
        RELEASE_BASE: `${pkg.homepage.trim().replace(/\/+$/, "")}/releases/latest/download`,
        SCRIPT_ARGUMENT: `{${arguments_.map(argument => `\${${argument.name}}`).join(", ")}}`,
    };
    for (const [marker, value] of Object.entries(values)) {
        if (/[\r\n]/.test(value)) throw new Error(`@@${marker}@@ 的內容不可換行`);
    }
    // 多行的 [Argument] 區段；每行都不可含換行（argumentLine 已經處理）。
    const argumentBlock = arguments_.map(argumentLine).join("\n");
    const all = { ...values, ARGUMENTS: argumentBlock };

    const output = template.replace(/@@([A-Z_]+)@@/g, (match, marker) => {
        if (!Object.hasOwn(all, marker)) throw new Error(`模板含有不認得的記號 ${match}`);
        return all[marker];
    });

    // 每個 ${x} 都要是已宣告的參數（或 Loon 內建變數），每個宣告的參數也都要被 Script 用到。
    const declared = new Set(arguments_.map(argument => argument.name));
    const scriptSection = output.slice(output.indexOf("[Script]"), output.indexOf("[Mitm]"));
    const used = new Set([...scriptSection.matchAll(/\$\{([A-Za-z0-9_.]+)(?:\[[^\]]*\])?\}/g)].map(match => match[1]));
    for (const name of used) if (!declared.has(name) && !LOON_BUILTIN_VARIABLES.has(name)) throw new Error(`模板用到未宣告的參數 \${${name}}`);
    for (const name of declared) if (!used.has(name)) throw new Error(`參數 ${name} 沒有被模板用到`);

    return output.endsWith("\n") ? output : `${output}\n`;
}

function parseCliArgs(argv) {
    const options = {
        params: path.join(ROOT, "config/params.mjs"),
        template: path.join(ROOT, "scripts/plugin.template"),
        package: path.join(ROOT, "package.json"),
        out: path.join(ROOT, "dist/WeatherKit-CWA.plugin"),
    };
    for (let index = 0; index < argv.length; index += 2) {
        const key = argv[index]?.replace(/^--/, "");
        const value = argv[index + 1];
        if (!argv[index]?.startsWith("--") || !Object.hasOwn(options, key) || value === undefined) throw new Error(`不認得的參數 ${argv[index]}`);
        options[key] = path.resolve(value);
    }
    return options;
}

async function main() {
    const options = parseCliArgs(process.argv.slice(2));
    const { params } = await import(pathToFileURL(options.params).href);
    const template = await readFile(options.template, "utf8");
    const pkg = JSON.parse(await readFile(options.package, "utf8"));
    const plugin = buildPlugin({ params, template, pkg, env: process.env });
    await mkdir(path.dirname(options.out), { recursive: true });
    await writeFile(options.out, plugin, "utf8");
    console.log(`已產生 ${path.relative(process.cwd(), options.out) || options.out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(error => {
        console.error(`產生插件失敗：${error.message}`);
        process.exit(1);
    });
}
