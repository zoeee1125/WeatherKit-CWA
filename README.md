# 🌤 WeatherKit-CWA

把 iOS / iPadOS / macOS 內建「天氣」的資料來源切換到臺灣中央氣象署（CWA），空氣品質則使用環境部資料。支援 [Surge](https://nssurge.com/)（模組）與 Loon（插件，需要 3.5.1 (983) 以上）。

本專案衍生自 [NSRingo/WeatherKit](https://github.com/NSRingo/WeatherKit)，已大幅修改。授權與署名見 [授權](#授權)。

## 資料源

| 內容 | 來源 | 需要的授權碼 |
| --- | --- | --- |
| 目前天氣、逐時與每日預報、天氣警特報、未來一小時降水 | 中央氣象署（CWA） | `CWA_Token`，於 <https://opendata.cwa.gov.tw/> 取得 |
| 空氣品質 | 環境部 | `MOENV_Token`，於 <https://data.moenv.gov.tw/api_term> 取得 |

中央氣象署的項目固定啟用；不想替換某一項時，從 `DataSets` 移除即可。空氣品質可用 `AirQuality_Provider` 改選 `WeatherKit`，保留 Apple 原始資料。

## 快速開始

1. 在 Surge 啟用 HTTPS 解密（MITM）並信任 Surge 憑證；模組會把 `weatherkit.apple.com` 加入 MITM 主機名稱。
2. 從 v3.x 升級的人：**先在 Surge 刪除舊模組**。舊模組會自動抓到新版腳本，但舊參數名稱已失效，授權碼會變成空值，天氣只顯示 Apple 原始資料且沒有任何提示。

   在 Surge → 模組 → 新增，貼上訂閱網址：

   ```text
   https://github.com/zoeee1125/WeatherKit-CWA/releases/latest/download/WeatherKit-CWA.sgmodule
   ```

3. 在模組參數填入 `CWA_Token`；要使用環境部空氣品質時再填 `MOENV_Token`。

訂閱一次即可，之後發布新版本時 Surge 會自動更新。完整說明、資料集對應與已知限制見 [docs/cwa-provider.md](docs/cwa-provider.md)。

### Loon

1. 在 Loon 啟用 MitM 並信任 Loon 的憑證；插件會把 `weatherkit.apple.com` 加入 MitM 主機名稱。
2. 在 Loon 新增插件，網址：

   ```text
   https://github.com/zoeee1125/WeatherKit-CWA/releases/latest/download/WeatherKit-CWA.plugin
   ```

3. 在插件參數填入 `CWA_Token`；要使用環境部空氣品質時再填 `MOENV_Token`。

Loon 的參數與 Surge 同名；Loon 沒有多選控制項，所以 `DataSets` 改成六個開關（`DataSets_airQuality` 等，預設全開），國家代碼的「不覆寫」選項叫 `None`。與 Surge 的完整差異、每個選擇依據的 Loon 文件，以及文件沒寫而尚未在真機驗證的事項，見 [docs/loon.md](docs/loon.md)。

## 模組參數

設定只來自模組參數（`#!arguments`）的預設值與你在 Surge 內修改的值，沒有其他來源。Loon 的插件參數（`[Argument]`）由同一份定義（`config/params.mjs`）產生，名稱相同，見 [docs/loon.md](docs/loon.md)。

| 參數 | 預設 | 說明 |
| --- | --- | --- |
| `CWA_Token` | 空 | 中央氣象署授權碼 |
| `MOENV_Token` | 空 | 環境部 API key |
| `RainAlert_Mode` | `Auto` | 降雨通知方式：`Auto`、`Weather`、`Cron` |
| `AirQuality_Provider` | `Environment` | 空氣品質的資料源：`WeatherKit` 或 `Environment` |
| `AirQuality_CountryOverride` | `TW` | 查詢臺灣座標時改寫送給 Apple 的國家代碼：`TW`、空（不改寫）、`CN`、`JP`、`US`、`HK` |
| `DataSets` | 六個資料集全選 | 要處理的資料集，以 `\|` 分隔（見下） |
| `LogLevel` | `WARN` | `OFF`、`ERROR`、`WARN`、`INFO`、`DEBUG`、`ALL` |

填寫時的限制：

- `DataSets` 以 `|` 分隔，例如 `airQuality|currentWeather|forecastDaily`；可選項目為 `airQuality`、`currentWeather`、`forecastDaily`、`forecastHourly`、`forecastNextHour`、`weatherAlerts`。未選的資料集原樣放行。
- 授權碼與其他值**不可含逗號、`&`、`=` 或雙引號**。Surge 以逗號分隔參數，腳本參數則以 `&` 與 `=` 組成，手冊沒有規定跳脫方式。CWA 授權碼的格式（`CWA-` 加英數字與連字號）不含這些字元；環境部 API key 請自行確認。
- 授權碼不會出現在日誌中；網址裡的授權碼一律遮罩。

## 降雨通知

「未來一小時降水強度」通知由天氣 App 自己發出：模組把中央氣象署的雨量換成 Apple 的逐分鐘結構，系統便有起雨時間可以排定通知。前提是該城市在關注列表中並已開啟通知；`RainAlert_Mode` 可切換原生優先（`Auto`，預設）、只用原生（`Weather`）或只用排程（`Cron`）。詳見 [docs/cwa-provider.md](docs/cwa-provider.md)。

## 天氣警特報

Apple 對臺灣不回 `weatherAlerts` 資料槽，模組會自行組出完整集合補上，內容取自中央氣象署的警特報（`W-C0033-*`、`W-C0034-001`）。只有真的有生效中的警報時才會出現，沒有警報時與 Apple 原樣一致。

## 遙測封鎖規則

模組的 `[Rule]` 區段有三條規則，以 `REJECT-DROP` 封鎖下列 Apple 主機，不影響天氣資料本身：

| 規則 | 主機 |
| --- | --- |
| `DOMAIN` | `weather-analytics-events.apple.com` |
| `DOMAIN-SUFFIX`（含 `extended-matching`） | `tthr.apple.com` |
| `DOMAIN`（含 `extended-matching`） | `tether.edge.apple` |

這三條沿用上游模組的設定，只針對上表的主機名稱。如果你不想封鎖，請在 Surge 內編輯或停用這幾條規則。Surge 手冊沒有說明 `REJECT-DROP` 的確切行為，這裡也不做額外保證。

Loon 插件的 `[Rule]` 有同樣三條（Loon 沒有 `extended-matching`，所以沒有這個選項），另外多兩條 QUIC 拒絕，讓天氣 App 改走 TCP，MitM 才處理得到：

```text
AND,((PROTOCOL,QUIC),(DOMAIN,weatherkit.apple.com)),REJECT-NO-DROP
AND,((PROTOCOL,QUIC),(OR,((IP-ASN,714,no-resolve),(IP-ASN,6185,no-resolve)))),REJECT-NO-DROP
```

> **注意：** 第二條會擋下往 Apple 網段（AS714、AS6185）、且 Loon 只看得到 IP 的所有 QUIC，**不只天氣**，其他 Apple 服務也會受影響，通常會改走 TCP。需要它是因為 Loon 有時讀不到 QUIC 的網域，第一條就不會命中，天氣用一段時間後不再被插件處理。不能接受時可在 Loon 停用這條。

用 `-NO-DROP` 是因為 `Policy.md` 寫普通的拒絕策略反覆命中後可能被自動改成靜默丟棄。實測內容、推論與涵蓋不到的情況見 [docs/loon.md](docs/loon.md#規則)。

## 建置

需要 Node.js 22.15 或更新版本。

```bash
npm ci
npm test       # 先建置，再執行 node --test tests/*.test.mjs
npm run build  # 產生 dist/ 下的檔案（見下表）
```

| 平台 | 檔案 |
| --- | --- |
| Surge | `WeatherKit-CWA.sgmodule`、`request.bundle.js`、`response.bundle.js`、`notify.bundle.js` |
| Loon | `WeatherKit-CWA.plugin`、`loon.request.bundle.js`、`loon.response.bundle.js`、`loon.notify.bundle.js` |

兩個平台的 bundle 由同一份原始碼建置；Loon 的 bundle 在建置時換入 Loon 的平台轉接層（`src/lib/loon.mjs`、`src/lib/settings.loon.mjs`），並先載入缺少的 Web 全域的 polyfill（`src/lib/polyfill.loon.mjs`）。`tests/loon*.test.mjs` 在只有 Loon 文件所列全域的沙箱中執行建置好的 bundle。

推送 `vX.Y.Z` 標籤會觸發 GitHub Actions：以標籤寫入版本、測試，並把 `dist/*` 發布為最新的 Release。版本紀錄見 [CHANGELOG.md](CHANGELOG.md)。

## 授權

Apache-2.0，見 [LICENSE](LICENSE) 與 [NOTICE](NOTICE)。

本專案衍生自 <https://github.com/NSRingo/WeatherKit>，原作者包括 VirgilClyne、WordlessEcho、001ProMax、hhh2210，並已修改。
