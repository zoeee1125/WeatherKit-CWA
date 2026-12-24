# Loon 插件

`WeatherKit-CWA.plugin` 與 Surge 模組使用同一份參數定義（`config/params.mjs`）、同一份原始碼，行為一致。這份文件說明 Loon 版和 Surge 版的差異、每個選擇依據 Loon 文件的哪一段，以及文件沒有寫、需要在真機上驗證的地方。

引用的 Loon 文件（<https://loon0x00.github.io/docs/>）檔名：`Plugin.md`、`Script.md`、`Script_script_v2.md`、`Script_script_api.md`、`MitM.md`、`Policy.md`、`Rule*.md`。

## 安裝

1. Loon 版本需要 3.5.1 (983) 以上（新版 Script 語法的最低版本，`Script_script_v2.md` 開頭；插件以 `#!loon_version = 3.5.1(983)` 宣告）。
2. 啟用 MitM 並信任 Loon 的憑證。插件的 `[Mitm]` 會把 `weatherkit.apple.com` 加入解密名單（`MitM.md`、`Plugin.md` 範例）。
3. 在 Loon 新增插件，網址：

   ```text
   https://github.com/zoeee1125/WeatherKit-CWA/releases/latest/download/WeatherKit-CWA.plugin
   ```

4. 在插件的參數頁填入 `CWA_Token`；要用環境部空氣品質時再填 `MOENV_Token`。

## 參數

名稱與 Surge 的模組參數相同，只有 `DataSets` 不同。

| Loon 參數 | 控制項 | 預設 | 說明 |
| --- | --- | --- | --- |
| `CWA_Token` | `input` | 空（`$argument` 欄位為 `null`） | 中央氣象署授權碼 |
| `MOENV_Token` | `input` | 空 | 環境部 API key |
| `RainAlert_Mode` | `select` | `Auto` | `Auto`、`Weather`、`Cron` |
| `AirQuality_Provider` | `select` | `Environment` | `Environment`、`WeatherKit` |
| `AirQuality_CountryOverride` | `select` | `TW` | `TW`、`None`（不覆寫）、`CN`、`JP`、`US`、`HK` |
| `DataSets_airQuality`、`DataSets_currentWeather`、`DataSets_forecastDaily`、`DataSets_forecastHourly`、`DataSets_forecastNextHour`、`DataSets_weatherAlerts` | `switch` | 全部開 | 關閉的資料集原樣放行 |
| `LogLevel` | `select` | `WARN` | `OFF`、`ERROR`、`WARN`、`INFO`、`DEBUG`、`ALL` |

為什麼和 Surge 不同：

- **`DataSets` 展開成六個開關。** `Plugin.md「[Argument]」` 只列出 `input`、`select`、`switch` 三種控制項，沒有多選。
- **預設值排第一。** `select` 的第一個候選值就是預設值（`Plugin.md`），所以 `LogLevel` 的候選值順序是 `WARN` 在前。
- **`AirQuality_CountryOverride` 的「不覆寫」叫 `None`。** Surge 用空字串表示不覆寫；Loon 文件沒有說明空字串能不能當候選值，所以改用非空的 `None`，腳本執行時再換回空字串（對應寫在 `config/loon.mjs` 的 `LOON_EMPTY_OPTION`；`config/params.mjs` 不動，因為它會被打包進 Surge 的腳本）。
- **選項說明寫在 `desc`。** `select` 只有候選值、沒有說明文字（`Plugin.md`）。
- **不新增資料源選擇器。** 天氣、警特報、未來一小時降水固定使用中央氣象署，與 Surge 一致。
- **授權碼欄位沒有預設值。** `Plugin.md` 寫 `input` 的預設值可省略，`Script_script_v2.md「插件對象參數」` 寫沒有實際值的 `input` 傳給腳本時是 `null`。腳本把 `null` 當成空字串。

腳本拿到的 `$argument` 是物件（`Script_script_v2.md「$argument 參數」`）：每條 `[Script]` 都以 `{${CWA_Token}, ${MOENV_Token}, …}` 傳入全部參數，值保留宣告的型別（開關是布林）。

