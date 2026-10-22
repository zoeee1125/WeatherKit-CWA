import { defineConfig } from "@WeatherKit/arguments-builder";
import { airQuality, api, dataSetsFull, logLevel, nextHour, rainAlert, storage, weatherFull, weatherAlerts } from "./arguments-builder.full.config";

export default defineConfig({
    output: {
        surge: {
            path: "./dist/WeatherKit.dev.sgmodule",
            template: "./template/surge.dev.handlebars",
        },
        loon: {
            path: "./dist/WeatherKit.dev.plugin",
            template: "./template/loon.dev.handlebars",
        },
        customItems: [
            {
                path: "./dist/WeatherKit.dev.snippet",
                template: "./template/quantumultx.dev.handlebars",
            },
            {
                path: "./dist/WeatherKit.dev.stoverride",
                template: "./template/stash.dev.handlebars",
            },
        ],
        boxjsSettings: {
            path: "./dist/WeatherKit.dev.boxjs.json",
            scope: "@WeatherKit.Settings",
        },
    },
    args: [...dataSetsFull, ...weatherFull, ...weatherAlerts, ...nextHour, ...rainAlert, ...airQuality, ...api, ...storage, ...logLevel],
});
