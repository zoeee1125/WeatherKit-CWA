/**
 * 產生 Surge 模組 dist/WeatherKit-CWA.sgmodule。純 Node，沒有第三方相依。
 *
 * 模板是純字串替換：產生器只替換自己的 `@@名稱@@` 記號；`{{{名稱}}}` 是 Surge 的參數佔位符，
 * 原樣留給 Surge 代入，不替換也不跳脫。任何錯誤都印出訊息並以結束碼 1 結束。
 *
 * 用法：node scripts/build-module.mjs [--params 檔案] [--template 檔案] [--package 檔案] [--out 檔案]
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NAME_PATTERN = /^[A-Za-z0-9_]+$/;
// `#!arguments` 以逗號分隔參數、冒號分隔預設值；`argument="..."` 以雙引號包住、& 分隔參數、= 分隔鍵值。
const FORBIDDEN_IN_VALUE = /[,:=&"]/;
const TYPES = new Set(["enum", "list", "token"]);
const REQUIRED_PACKAGE_FIELDS = ["displayName", "description", "contributors", "homepage", "icon", "organizationName", "version"];

/**
 * @param {object} input
 * @param {Array<object>} input.params config/params.mjs 的參數清單
 * @param {string} input.template 模組模板
 * @param {Record<string, unknown>} input.pkg package.json 內容
 * @param {Record<string, string | undefined>} [input.env] 環境變數，用來讀 SOURCE_DATE_EPOCH
 * @param {() => Date} [input.now] 沒有 SOURCE_DATE_EPOCH 時取現在時間
 * @returns {string} 模組內容
 */
export function buildModule({ params, template, pkg, env = {}, now = () => new Date() }) {
    validateParams(params);
    if (typeof template !== "string" || template === "") throw new Error("模板是空的或不是字串");
    if (!pkg || typeof pkg !== "object") throw new Error("package.json 內容不是物件");
    for (const field of REQUIRED_PACKAGE_FIELDS) {
        const value = pkg[field];
        if (Array.isArray(value) ? value.length === 0 : typeof value !== "string" || value.trim() === "") {
            throw new Error(`package.json 缺少欄位 ${field}`);
        }
    }

    const values = {
        NAME: pkg.displayName.trim(),
        DESC: pkg.description.trim().replace(/\r?\n/g, "\\n"),
        AUTHOR: [pkg.contributors].flat().join(","),
        HOMEPAGE: pkg.homepage.trim(),
        ICON: pkg.icon.trim(),
        CATEGORY: pkg.organizationName.trim(),
        DATE: formatDate(buildDate(env, now)),
        VERSION: pkg.version.trim(),
        ARGUMENTS: params.map(param => (defaultText(param) === "" ? param.name : `${param.name}:${defaultText(param)}`)).join(","),
        ARGUMENTS_DESC: argumentsDesc(params),
        SCRIPT_ARGUMENT: params.map(param => `${param.name}={{{${param.name}}}}`).join("&"),
    };
    for (const [marker, value] of Object.entries(values)) {
        if (/[\r\n]/.test(value)) throw new Error(`@@${marker}@@ 的內容不可換行`);
    }

    const output = template.replace(/@@([A-Z_]+)@@/g, (match, marker) => {
        if (!Object.hasOwn(values, marker)) throw new Error(`模板含有不認得的記號 ${match}`);
        return values[marker];
    });

    // 模組內每個 {{{x}}} 都要對應已宣告的參數，每個宣告的參數也都要被用到。
    const declared = new Set(params.map(param => param.name));
    const used = new Set([...output.matchAll(/\{\{\{([^}]*)\}\}\}/g)].map(match => match[1]));
    for (const name of used) if (!declared.has(name)) throw new Error(`模板用到未宣告的參數 {{{${name}}}}`);
    for (const name of declared) if (!used.has(name)) throw new Error(`參數 ${name} 沒有被模板用到`);

    return output.endsWith("\n") ? output : `${output}\n`;
}

