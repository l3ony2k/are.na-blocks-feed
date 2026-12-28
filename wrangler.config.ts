import { defineWranglerConfig } from "wrangler/experimental-config";

export default defineWranglerConfig({
	// Fonts: sent by Cloudflare without running the Worker. Their names carry a hash (scripts/fonts.py, public/_headers).
	assetsDirectory: "./public",
	rules: [
		{
			type: "Text",
			globs: [
				"**/index.html",
				"**/style.css",
				"**/app.js",
				"**/fonts-zh.css",
				"**/scroll.js",
				"**/theme.js",
				"**/embed/v1.js",
				"**/embed-test.html",
				"**/pages.js",
				"**/title.js",
				"**/graph.js",
				"**/node_modules/d3-*/dist/d3-*.min.js",
				"**/node_modules/masonry-layout/dist/masonry.pkgd.min.js",
			],
			fallthrough: true,
		},
		{
			type: "Data",
			globs: [
				"*.webp",
			],
			fallthrough: true,
		},
	],
});