## 規則

```text
DOMAIN,weather-analytics-events.apple.com,REJECT-DROP
DOMAIN-SUFFIX,tthr.apple.com,REJECT-DROP
DOMAIN,tether.edge.apple,REJECT-DROP
AND,((PROTOCOL,QUIC),(DOMAIN,weatherkit.apple.com)),REJECT-NO-DROP
AND,((PROTOCOL,QUIC),(OR,((IP-ASN,714,no-resolve),(IP-ASN,6185,no-resolve)))),REJECT-NO-DROP
```

- 前三條與 Surge 模組相同。Surge 版的 `extended-matching` 是 Surge 專有的寫法，Loon 文件沒有對應項目，所以拿掉；`DOMAIN-SUFFIX` 本來就涵蓋子網域（`Rule_domain_rule.md`）。`REJECT-DROP` 見 `Policy.md「拒絕策略」`：靜默丟棄。
- 第四條只針對 `weatherkit.apple.com` 的 QUIC：`MitM.md` 沒有說明 Loon 的 MitM 是否攔截 HTTP/3，Surge 模組則依賴 Surge 預設封鎖 QUIC（見 CHANGELOG v4.0.0），所以 Loon 需要自己擋。用 `REJECT-NO-DROP` 而不是 `REJECT-DROP` 或 `REJECT`：`Policy.md` 寫 QUIC 的 `REJECT` 會對可回包的 IPv4 首包回 ICMP 連接埠不可達，App 能立刻改走 TCP，不必等逾時；但同一份文件也寫普通的 `REJECT` 反覆命中後可能被自動降級成 `REJECT-DROP`（靜默丟棄），`-NO-DROP` 版本則維持拒絕行為。文件沒有說明 IPv6 的 QUIC 是否有快速失敗的機制。協定規則與邏輯規則的最低版本是 Loon 3.1.7（`Rule_protocol_rule.md`、`Rule_logic_rule.md`）。
- 第五條擋下往 Apple 兩個 ASN（714、6185）的 QUIC，補第四條的缺口（v4.1.1）。
  - **實測**（Loon 3.5.5 (1037)、iOS 27.0、行動網路、TUN Only）：只有前四條時，重開 Loon 後第一次更新天氣正常，之後就看不到天氣請求經過插件。同時段有大量 QUIC 直連 `17.253.116.x`，Loon 紀錄寫「QUIC Initial SNI inspect found no ClientHello, fail open.」，連線只有 IP、沒有網域，所以第四條不會命中。加入第五條後（未重開 Loon）這些 QUIC 被擋，天氣請求改走 TCP，腳本恢復執行。
  - **推論**：天氣請求先前走了這些 QUIC 連線而繞過 MitM。內容加密，無法直接確認。
  - **副作用：這條會擋下所有往這兩個 ASN、且只有 IP 的 QUIC，不只天氣。** 其他 Apple 服務也會受影響，通常會改走 TCP；沒有逐一測試。不能接受時，請在 Loon 停用這條規則，代價是天氣可能再次不被處理。
  - **涵蓋不到的情況**：`no-resolve` 只比對目標已經是 IP 的連線（`Rule_ip_rule.md`）。另外 2026-12-24 從臺灣查詢，`weatherkit.apple.com` 解析到 Akamai（AS20940），不在這兩個 ASN 內；若天氣以 QUIC 連到 Akamai 且讀不到 SNI，第四、五條都不會命中。
  - Surge 模組沒有這條：這個問題沒有在 Surge 測過。
- 插件規則只能使用 `DIRECT`、`REJECT` 系列與 `PROXY`（`Plugin.md「插件規則可用策略」`）。

## 腳本

六條 `[Script]` 與 Surge 模組一一對應，網址比對的正規表示式逐字相同（`tests/loonPlugin.test.mjs` 比對）。

