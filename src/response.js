import { runResponse } from "./lib/entry.mjs";

runResponse(typeof $request === "undefined" ? undefined : $request, typeof $response === "undefined" ? undefined : $response);
