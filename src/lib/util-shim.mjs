/**
 * `@nsnanocat/flatbuffer-root` 從 `@nsnanocat/util` 只用到 `Console`。rollup.config.mjs（與測試的
 * tests/helpers/surge.mjs）把 `@nsnanocat/util` 解析到這個檔案，讓它的日誌也走我們的 Console
 * （redact 與 LogLevel），bundle 也不會帶進 util 的其他部分。若 flatbuffer-root 之後改用 util 的
 * 其他匯出，這裡缺匯出會讓建置失敗，必須重新評估。
 */
export { Console } from "./surge.mjs";