| 腳本 | 逾時（秒） | Body |
| --- | --- | --- |
| availability response | 10 | `requires_body=true`（JSON 字串） |
| airQualityScale request | 10 | 不讀 body |
| weatherAlerts request | 20 | 不讀 body |
| v2 weather request | 10 | 不讀 body |
| v2 weather response | 20 | `requires_body=true`、`binary_body_mode=true`（FlatBuffer 需要 `Uint8Array`） |
| rainAlert cron | 30 | 沒有 HTTP body |

- `timeout` 的單位是秒，Request／Response 預設 20、其他類型預設 300（`Script_script_v2.md「支援字段」`）。腳本內每個資料槽的截止時間是 10 秒（`SLOT_DEADLINE_SECONDS`），必須小於腳本逾時；有截止時間的兩條（weatherAlerts request、v2 weather response）逾時都是 20 秒，測試會檢查。
- 每條 Response Script 都必須有 URL Guard（`Script_script_v2.md「Response URL Guard」`）：條件就是 `${url} ~= /…/`。
- 同一個請求最多選擇一條 Request Script、一條 Response Script（`Script_script_v2.md「HTTP 第一條命中」`）；六條的網址互不重疊。
- `binary_body_mode` 只決定 Body 用 `Uint8Array`，不會自動開啟 `requires_body`（同上「支援字段」），所以兩個都寫。

## 平台差異與處理

| 差異 | Loon 文件 | 處理 |
| --- | --- | --- |
| `$httpClient` 逾時單位 | `timeout` 毫秒、預設 5000（`Script_script_api.md §7.2`）；Surge 是秒 | 呼叫端一律以秒為單位，Loon 轉接層（`src/lib/loon.mjs`）換成毫秒 |
| TLS 驗證 | `insecure` 預設 `true`，即允許不受信任的憑證（§7.2） | 明確送 `insecure: false`；請求帶有授權碼 |
| 二進位回應 | 寫了 `binary-mode`，或內容不是合法 UTF-8 時 data 是 `Uint8Array`，其餘是字串（§7.3） | 一律送 `binary-mode: true` 自己解碼。QPESUMS 的 Range 區段可能切在多位元組字元中間，不強制的話同一個呼叫有時回字串、有時回 `Uint8Array` |
| `$notification.post` | `(title, subtitle, content, [attach], [delay])`，`attach` 是字串或 `{openUrl, mediaUrl, clipboard}`，`delay` 毫秒（§6.1） | 只轉換 `url` → `openUrl`；Surge 的 `sound`、`action`、`auto-dismiss` 文件沒有對應，捨棄 |
| 刪除儲存的鍵 | `write(undefined 或 null, key)` 刪除該鍵；`remove()` **清空所有腳本的資料**（§5.1、§5.3） | 用 `write(null, key)`，程式碼與測試都確保從不呼叫 `remove()` |
| `$done()` | HTTP 腳本呼叫 `$done()`（無參數）代表中斷請求（`Script.md`）；cron 以 `$done()` 結束（§11.1） | HTTP 腳本一律傳物件（失敗時 `{}`）；cron 沒有結果時呼叫無參數的 `$done()` |
| Request 直接回應 | `$done({response: {status, headers, body}})`（§11.4） | 形狀與 Surge 相同，不需轉換 |
| 修改回應 Body | Loon 會處理 `Content-Length`、`Transfer-Encoding`、`Content-Encoding`（§11.5） | 標頭原樣回傳，不自行修正長度 |
| 日誌 | 只列出 `console.log`，一次一個主要參數（§2.1、§12） | `Console` 只呼叫 `console.log` 一次、先遮蔽授權碼；測試的沙箱中 `console` 只有 `log` |
| 計時器 | 有 `setTimeout`、`setInterval`；「沒有可靠的 `clearTimeout`」（§2.2、§2.3） | 資料槽截止時間用 `setTimeout`，清除計時器前先判斷 `typeof clearTimeout` |
| Web 全域 | 文件沒有承諾 `URL`、`URLSearchParams`、`TextEncoder`、`TextDecoder`（§12 的公開 API 清單沒有它們）；沒有 `engine=webview` | Loon 的 bundle 載入時，這四個全域缺少才補（`src/lib/polyfill.loon.mjs`），已有原生實作不覆蓋 |
| 參數型別 | `$argument` 是物件，開關是布林、沒填的 `input` 是 `null`（`Script_script_v2.md`） | `src/lib/settings.loon.mjs`，與 Surge 的解析結果逐項比對 |
| 排程喚醒 | Surge 的 `wake-system=true` | Loon 文件沒有對應項目，不使用；排程是否在背景執行取決於 Loon |
| 腳本更新 | Surge 的 `script-update-interval=3600` | Loon 文件沒有寫遠端腳本的更新間隔，不使用 |

