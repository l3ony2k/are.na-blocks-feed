import { bindings, defineConfig, triggers } from "cf/config";

/**
 * Secret-like files were detected but not read or migrated: .dev.vars. Only `secrets.required` entries are migrated.
 * @see https://developers.cloudflare.com/workers/configuration/secrets/
 */

export default defineConfig({
	worker: {
		name: "thoughts",
		compatibilityDate: "2025-05-26",
		entrypoint: "src/worker.ts",
		observability: {
			logs: {
				enabled: true,
			},
		},
		triggers: [
			triggers.scheduled({
				schedule: "*/10 * * * *",
			}),
		],
		env: {
			CHANNEL_SLUG: bindings.text("journaling-and-healing"),
			JOURNAL: bindings.kv({
				id: "d7d6b6d7394a49939d1399cace1e1930",
			}),
			AI: bindings.ai({}),
			CF_VERSION_METADATA: bindings.versionMetadata(),
		},
	},
});
