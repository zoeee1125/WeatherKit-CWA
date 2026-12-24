// polyfill 必須最先載入：flatbuffers 在建構時就會 new TextEncoder / TextDecoder。
import "./lib/polyfill.loon.mjs";
import { runResponse } from "./lib/entry.mjs";

runResponse(typeof $request === "undefined" ? undefined : $request, typeof $response === "undefined" ? undefined : $response);
