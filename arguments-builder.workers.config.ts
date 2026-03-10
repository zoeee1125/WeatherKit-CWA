import { defineConfig } from "@WeatherKit/arguments-builder";
export default defineConfig({
	output: {
		surge: {
			path: "./dist/WeatherKit.Workers.sgmodule",
			template: "./template/surge.workers.handlebars",
			transformEgern: {
				enable: true,
				path: "./dist/WeatherKit.Workers.yaml",
			},
		},
		loon: {
			path: "./dist/WeatherKit.Workers.plugin",
			template: "./template/loon.workers.handlebars",
		},
		customItems: [
			{
				path: "./dist/WeatherKit.Workers.srmodule",
				template: "./template/shadowrocket.workers.handlebars",
			},
			{
				path: "./dist/WeatherKit.Workers.stoverride",
				template: "./template/stash.workers.handlebars",
			},
		]
	},
});
