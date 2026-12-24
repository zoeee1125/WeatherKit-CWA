## v4.1.1

### 🐛 Fixes
  * Loon：天氣用一段時間後不再被插件處理。Loon 有時讀不到 QUIC 連線的 SNI，只看得到 IP，原本以 `weatherkit.apple.com` 比對的 QUIC 規則不會命中。插件的 `[Rule]` 新增 `AND,((PROTOCOL,QUIC),(OR,((IP-ASN,714,no-resolve),(IP-ASN,6185,no-resolve)))),REJECT-NO-DROP`，擋下往 Apple 網段的 QUIC。
    * **這條規則不只影響天氣**：其他 Apple 服務往這兩個 ASN 的 QUIC 也會被擋，通常會改走 TCP。
    * v4.0.0 移除同類規則的理由（Surge 的 `auto-quic-block`）只適用於 Surge，不適用於 Loon。
  * Surge 模組與腳本只有版本號與建置日期不同。

## v4.1.0

### 🆕 New Features
  * 新增 Loon 插件 `WeatherKit-CWA.plugin`（需要 Loon 3.5.1 (983) 以上，使用新版 Script 語法）：訂閱網址為 `https://github.com/zoeee1125/WeatherKit-CWA/releases/latest/download/WeatherKit-CWA.plugin`。參數與 Surge 模組同名，`DataSets` 因為 Loon 沒有多選控制項而展開成六個開關（`DataSets_airQuality`、`DataSets_currentWeather`、`DataSets_forecastDaily`、`DataSets_forecastHourly`、`DataSets_forecastNextHour`、`DataSets_weatherAlerts`，預設全開），`AirQuality_CountryOverride` 的「不覆寫」選項在 Loon 叫 `None`。細節與尚未在真機驗證的事項見 [docs/loon.md](docs/loon.md)。
  * 新增三個 Loon 腳本：`loon.request.bundle.js`、`loon.response.bundle.js`、`loon.notify.bundle.js`。

### 🛠️ Changes
  * 插件與 Surge 模組由同一份 `config/params.mjs` 產生（`scripts/build-plugin.mjs`、`scripts/build-module.mjs`）。
  * Loon 的 bundle 與 Surge 的由同一份原始碼建置，建置時換入 Loon 的平台轉接層：`$httpClient` 的逾時以毫秒送出並明確驗證 TLS 憑證、二進位回應自行解碼、`$notification.post` 與 `$done` 依 Loon 的簽章、`$argument` 當物件解析。
  * Loon 的 bundle 在載入時補上缺少的 `URL`、`URLSearchParams`、`TextEncoder`、`TextDecoder`（Loon 文件沒有承諾這些全域，也沒有 `engine=webview`）；Surge 的 bundle 不含這些程式碼。
  * 插件的 `[Rule]` 沿用三條遙測封鎖規則，另加只針對 `weatherkit.apple.com` 的 QUIC 拒絕（`REJECT-NO-DROP`，避免被自動降級成靜默丟棄）。
  * Release 發布前檢查 Surge 與 Loon 的八個檔案都存在。
  * Surge 模組與三支 Surge 腳本的行為不變：與上一版相比，只有版本號與建置日期不同。

## v4.0.2

### 🆕 New Features
  * 臺灣空氣品質卡片顯示與昨天此時的比較：另查環境部歷史資料（`AQX_P_488`），比較同一測站、同一小時的 AQI 等級。查不到時維持原本的文字。每次更新空氣品質多一個請求。

### 🐛 Fixes
  * 臺灣空氣品質卡片標題旁沒有圖示：自建量表的 `glyph` 是空字串，改填 `aqi.low`、`aqi.medium`、`aqi.high`。量表修訂版號 3 → 4，讓天氣 App 重新抓取定義。

## v4.0.1

### 🛠️ Changes
  * 移除 `Weather_Provider`、`WeatherAlerts_Provider`、`NextHour_Provider` 三個模組參數，固定使用中央氣象署。不想替換某一項時，從 `DataSets` 移除即可。
  * `AirQuality_CountryOverride` 預設改為 `TW`，且只在查詢臺灣座標時改寫；國外地點保留 Apple 送出的國家代碼。

## v4.0.0

這是一次結構性重整的大版本。**升級需要重新訂閱模組並重新填寫授權碼**：模組參數與儲存鍵名都已更換，舊設定不會帶過來。

請**先在 Surge 刪除舊模組**，再用下面的新網址訂閱。舊模組若留著，會自動抓到新版腳本但讀不到授權碼，天氣只顯示 Apple 原始資料且沒有任何提示。