export function validateParams(params) {
    if (!Array.isArray(params) || params.length === 0) throw new Error("參數清單是空的或不是陣列");
    const names = new Set();
    for (const param of params) {
        const name = param?.name;
        if (typeof name !== "string" || !NAME_PATTERN.test(name)) throw new Error(`參數名稱 ${JSON.stringify(name)} 只能用英數字與底線`);
        if (names.has(name)) throw new Error(`參數名稱 ${name} 重複`);
        names.add(name);
        if (!TYPES.has(param.type)) throw new Error(`參數 ${name} 的類型 ${JSON.stringify(param.type)} 不受支援`);
        if (!Array.isArray(param.path) || param.path.length === 0 || !param.path.every(key => typeof key === "string" && key !== "")) {
            throw new Error(`參數 ${name} 缺少設定路徑 path`);
        }
        for (const field of ["title", "description"]) {
            if (typeof param[field] !== "string" || param[field].trim() === "") throw new Error(`參數 ${name} 缺少 ${field}`);
        }

        const defaults = param.type === "list" ? param.default : [param.default];
        if (!Array.isArray(defaults) || !defaults.every(value => typeof value === "string")) throw new Error(`參數 ${name} 的預設值型別不對`);
        if (param.type === "token") {
            if (param.default !== "" || param.options !== undefined) throw new Error(`參數 ${name} 是 token，預設值必須是空字串且不可有 options`);
            continue;
        }

        if (!Array.isArray(param.options) || param.options.length === 0) throw new Error(`參數 ${name} 缺少 options`);
        for (const option of param.options) {
            if (typeof option?.value !== "string" || typeof option.label !== "string") throw new Error(`參數 ${name} 的選項格式不對`);
            if (FORBIDDEN_IN_VALUE.test(option.value)) throw new Error(`參數 ${name} 的選項 ${JSON.stringify(option.value)} 不可含 , : = & "`);
            if (param.type === "list" && (option.value === "" || option.value.includes("|"))) throw new Error(`參數 ${name} 的清單項目不可為空或含 |`);
        }
        for (const value of defaults) {
            if (FORBIDDEN_IN_VALUE.test(value)) throw new Error(`參數 ${name} 的預設值 ${JSON.stringify(value)} 不可含 , : = & "`);
            if (!param.options.some(option => option.value === value)) throw new Error(`參數 ${name} 的預設值 ${JSON.stringify(value)} 不在 options 內`);
        }
    }
}

function defaultText(param) {
    return param.type === "list" ? param.default.join("|") : param.default;
}

function argumentsDesc(params) {
    const lines = ["清單型參數以 | 分隔多個項目（DataSets 留空表示全部資料集原樣透傳）；任何值都不可含 & 與雙引號。"];
    for (const param of params) {
        let line = `${param.name} ${param.title}：${param.description}`;
        if (param.options) {
            const choices = param.options.map(option => `${option.value === "" ? "留空" : option.value}＝${option.label}`).join("、");
            line += `可選值${param.type === "list" ? "（可多選）" : ""}：${choices}。`;
        }
        line += `預設：${defaultText(param) === "" ? "留空" : defaultText(param)}。`;
        lines.push(line);
    }
    // 手冊沒寫 #!arguments-desc 的換行語法；這裡用字面 \n（舊產生器的做法），未實機驗證。
    return lines.join("\\n");
}

export function buildDate(env, now) {
    const epoch = env.SOURCE_DATE_EPOCH;
    if (epoch === undefined || epoch === "") return now();
    if (!/^\d+$/.test(epoch)) throw new Error(`SOURCE_DATE_EPOCH 必須是整數秒數，收到 ${JSON.stringify(epoch)}`);
    return new Date(Number(epoch) * 1000);
}

// 以臺灣時間（UTC+8，沒有日光節約）輸出 yyyy-MM-dd HH:mm:ss，結果不受建置機器時區影響。
export function formatDate(date) {
    if (Number.isNaN(date.getTime())) throw new Error("建置時間不是有效日期");
    return new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace("T", " ");
}

function parseCliArgs(argv) {
    const options = {
        params: path.join(ROOT, "config/params.mjs"),
        template: path.join(ROOT, "scripts/module.template"),
        package: path.join(ROOT, "package.json"),
        out: path.join(ROOT, "dist/WeatherKit-CWA.sgmodule"),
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
    const module = buildModule({ params, template, pkg, env: process.env });
    await mkdir(path.dirname(options.out), { recursive: true });
    await writeFile(options.out, module, "utf8");
    console.log(`已產生 ${path.relative(process.cwd(), options.out) || options.out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(error => {
        console.error(`產生模組失敗：${error.message}`);
        process.exit(1);
    });
}
