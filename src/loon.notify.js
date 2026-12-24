// polyfill 必須最先載入：QPESUMS 換算位元組偏移會用到 TextEncoder。
import "./lib/polyfill.loon.mjs";
import { runNotify } from "./lib/entry.mjs";

runNotify();
