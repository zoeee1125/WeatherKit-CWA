/**
 * src/lib/settings.mjs 解析 `$argument` 後得到的設定。每個欄位都一定存在：沒給的用 config/params.mjs 的預設值。
 * 模組參數名稱與這裡的路徑對應見 config/params.mjs。
 */
export interface Settings {
    /**
     * [資料集]（模組參數 `DataSets`，以 `|` 分隔）
     *
     * 選擇需要解析並處理的資料集；未選擇的資料槽始終保持原樣透傳，不作修改。空陣列表示全部原樣透傳。
     *
     * @defaultValue ["airQuality","currentWeather","forecastDaily","forecastHourly","forecastNextHour","weatherAlerts"]
     */
    DataSets: ('airQuality' | 'currentWeather' | 'forecastDaily' | 'forecastHourly' | 'forecastNextHour' | 'weatherAlerts')[];
    Weather: {
        /**
         * [天氣] 資料源（模組參數 `Weather_Provider`）
         *
         * - `'WeatherKit'` - WeatherKit（不替換）
         * - `'CWA'` - 中央氣象署（臺灣）
         *
         * @defaultValue "CWA"
         */
        Provider: 'WeatherKit' | 'CWA';
    };
    WeatherAlerts: {
        /**
         * [天氣警特報] 資料源（模組參數 `WeatherAlerts_Provider`）
         *
         * - `'WeatherKit'` - WeatherKit（不修改）
         * - `'CWA'` - 中央氣象署（臺灣）
         *
         * @defaultValue "CWA"
         */
        Provider: 'WeatherKit' | 'CWA';
    };
    NextHour: {
        /**
         * [未來一小時降水] 資料源（模組參數 `NextHour_Provider`）
         *
         * - `'WeatherKit'` - WeatherKit（不修改）
         * - `'CWA'` - 中央氣象署（臺灣）
         *
         * @defaultValue "CWA"
         */
        Provider: 'WeatherKit' | 'CWA';
    };
    RainAlert: {
        /**
         * [降雨通知] 通知方式（模組參數 `RainAlert_Mode`）
         *
         * - `'Auto'` - 天氣 App 原生優先，排程補送
         * - `'Weather'` - 只用天氣 App 原生通知
         * - `'Cron'` - 只用排程通知
         *
         * @defaultValue "Auto"
         */
        Mode: 'Auto' | 'Weather' | 'Cron';
    };
    AirQuality: {
        /**
         * [空氣品質] 資料源（模組參數 `AirQuality_Provider`）
         *
         * - `'WeatherKit'` - WeatherKit（不替換）
         * - `'Environment'` - 環境部（臺灣）
         *
         * @defaultValue "Environment"
         */
        Provider: 'WeatherKit' | 'Environment';
        /**
         * [空氣品質] 國家代碼覆寫（模組參數 `AirQuality_CountryOverride`）
         *
         * - `''` - 不覆寫（保持台灣）
         * - `'CN'` - 中國大陸（CN）
         * - `'JP'` - 日本（JP）
         * - `'US'` - 美國（US）
         * - `'HK'` - 香港（HK）
         *
         * @defaultValue ""
         */
        CountryOverride: '' | 'CN' | 'JP' | 'US' | 'HK';
        /**
         * 內部開關，不是模組參數，固定為 false。
         */
        UseFixture: boolean;
    };
    API: {
        CWA: {
            /**
             * [API] 中央氣象署授權碼（模組參數 `CWA_Token`，已去頭尾空白）
             *
             * @defaultValue ""
             */
            Token: string;
        };
        Environment: {
            /**
             * [API] 環境部 API key（模組參數 `MOENV_Token`，已去頭尾空白）
             *
             * @defaultValue ""
             */
            Token: string;
        };
    };
    /**
     * [除錯] 日誌等級（模組參數 `LogLevel`）
     *
     * @defaultValue "WARN"
     */
    LogLevel: 'OFF' | 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'ALL';
}
