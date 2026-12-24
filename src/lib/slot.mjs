/**
 * 資料槽的執行工具：資料隔離。
 * Helpers for running one data slot: data isolation.
 */

/**
 * 深層複製解碼後的資料（純物件、陣列、型別陣列與原始值）。
 * 資料槽處理函式會就地修改傳入的物件；給它們複本，失敗時 Apple 的原值才不會被改到一半。
 * Deep-copy decoded data (plain objects, arrays, typed arrays and primitives). Slot handlers modify
 * what they are given in place, so they get a copy and Apple's value survives a failure untouched.
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function cloneData(value) {
    if (Array.isArray(value)) return /** @type {any} */ (value.map(cloneData));
    if (ArrayBuffer.isView(value)) return /** @type {any} */ (value.slice());
    if (value !== null && typeof value === "object") return /** @type {any} */ (Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneData(item)])));
    return value;
}