## polyfill 的範圍

只實作 bundle 和所用函式庫會呼叫的部分，序列化規則依 WHATWG 規格，`tests/loonPolyfill.test.mjs` 以 Node 的原生實作做差異比對。

- `TextEncoder.encode`、`TextDecoder.decode`：flatbuffers 在建構 `Builder` / `ByteBuffer` 時就會 `new` 它們，FlatBuffer 的字串（含中文）全靠它們轉換；QPESUMS 也用 `TextEncoder` 換算位元組偏移。
- `URLSearchParams`：`get`、`set`、`append`、`delete`、`has`、`getAll`、`toString`、迭代。
- `URL`：只接受絕對的 `http(s)`／`ws(s)`／`ftp` 網址（Loon 給的 `$request.url` 與本專案自己組的網址）。不支援 `base` 參數、非 ASCII 主機名稱（需要 punycode）、IPv6 的縮寫正規化；`hostname`、`port`、`protocol` 唯讀。

## 文件沒寫、需要在真機驗證的事項

下列項目都是「Loon 文件沒有說明」，除第 5 項註明的部分外，沒有在 Loon 真機上逐項驗證過：

1. **`input` 省略預設值的寫法。** 文件寫預設值可省略，沒有給完整範例；插件寫成 `CWA_Token = input,tag=…,desc=…`。若 Loon 無法解析這一行，整個插件的參數會載入失敗。
2. **`select` 的空字串候選值。** 因此改用 `None`。
3. **`tag=`、`desc=` 的引號與跳脫。** 文件沒有說明；產生器把文字裡的半形逗號與等號換成全形，並拒絕雙引號。
4. **參數名稱的字元限制。** 文件沒寫；只用英數字與底線。
5. **QUIC 規則。** ASN 規則（第五條）已在一台裝置上確認語法有效且會命中，見上方「規則」。仍未確認的是：網域規則（第四條）在 Loon 讀得到 SNI 時是否命中、IPv6 的 QUIC 能否快速失敗、其他 Apple 服務受到的影響。
6. **插件裡的遠端腳本能否用物件參數。** `Script_script_v2.md` 寫「Remote Script 作為插件內容解析並擁有插件參數作用域時可以使用」，沒有針對 `script("https://…")` 寫範例。
7. **`$response.body` 是否已解壓縮。** 文件沒有說明 Loon 傳給腳本的 Body 是否已處理 `Content-Encoding`。若傳進來的仍是 gzip，FlatBuffer 解析會失敗，腳本會放行 Apple 的原始回應（天氣不被替換，但也不會壞）。
8. **`$httpClient` 對 Range 與壓縮的處理。** 文件沒有說明；QPESUMS 的 Range 請求依賴伺服器回傳未壓縮的區段。
9. **`#!date` 與版本。** 插件資訊欄位沒有版本號，`#!date` 只放日期（文件範例的格式）；版本寫在腳本的啟動日誌，以及發行版的標籤。`#!system_version` 不設：文件沒寫它是否分系統，單一數字可能擋掉 macOS。
10. **通知。** 通知是否顯示還受系統通知權限與 Loon 的通知設定影響（§6.1）。
11. **JavaScript 引擎版本。** 文件沒寫支援的語法版本；bundle 使用 `#私有欄位`、`BigInt`、可選串接（與 Surge 版相同，未轉譯）。
12. **腳本能否透過 `$persistentStore` 跨腳本共用。** 降雨通知的位置由 request 腳本寫入、cron 腳本讀取；文件沒寫不同腳本是否共用儲存空間。
