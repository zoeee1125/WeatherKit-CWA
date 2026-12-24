import { parseSettings } from "../lib/settings.mjs";
import { Console, registerSecret } from "../lib/surge.mjs";
import database from "./database.mjs";

/**
 * Set Environment Variables
 * @author VirgilClyne
 *
 * 設定只來自 config/params.mjs 的預設值與 Surge 傳入的 `$argument` 字串（src/lib/settings.mjs）。
 * 載入後依 Settings.LogLevel 設定日誌等級，並註冊兩組授權碼讓日誌遮蔽。
 * 不記錄 `$argument`；Settings 只記錄遮蔽授權碼後的副本。
 * @param {unknown} [argument] Surge 的 `$argument`（字串）；預設取全域 `$argument`
 * @return {{ Settings: import("../types").Settings, Configs: Record<string, any> }}
 */
export default function setENV(argument = typeof $argument === "undefined" ? undefined : $argument) {
    const Settings = parseSettings(argument, Console);
    Console.logLevel = Settings.LogLevel;
    registerSecret(Settings.API.CWA.Token);
    registerSecret(Settings.API.Environment.Token);
    Console.info("☑️ Set Environment Variables", `Settings: ${JSON.stringify(maskSettings(Settings))}`);
    // 複製一份，避免呼叫端修改到資料庫的共用物件。
    // Copy so callers never mutate the shared database objects.
    const Configs = JSON.parse(JSON.stringify({ ...database.Default.Configs, ...database.WeatherKit.Configs }));
    if (Configs.Locale) Configs.Locale = new Map(Configs.Locale);
    if (Configs.i18n) for (const type in Configs.i18n) Configs.i18n[type] = new Map(Configs.i18n[type]);
    Console.info("✅ Set Environment Variables");
    return { Settings, Configs };
}

/**
 * 只供記錄用的 Settings 副本：授權碼有值時換成 `***`。
 * @param {import("../types").Settings} Settings
 * @returns {object}
 */
function maskSettings(Settings) {
    const mask = token => (token ? "***" : "");
    return { ...Settings, API: { CWA: { Token: mask(Settings.API.CWA.Token) }, Environment: { Token: mask(Settings.API.Environment.Token) } } };
}
