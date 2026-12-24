import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const readJson = async path => JSON.parse(await readFile(new URL(path, root), "utf8"));
const readText = path => readFile(new URL(path, root), "utf8");

// 上游品牌名稱，用拼接避免這個測試檔自己出現在掃描結果裡。
const brand = new RegExp(["i", "ringo"].join(""), "i");

const trackedFiles = () => execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);

test("package.json 的版本與倉庫資訊", async () => {
    const pkg = await readJson("package.json");
    assert.equal(pkg.name, "weatherkit-cwa");
    assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
    assert.equal(pkg.homepage, "https://github.com/zoeee1125/WeatherKit-CWA");
    assert.equal(pkg.repository.url, "https://github.com/zoeee1125/WeatherKit-CWA.git");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.dependencies["@nsnanocat/util"], undefined);
});

test("package-lock.json 與 package.json 的版本一致", async () => {
    const pkg = await readJson("package.json");
    const lock = await readJson("package-lock.json");
    assert.equal(lock.version, pkg.version);
    assert.equal(lock.packages[""].version, pkg.version);
});

test("追蹤的檔名與內容都不含上游品牌名稱", async () => {
    for (const file of trackedFiles()) {
        assert.doesNotMatch(file, brand, file);
        const buffer = await readFile(new URL(file, root));
        if (buffer.includes(0)) continue; // 二進位檔（圖示）
        assert.doesNotMatch(buffer.toString("utf8"), brand, file);
    }
});

test("授權：保留 LICENSE、原作者署名與上游連結，NOTICE 說明已修改", async () => {
    const license = await readText("LICENSE");
    assert.match(license, /Apache License/);
    const notice = await readText("NOTICE");
    for (const name of ["VirgilClyne", "WordlessEcho", "001ProMax", "hhh2210"]) assert.match(notice, new RegExp(name), name);
    assert.match(notice, /https:\/\/github\.com\/NSRingo\/WeatherKit/);
    assert.match(notice, /modified/);
    const pkg = await readJson("package.json");
    assert.equal(pkg.contributors.length, 4);
});

test("README 有訂閱網址、三條遙測封鎖規則與全部模組參數", async () => {
    const readme = await readText("README.md");
    assert.ok(readme.includes("https://github.com/zoeee1125/WeatherKit-CWA/releases/latest/download/WeatherKit-CWA.sgmodule"));
    for (const host of ["weather-analytics-events.apple.com", "tthr.apple.com", "tether.edge.apple"]) assert.ok(readme.includes(host), host);
    const { params } = await import("../config/params.mjs");
    for (const { name } of params) assert.ok(readme.includes(`\`${name}\``), name);
});

test("CHANGELOG 從 v4.0.0 開始，之後的版本往上疊加", async () => {
    const versions = [...(await readText("CHANGELOG.md")).matchAll(/^## v(\d+\.\d+\.\d+)$/gm)].map(match => match[1]);
    assert.equal(versions.at(-1), "4.0.0");
});

test("GitHub Pages 使用的圖示仍在", async () => {
    const icon = await readFile(new URL("docs/assets/icon/v2/CWA.png", root));
    assert.ok(icon.length > 0);
    const { default: providerNameToLogo } = await import("../src/function/providerNameToLogo.mjs");
    assert.equal(providerNameToLogo("CWA"), "https://zoeee1125.github.io/WeatherKit-CWA/assets/icon/v2/CWA.png");
});
