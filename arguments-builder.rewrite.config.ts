import { defineConfig } from "@WeatherKit/arguments-builder";
import { api, calculate, nextHour, weather } from "./arguments-builder-full.config";

const endpoint = {
	key: "endpoint",
	name: "[重写] 服务端点",
	defaultValue: "weatherkit.pages.dev",
	type: "string" as const,
	options: [
		{ key: "weatherkit.pages.dev", label: "首选；直连；无需代理" },
		{ key: "dev.weatherkit.pages.dev", label: "开发版" },
		{ key: "weather.nanocat.cloud", label: "Worker 版；需要代理" },
	],
};

export default defineConfig({
	args: [endpoint, ...weather, ...nextHour, ...calculate, ...api],
	output: {
		surge: {
			path: "./dist/WeatherKit.Rewrite.sgmodule",
			template: "./template/surge.rewrite.handlebars",
			transformEgern: {
				enable: true,
				path: "./dist/WeatherKit.Rewrite.yaml",
			},
		},
		loon: {
			path: "./dist/WeatherKit.Rewrite.lpx",
			template: "./template/loon.rewrite.handlebars",
		},
		customItems: [
			{
				path: "./dist/WeatherKit.Rewrite.srmodule",
				template: "./template/shadowrocket.rewrite.handlebars",
			},
			{
				path: "./dist/WeatherKit.Rewrite.stoverride",
				template: "./template/stash.rewrite.handlebars",
			},
		],
	},
});