### ⚠️ Breaking Changes
  * 只支援 Surge。移除 Loon、Quantumult X、Stash、Egern、Shadowrocket、Rewrite 版模組，以及 Cloudflare／Vercel／Hono 的部署。
  * 設定只來自模組參數（`#!arguments`），不再讀取 BoxJs 或 `$persistentStore` 裡的設定。參數名稱改為 `CWA_Token`、`MOENV_Token`、`Weather_Provider`、`WeatherAlerts_Provider`、`NextHour_Provider`、`RainAlert_Mode`、`AirQuality_Provider`、`AirQuality_CountryOverride`、`DataSets`、`LogLevel`。
  * `DataSets` 以 `|` 分隔，不再使用逗號；可選項目為 `airQuality`、`currentWeather`、`forecastDaily`、`forecastHourly`、`forecastNextHour`、`weatherAlerts`。
  * 模組檔名改為 `WeatherKit-CWA.sgmodule`，訂閱網址為 `https://github.com/zoeee1125/WeatherKit-CWA/releases/latest/download/WeatherKit-CWA.sgmodule`。
  * 模組不再讀取其他模組的儲存鍵，因此 macOS 上原本借用其他模組記住的國家代碼來補 `country` 的行為已移除。
  * 降雨起點的記錄改為每個地點一個鍵，不再限制保留地點數量（無法列舉鍵名，所以沒有「只留最近幾個」的清理）。

### 🛠️ Changes
  * 模組由不含相依套件的腳本 `scripts/build-module.mjs` 產生，參數定義集中在 `config/params.mjs`；產生過程有任何錯誤都以結束碼 1 失敗。
  * 腳本直接使用 Surge 的 API（`$httpClient`、`$persistentStore`、`$notification`、`$done`），移除 `@nsnanocat/util` 與上游品牌名稱的 npm 套件相依。`@nsnanocat/flatbuffer-root` 仍然保留，它內部依賴 `@nsnanocat/util`，因此建置時以 `src/lib/util-shim.mjs` 取代，打包結果不含該套件。
  * 每條路徑都只呼叫一次 `$done`；任何失敗都原樣放行 Apple 的資料。
  * 所有 `$httpClient` 請求都明確指定逾時（秒），預設 5 秒。
  * 日誌中不輸出授權碼；網址中的授權碼一律遮罩。
  * 儲存鍵依用途分開（最後位置、降雨通知冷卻、每個地點的起雨時間），不再整包讀寫。
  * 模組內容：每條腳本都明確指定 `engine=webview` 與逾時（回應 10～20 秒、排程 30 秒）、布林值一律寫 `true`、`weatherAlerts` 的比對改為 `[?&]ids=`。
  * 移除 IP-ASN 加 QUIC 的規則：`auto-quic-block` 預設為開，且涵蓋 MITM 主機名稱，該規則多餘。
  * 保留三條遙測封鎖規則：`weather-analytics-events.apple.com`、`tthr.apple.com`、`tether.edge.apple`。
  * GitHub Actions 只留 `ci.yml`（推送 main 與 PR 時 `npm ci` 後 `npm test`）與 `release.yml`（推送 `vX.Y.Z` 標籤時以標籤版本建置、測試並發布 `dist/*`）；所有 action 鎖定到 commit SHA，只有發布步驟有寫入權限。

### 🐛 Fixes
  * 逾時：對中央氣象署、環境部與 QPESUMS 的單次請求逾時由 20 秒降為 6 秒；每個資料槽另有 10 秒的整體截止時間（模組的 response 逾時是 20 秒），逾時的資料槽保留 Apple 原值、其他槽照常編碼送出，截止時間之後才到的結果不會再改動回應。每日預報的日出日沒改為與鄉鎮預報同時請求；警特報的 request 腳本同樣有 10 秒截止，逾時回空陣列。
  * 任何一個資料槽拋例外，只有該槽保留 Apple 原值，不再讓整份回應回到未處理的狀態；處理函式拿到的是資料複本，失敗時不會留下改到一半的內容。
  * 中央氣象署的缺值判斷只認明確的缺值碼（`-99`、`-98`、`-990`、`-999`、`X`、`T`、`-`）；真正的負值（例如 -2.3 °C 的氣溫、露點與體感溫度）會保留，不再被當成缺值而整小時消失。
  * 空氣品質污染物依環境部的單位標示：PM2.5、PM10 為 µg/m³，臭氧、二氧化氮、二氧化硫、一氧化氮、氮氧化物為 ppb；一氧化碳原為 ppm，Apple 的單位列舉沒有 ppm，所以乘以 1000 以 ppb 送出。先前全部標成 µg/m³。
  * 空氣品質跳過沒有有效 AQI 的測站（維護中、空值、缺值碼、負值），改選下一個最近的有效測站；全部無效時不替換，保留 Apple 原值。濃度為負值也視為無效。
  * 過去一小時的雨量取不到時，視為「不知道」而不是「沒下雨」：未來有雨時不建立起雨轉折、不記錄起雨時間，也不發送降雨通知（先前會把一場正在下的雨當成「即將降雨」）。
  * 環境部的空氣品質請求只在座標解析到臺灣時才送出；在國外查天氣不再多打一個千筆測站的請求。
  * 空氣品質量表遇到沒有翻譯的語言（`en-GB`、`ja-JP` 等）改為回退到 `en-US`，不再回空而讓卡片消失。
  * 警特報的建議動作判斷不再把「特別留意」「個別」「分別」的「別」當成「不要」；輸出的列舉只用 schema 有的值，不再輸出 `WATCH`、`EMERGENCY`（`significance`）與 `ASSESS`（動作）。

### 🔄 Other Changes
  * `npm test` 先建置再執行 `node --test`；新增針對模組參數替換、Surge API 包裝、儲存鍵、打包產物與 workflow 設定的測試。
  * 新增 `NOTICE`，說明本專案衍生自上游並經過修改；保留 Apache-2.0 與原作者署名。
