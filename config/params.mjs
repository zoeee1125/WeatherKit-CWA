/**
 * 模組參數的單一來源。
 *
 * scripts/build-module.mjs 由這份清單產生 `#!arguments`、`#!arguments-desc` 與各 `[Script]` 行的
 * `argument="..."`；src/lib/settings.mjs 用同一份清單把 Surge 傳入的 `$argument` 字串解析成 Settings。
 *
 * 欄位：
 * - name：參數名稱。Surge 手冊（profile_module.md「Parameter Tables」）規定只用英數字與底線。
 * - path：對應的 Settings 路徑。
 * - type：`enum`（單選）、`list`（多選，以 `|` 分隔）、`token`（自由字串，解析時去頭尾空白）。
 * - default：預設值；`list` 是陣列，`token` 是空字串。空字串（或空陣列）在 `#!arguments` 只寫名稱、不寫冒號。
 * - options：可選值與說明（`enum`、`list` 才有）。
 * - title、description：寫進 `#!arguments-desc` 的說明。
 *
 * 預設值與可選值不得含逗號、冒號、等號、&、雙引號：
 * - `#!arguments` 以逗號分隔參數、以冒號分隔名稱與預設值，手冊沒寫引號或跳脫規則。
 * - `argument="..."` 以雙引號包住整段，參數之間以 & 分隔、鍵值以第一個 = 分隔。
 * 所以清單型參數 DataSets 改用 `|` 分隔，不用逗號。產生器會檢查這些限制，違反就建置失敗。
 */
export const params = [
    {
        name: "CWA_Token",
        path: ["API", "CWA", "Token"],
        type: "token",
        default: "",
        title: "[API] 中央氣象署授權碼",
        description: "中央氣象署開放資料平台會員授權碼，於 https://opendata.cwa.gov.tw/ 取得。使用中央氣象署資料源時必須填寫。",
    },
    {
        name: "MOENV_Token",
        path: ["API", "Environment", "Token"],
        type: "token",
        default: "",
        title: "[API] 環境部 API key",
        description: "環境部環境資料開放平臺會員 API key，於 https://data.moenv.gov.tw/api_term 註冊後取得。使用環境部空氣品質資料源時必須填寫。",
    },
    {
        name: "Weather_Provider",
        path: ["Weather", "Provider"],
        type: "enum",
        default: "CWA",
        options: [
            { value: "WeatherKit", label: "WeatherKit（不替換）" },
            { value: "CWA", label: "中央氣象署（臺灣）" },
        ],
        title: "[天氣] 資料源",
        description: "使用選定的資料源替換天氣資料。中央氣象署只提供臺灣地區資料，且需要填寫開放資料平台授權碼。",
    },
    {
        name: "WeatherAlerts_Provider",
        path: ["WeatherAlerts", "Provider"],
        type: "enum",
        default: "CWA",
        options: [
            { value: "WeatherKit", label: "WeatherKit（不修改）" },
            { value: "CWA", label: "中央氣象署（臺灣）" },
        ],
        title: "[天氣警特報] 資料源",
        description: "使用選定的資料源處理天氣警特報資料。中央氣象署使用開放資料平台的警特報與颱風警報資料集。",
    },
    {
        name: "NextHour_Provider",
        path: ["NextHour", "Provider"],
        type: "enum",
        default: "CWA",
        options: [
            { value: "WeatherKit", label: "WeatherKit（不修改）" },
            { value: "CWA", label: "中央氣象署（臺灣）" },
        ],
        title: "[未來一小時降水] 資料源",
        description: "使用選定的資料源補上未來一小時降水預報。Apple 只對部分地區提供這份資料，中央氣象署則以 QPESUMS 雷達定量降雨預報格點資料提供臺灣資料。",
    },
    {
        name: "RainAlert_Mode",
        path: ["RainAlert", "Mode"],
        type: "enum",
        default: "Auto",
        options: [
            { value: "Auto", label: "天氣 App 原生優先，排程補送" },
            { value: "Weather", label: "只用天氣 App 原生通知" },
            { value: "Cron", label: "只用排程通知" },
        ],
        title: "[降雨通知] 通知方式",
        description:
            "選擇「未來一小時降雨」通知的來源。天氣 App 的原生通知由未來一小時降水資料驅動，需要城市在關注列表中並開啟「未來一小時降水強度」通知；排程通知由代理程式定時執行腳本，不需要天氣 App 在背景更新。Auto 在天氣 App 剛更新過資料時不補送，避免同一場雨跳出兩則通知。",
    },
    {
        name: "AirQuality_Provider",
        path: ["AirQuality", "Provider"],
        type: "enum",
        default: "Environment",
        options: [
            { value: "WeatherKit", label: "WeatherKit（不替換）" },
            { value: "Environment", label: "環境部（臺灣）" },
        ],
        title: "[空氣品質] 資料源",
        description: "使用選定的資料源替換空氣品質資料。環境部只提供臺灣測站資料，且需要填寫開放資料平台 API key。",
    },
    {
        name: "AirQuality_CountryOverride",
        path: ["AirQuality", "CountryOverride"],
        type: "enum",
        default: "",
        options: [
            { value: "", label: "不覆寫（保持台灣）" },
            { value: "CN", label: "中國大陸（CN）" },
            { value: "JP", label: "日本（JP）" },
            { value: "US", label: "美國（US）" },
            { value: "HK", label: "香港（HK）" },
        ],
        title: "[空氣品質] 國家代碼覆寫",
        description: "改寫送給 Apple 的國家代碼。空氣品質資料槽由 country 參數決定，而台灣不在 Apple 的支援名單內，因此不會回傳空氣品質；覆寫成支援地區可嘗試借用該地區的空氣品質路徑。",
    },
    {
        name: "DataSets",
        path: ["DataSets"],
        type: "list",
        default: ["airQuality", "currentWeather", "forecastDaily", "forecastHourly", "forecastNextHour", "weatherAlerts"],
        options: [
            { value: "airQuality", label: "空氣品質" },
            { value: "currentWeather", label: "目前天氣" },
            { value: "forecastDaily", label: "每日預報" },
            { value: "forecastHourly", label: "逐時預報" },
            { value: "forecastNextHour", label: "未來一小時降水" },
            { value: "weatherAlerts", label: "天氣警特報" },
        ],
        title: "[資料集]",
        description: "選擇需要解析並處理的資料集；未選擇的資料槽始終保持原樣透傳，不作修改。",
    },
    {
        name: "LogLevel",
        path: ["LogLevel"],
        type: "enum",
        default: "WARN",
        options: [
            { value: "OFF", label: "關閉" },
            { value: "ERROR", label: "❌ 錯誤" },
            { value: "WARN", label: "⚠️ 警告" },
            { value: "INFO", label: "ℹ️ 資訊" },
            { value: "DEBUG", label: "🅱️ 除錯" },
            { value: "ALL", label: "全部" },
        ],
        title: "[除錯] 日誌等級",
        description: "選擇腳本日誌的輸出等級，低於所選等級的日誌將全部輸出。",
    },
];
