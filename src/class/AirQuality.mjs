import { Console, httpRequest, UPSTREAM_TIMEOUT_SECONDS } from "../lib/surge.mjs";
import AirQualityScale from "./AirQualityScale.mjs";

/**
 * 空氣品質資料來源。
 * Air-quality data provider.
 *
 * 資料來自環境部環境資料開放平臺 `AQX_P_432`（空氣品質指標 AQI），
 * 需要會員 API key。以最近測站對應請求座標。
 * Data comes from Taiwan MOENV dataset `AQX_P_432`, which requires a member API key.
 * The nearest station is matched to the requested coordinates.
 */
export default class AirQuality {
    static Name = "AirQuality";
    static Version = "1.0.0";
    static Author = "VirgilClyne";

    static Endpoint = "https://data.moenv.gov.tw/api/v2/aqx_p_432";

    /** 每小時歷史資料（`AQX_P_488`），用來和昨天同一小時比較。 / Hourly history, for the day-over-day trend. */
    static HistoryEndpoint = "https://data.moenv.gov.tw/api/v2/aqx_p_488";

    /** 使用的標準名稱 / Scale identifier（含修訂版號，供 App 快取破版用）。 */
    static Scale = AirQualityScale.RequestName;

    /** 空氣品質有效期（秒）；測站每小時更新。 / Validity window in seconds; stations update hourly. */
    static ExpirationInterval = 60 * 60;

    /** 最近測站的最大距離（公里）。 / Maximum distance to the nearest station in km. */
    static MaximumStationDistance = 80;

    /**
     * 缺值代碼。
     * Missing-value sentinels.
     */
    static #MissingValues = new Set(["", "-", "X", "x", "N/A", "NA", "null", "undefined"]);

    /**
     * 建立空氣品質資料來源。
     * Create the air-quality provider.
     * @param {ReturnType<typeof import("../function/parseWeatherKitURL.mjs").default>} parameters WeatherKit 請求參數 / WeatherKit request parameters.
     * @param {string} token 環境部 API key / MOENV API key.
     * @param {{useFixture?: boolean}} [options] 選項 / Options.
     */
    constructor(parameters, token, options = {}) {
        Console.log(`🟧 ${AirQuality.Name} v${AirQuality.Version}`);
        this.token = String(token ?? "").trim();
        this.latitude = Number(parameters?.latitude);
        this.longitude = Number(parameters?.longitude);
        this.country = parameters?.country;
        this.weatherKitLanguage = String(parameters?.weatherKitLanguage ?? parameters?.language ?? "").trim() || "zh-TW";
        this.useFixture = options.useFixture === true;
    }

    /**
     * 是否有 API key 與可用的座標。
     * Whether the provider has an API key and usable coordinates.
     * @returns {boolean}
     */
    get available() {
        return (this.useFixture || Boolean(this.token)) && Number.isFinite(this.latitude) && Number.isFinite(this.longitude);
    }

    /**
     * 顯示用資料來源名稱。
     * Display provider name.
     * @returns {string}
     */
    get providerName() {
        return "環境部";
    }

    /**
     * 距離（公里）。Great-circle distance in kilometres.
     * @param {number} latitude1 起點緯度 / Start latitude.
     * @param {number} longitude1 起點經度 / Start longitude.
     * @param {number} latitude2 終點緯度 / End latitude.
     * @param {number} longitude2 終點經度 / End longitude.
     * @returns {number}
     */
    static Distance(latitude1, longitude1, latitude2, longitude2) {
        const radius = 6371.0088;
        const toRadians = degrees => (degrees * Math.PI) / 180;
        const deltaLatitude = toRadians(latitude2 - latitude1);
        const deltaLongitude = toRadians(longitude2 - longitude1);
        const a = Math.sin(deltaLatitude / 2) ** 2 + Math.cos(toRadians(latitude1)) * Math.cos(toRadians(latitude2)) * Math.sin(deltaLongitude / 2) ** 2;
        return radius * 2 * Math.asin(Math.sqrt(a));
    }

