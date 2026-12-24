// polyfill 必須最先載入：flatbuffers 在建構時就會 new TextEncoder / TextDecoder。
import "./lib/polyfill.loon.mjs";
import { runRequest } from "./lib/entry.mjs";

runRequest(typeof $request === "undefined" ? undefined : $request);
