import { runRequest } from "./lib/entry.mjs";

runRequest(typeof $request === "undefined" ? undefined : $request);