    /**
     * 解析數值；缺值代碼視為無資料。
     * Parse a numeric value, treating sentinel codes as absent.
     * @param {unknown} value 原始值 / Raw value.
     * @returns {number | undefined}
     */
    static ToNumber(value) {
        const text = String(value ?? "").trim();
        if (AirQuality.#MissingValues.has(text)) return undefined;
        const numeric = Number.parseFloat(text);
        return Number.isFinite(numeric) ? numeric : undefined;
    }

    /**
     * 解析 AQI 或濃度；缺值代碼與負值（-99 之類的缺值碼）都視為無效。
     * Parse an AQI or a concentration; missing-value codes and negative values are invalid.
     * @param {unknown} value 原始值 / Raw value.
     * @returns {number | undefined}
     */
    static ToAmount(value) {
        const numeric = AirQuality.ToNumber(value);
        return numeric !== undefined && numeric >= 0 ? numeric : undefined;
    }

    /**
     * 解析環境部時間字串（`YYYY/MM/DD HH:mm:ss`，UTC+8）。
     * Parse a MOENV timestamp (`YYYY/MM/DD HH:mm:ss`, UTC+8).
     * @param {unknown} value 時間字串 / Timestamp.
     * @returns {number | undefined} Unix 秒 / Unix seconds.
     */
    static ToUnixSeconds(value) {
        const text = String(value ?? "").trim();
        if (!text) return undefined;
        const normalized = text.replace(/\//g, "-").replace(" ", "T");
        const time = new Date(`${normalized}+08:00`).getTime();
        return Number.isNaN(time) ? undefined : Math.trunc(time / 1000);
    }

    /**
     * 依 AQI 數值取得等級編號（1–6）。
     * Map an AQI value to its category number (1–6).
     * @param {number | undefined} aqi AQI 數值 / AQI value.
     * @returns {number | undefined}
     */
    static CategoryNumber(aqi) {
        if (aqi === undefined) return undefined;
        switch (true) {
            case aqi <= 50:
                return 1;
            case aqi <= 100:
                return 2;
            case aqi <= 150:
                return 3;
            case aqi <= 200:
                return 4;
            case aqi <= 300:
                return 5;
            default:
                return 6;
        }
    }

    /**
     * 由最近測站產生 WeatherKit `airQuality` 片段。
     * Build a WeatherKit `airQuality` fragment from the nearest station.
     * @returns {Promise<object | undefined>}
     */
    async Current() {
        Console.info("☑️ AirQuality.Current");
        if (!this.available) {
            Console.info("✅ AirQuality.Current", "Unavailable");
            return;
        }
        // 兩個請求並行，歷史資料不增加等待時間的上限。 / Run both at once so the history adds no extra wait budget.
        const [record, history] = this.useFixture ? [AirQuality.#Fixture(), []] : await Promise.all([this.#Nearest(), this.#History()]);
        if (!record) {
            Console.info("✅ AirQuality.Current", "No nearby station");
            return;
        }
        const aqi = AirQuality.ToAmount(record.aqi);
        const pollutants = AirQuality.#Pollutants(record);
        Console.info("✅ AirQuality.Current", `${record.sitename}(${record.siteid})`, `AQI: ${aqi ?? "n/a"}`, `distance: ${record.distance?.toFixed?.(1) ?? "n/a"} km`);
        return {
            metadata: this.#Metadata({
                attributionUrl: "https://data.moenv.gov.tw/",
                reportedTime: AirQuality.ToUnixSeconds(record.publishtime),
                sourceType: "STATION",
            }),
            scale: AirQuality.Scale,
            ...(aqi === undefined ? {} : { index: aqi, categoryIndex: AirQuality.CategoryNumber(aqi) }),
            pollutants,
            ...(record.pollutant ? { primaryPollutant: AirQuality.#PollutantType(record.pollutant) } : {}),
            previousDayComparison: AirQuality.#Trend(record, history),
            isSignificant: false,
        };
    }

    /**
     * 建立氣象資料中繼資料。
     * Build WeatherKit metadata.
     * @param {{attributionUrl?: string, reportedTime?: number, sourceType?: string}} [options] 選項 / Options.
     * @returns {object}
     */
    #Metadata({ attributionUrl, reportedTime, sourceType = "STATION" } = {}) {
        const timeStamp = Math.trunc(Date.now() / 1000);
        return {
            attributionUrl,
            expireTime: (reportedTime ?? timeStamp) + AirQuality.ExpirationInterval,
            language: "zh-TW",
            latitude: this.latitude,
            longitude: this.longitude,
            providerName: this.providerName,
            readTime: timeStamp,
            reportedTime: reportedTime ?? timeStamp,
            temporarilyUnavailable: false,
            sourceType,
        };
    }

    /**
     * 和昨天同一測站、同一小時比較 AQI 等級；找不到就回 `UNKNOWN`。
     * Compare the AQI level with the same station 24 hours earlier; `UNKNOWN` when there is no match.
     * @param {object} record 目前的測站紀錄 / Current station record.
     * @param {Array<object>} history 歷史紀錄 / History rows.
     * @returns {"BETTER" | "SAME" | "WORSE" | "UNKNOWN"}
     */
    static #Trend(record, history) {
        const hour = value => Math.floor(AirQuality.ToUnixSeconds(value) / 3600);
        const target = hour(record.publishtime) - 24;
        const previous = history.find(row => String(row?.siteid) === String(record.siteid) && hour(row?.datacreationdate) === target);
        const now = AirQuality.CategoryNumber(AirQuality.ToAmount(record.aqi));
        const before = AirQuality.CategoryNumber(AirQuality.ToAmount(previous?.aqi));
        Console.info("AirQuality.#Trend", `rows: ${history.length}`, `level: ${before ?? "n/a"} -> ${now ?? "n/a"}`);
        if (now === undefined || before === undefined) return "UNKNOWN";
        if (now === before) return "SAME";
        return now < before ? "BETTER" : "WORSE";
    }

    /**
     * 取得昨天這個時段的全部測站紀錄。測站最多晚幾個小時發布，所以往前多抓幾個小時。
     * Fetch every station's rows around this time yesterday, with slack for late publications.
     * @returns {Promise<Array<object>>}
     */
    async #History() {
        // 環境部的時間是臺灣時間（UTC+8）。 / MOENV timestamps are Taiwan time.
        const local = hoursAgo => new Date(Date.now() + (8 - hoursAgo) * 3600 * 1000).toISOString().slice(0, 13).replace("T", " ") + ":00:00";
        return this.#Query(AirQuality.HistoryEndpoint, {
            fields: "siteid,aqi,datacreationdate",
            filters: `datacreationdate,GR,${local(27)}|datacreationdate,LE,${local(23)}`,
        });
    }

    /**
     * 取得最近測站的原始紀錄。
     * Fetch the nearest station record.
     * @returns {Promise<object | undefined>}
     */
    async #Nearest() {
        const records = await this.#Fetch();
        if (!records.length) return;
        let nearest;
        for (const record of records) {
            // 沒有有效 AQI 的測站（維護中、缺值碼、負值）不能代表這個地點，改選下一個最近的。
            // A station without a valid AQI (under maintenance, sentinel, negative) cannot represent
            // the location; fall through to the next nearest one.
            if (AirQuality.ToAmount(record?.aqi) === undefined) continue;
            const latitude = AirQuality.ToNumber(record.latitude);
            const longitude = AirQuality.ToNumber(record.longitude);
            if (latitude === undefined || longitude === undefined) continue;
            const distance = AirQuality.Distance(this.latitude, this.longitude, latitude, longitude);
            if (!nearest || distance < nearest.distance) nearest = { ...record, distance };
        }
        if (!nearest) return;
        if (nearest.distance > AirQuality.MaximumStationDistance) {
            Console.warn("AirQuality.#Nearest", `nearest station ${nearest.sitename} is ${nearest.distance.toFixed(1)} km away`);
            return;
        }
        return nearest;
    }

    /**
     * 取得所有測站的即時紀錄。
     * Fetch the live records of every station.
     * @returns {Promise<Array<object>>}
     */
    async #Fetch() {
        return this.#Query(AirQuality.Endpoint);
    }

    /**
     * 呼叫環境部 API；任何失敗都回空陣列。
     * Call the MOENV API; any failure yields an empty array.
     * @param {string} endpoint 資料集網址 / Dataset URL.
     * @param {Record<string, string>} [query] 額外查詢參數 / Extra query parameters.
     * @returns {Promise<Array<object>>}
     */
    async #Query(endpoint, query = {}) {
        if (!this.token) {
            Console.warn("AirQuality.#Query", "Missing API key");
            return [];
        }
        const url = new URL(endpoint);
        url.searchParams.set("api_key", this.token);
        url.searchParams.set("format", "json");
        url.searchParams.set("limit", "1000");
        for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
        Console.info("☑️ AirQuality.#Query", url.pathname);
        try {
            // 空白以 %20 傳送，不依賴伺服器把 + 解成空白。 / Send spaces as %20 rather than rely on "+" decoding.
            const response = await httpRequest({ url: url.toString().replace(/\+/g, "%20"), headers: { Accept: "application/json" }, timeout: UPSTREAM_TIMEOUT_SECONDS });
            const body = JSON.parse(response?.body ?? "[]");
            const records = Array.isArray(body) ? body : body?.records;
            if (!Array.isArray(records)) {
                Console.error("AirQuality.#Query", `unexpected payload: ${String(response?.body ?? "").slice(0, 200)}`);
                return [];
            }
            Console.info("✅ AirQuality.#Query", url.pathname, `records: ${records.length}`);
            return records;
        } catch (error) {
            Console.error(`AirQuality.#Query ${url.pathname}: ${error}`);
            return [];
        }
    }

    /**
     * 把環境部污染物欄位轉成 WeatherKit `pollutants`。
     * Convert MOENV pollutant fields into WeatherKit `pollutants`.
     * @param {object} record 測站紀錄 / Station record.
     * @returns {Array<{pollutantType: string, amount: number, units: string}>}
     */
    static #Pollutants(record) {
        // 環境部的單位：PM2.5、PM10 為 µg/m³；O3、NO2、SO2、NO、NOx 為 ppb；CO 為 ppm。
        // schema 的單位列舉只有 ppb 與 µg/m³，CO 因此乘上 1000 換算成 ppb（0.35 ppm = 350 ppb）。
        // MOENV units: PM2.5 and PM10 in µg/m³; O3, NO2, SO2, NO and NOx in ppb; CO in ppm. The
        // schema only has ppb and µg/m³, so CO is multiplied by 1000 to be expressed in ppb.
        const mapping = [
            ["PM2_5", "pm2.5", "MICROGRAMS_PER_CUBIC_METER", 1],
            ["PM10", "pm10", "MICROGRAMS_PER_CUBIC_METER", 1],
            ["OZONE", "o3", "PARTS_PER_BILLION", 1],
            ["NO2", "no2", "PARTS_PER_BILLION", 1],
            ["SO2", "so2", "PARTS_PER_BILLION", 1],
            ["CO", "co", "PARTS_PER_BILLION", 1000],
            ["NO", "no", "PARTS_PER_BILLION", 1],
            ["NOX", "nox", "PARTS_PER_BILLION", 1],
        ];
        const pollutants = [];
        for (const [pollutantType, key, units, factor] of mapping) {
            const reading = AirQuality.ToAmount(record[key]);
            if (reading === undefined) continue;
            // 先放大再四捨五入到小數 3 位，避免 0.35 * 1000 = 350.00000000000006 這類浮點誤差。
            // Round after scaling to dodge float noise such as 0.35 * 1000 = 350.00000000000006.
            const amount = factor === 1 ? reading : Math.round(reading * factor * 1000) / 1000;
            pollutants.push({ pollutantType, amount, units });
        }
        return pollutants;
    }

    /**
     * 主要污染物名稱轉 WeatherKit 列舉。
     * Map the primary pollutant label to a WeatherKit enum.
     * @param {unknown} pollutant 污染物名稱 / Pollutant label.
     * @returns {string | undefined}
     */
    static #PollutantType(pollutant) {
        switch (String(pollutant ?? "").trim()) {
            case "細懸浮微粒":
            case "PM2.5":
                return "PM2_5";
            case "懸浮微粒":
            case "PM10":
                return "PM10";
            case "臭氧":
            case "O3":
                return "OZONE";
            case "二氧化氮":
            case "NO2":
                return "NO2";
            case "二氧化硫":
            case "SO2":
                return "SO2";
            case "一氧化碳":
            case "CO":
                return "CO";
            default:
                return undefined;
        }
    }

    /**
     * 第一階段的固定測試資料，用來驗證 App 是否願意渲染空氣品質。
     * Stage-one fixture used to verify that the app renders air quality at all.
     * @returns {object}
     */
    static #Fixture() {
        return {
            sitename: "測試站",
            siteid: "fixture",
            county: "臺北市",
            aqi: "72",
            pollutant: "細懸浮微粒",
            status: "普通",
            so2: "1.6",
            co: "0.35",
            o3: "58",
            o3_8hr: "23",
            pm10: "35",
            "pm2.5": "20",
            no2: "7",
            nox: "8.2",
            no: "1.2",
            wind_speed: "2.7",
            wind_direc: "252",
            publishtime: new Date(Math.trunc(Date.now() / 3600) * 3600 * 1000 + 8 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19),
            longitude: "121.5654",
            latitude: "25.0330",
            distance: 0,
        };
    }
}
