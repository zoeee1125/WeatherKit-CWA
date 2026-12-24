import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const directory = new URL("../.github/workflows/", import.meta.url);

/** 規格指定的 action 與 commit SHA。 */
const pins = {
    "actions/checkout": "3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1",
    "actions/setup-node": "8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0",
    "actions/upload-artifact": "cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2",
    "actions/download-artifact": "9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2",
    "softprops/action-gh-release": "b8fc24e13ab96efed5a0dd7ec0e96411a26065e3 # v3.1.0",
};

const read = name => readFile(new URL(name, directory), "utf8");

test("只保留 ci.yml 與 release.yml", async () => {
    assert.deepEqual((await readdir(directory)).sort(), ["ci.yml", "release.yml"]);
});

test("所有 action 都鎖定到指定的 commit SHA，並以註解標示版本", async () => {
    for (const name of ["ci.yml", "release.yml"]) {
        const text = await read(name);
        const uses = [...text.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)@(.*)$/gm)];
        assert.ok(uses.length > 0, name);
        for (const [, action, ref] of uses) {
            assert.ok(action in pins, `${name}: 未預期的 action ${action}`);
            assert.equal(ref.trim(), pins[action], `${name}: ${action}`);
        }
    }
});

test("CI：push main 與 pull request 觸發，npm ci 後 npm test，只有讀取權限", async () => {
    const text = await read("ci.yml");
    assert.match(text, /on:\s*\n\s+push:\s*\n\s+branches:\s*\n\s+- main\s*\n\s+pull_request:/);
    assert.match(text, /run: npm ci\b/);
    assert.match(text, /run: npm test\b/);
    assert.match(text, /^permissions:\s*\n\s+contents: read\s*$/m);
    assert.doesNotMatch(text, /contents:\s*write/);
});

test("Release：tag vX.Y.Z 觸發，以 tag 寫入版本、npm ci、npm test，上傳 dist/* 並 make_latest", async () => {
    const text = await read("release.yml");
    assert.match(text, /tags:\s*\n\s+- v\[0-9\]\+\.\[0-9\]\+\.\[0-9\]\+/);
    const order = ["run: npm ci", 'npm version --no-git-tag-version --allow-same-version "${TAG_NAME#v}"', "run: npm test", "uses: actions/upload-artifact@"].map(needle => text.indexOf(needle));
    assert.ok(order.every(index => index >= 0), String(order));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), "步驟順序");
    assert.match(text, /files: dist\/\*/);
    assert.match(text, /make_latest: "true"/);
    // tag 名稱只經由環境變數進入 shell。
    assert.doesNotMatch(text, /run:[^\n]*\$\{\{/);
});

test("Release：發布前檢查 Surge 與 Loon 的八個檔案都存在，且都在 dist/ 下（由 files: dist/* 發布）", async () => {
    const text = await read("release.yml");
    const check = text.slice(text.indexOf("name: Check release assets"), text.indexOf("name: Upload artifact"));
    assert.ok(check.length > 0 && text.indexOf("name: Check release assets") > text.indexOf("run: npm test"), "檢查步驟在測試之後");
    for (const file of ["WeatherKit-CWA.sgmodule", "request.bundle.js", "response.bundle.js", "notify.bundle.js", "WeatherKit-CWA.plugin", "loon.request.bundle.js", "loon.response.bundle.js", "loon.notify.bundle.js"]) {
        assert.ok(check.includes(file), file);
    }
    // 每個檔案都是 npm run build 的產物，而且 dist 整包上傳。
    assert.match(text, /path: \|\n\s+CHANGELOG\.md\n\s+dist\n/);
    assert.match(text, /files: dist\/\*/);
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    assert.match(pkg.scripts.build, /build-plugin\.mjs/);
});

test("Release：只有發布的 job 有 contents: write", async () => {
    // 註解不算設定。
    const text = (await read("release.yml")).replace(/^\s*#.*$/gm, "");
    assert.match(text, /^permissions:\s*\n\s+contents: read\s*$/m);
    const writes = [...text.matchAll(/contents:\s*write/g)];
    assert.equal(writes.length, 1);
    const releaseJob = text.slice(text.indexOf("\n  release:"));
    assert.match(releaseJob, /contents:\s*write/);
    assert.ok(text.indexOf("contents: write") > text.indexOf("\n  release:"));
});

test("不使用 sudo、Puppeteer 或未鎖版的 @main／@master／@v 標籤", async () => {
    for (const name of ["ci.yml", "release.yml"]) {
        const text = await read(name);
        assert.doesNotMatch(text, /sudo|puppeteer|apparmor/i, name);
        assert.doesNotMatch(text, /uses:\s*\S+@(main|master|v\d)/, name);
        assert.doesNotMatch(text, /node-version:\s*['"]?latest/, name);
    }
});
