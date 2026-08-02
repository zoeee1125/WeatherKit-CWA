import { defineConfig } from "@WeatherKit/arguments-builder";
export default defineConfig({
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
			path: "./dist/WeatherKit.Rewrite.plugin",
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
