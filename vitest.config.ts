// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

// The tests run the real Worker with real D1, KV, R2 and Durable Objects, all
// local. R2 is only there for mailboxes from earlier versions. Only Workers AI and
// Email Service are replaced, by test/fakes.js.
export default defineConfig(async () => {
	const migrations = await readD1Migrations(path.join(__dirname, "migrations"));
	return {
		plugins: [
			cloudflareTest({
				wrangler: { configPath: "./test/wrangler.jsonc" },
				miniflare: {
					bindings: { TEST_MIGRATIONS: migrations },
					serviceBindings: {
						AI: { name: "fakes", entrypoint: "FakeAI" },
						EMAIL: { name: "fakes", entrypoint: "FakeEmail" },
						FAKES: { name: "fakes", entrypoint: "Control" },
					},
					workers: [
						{
							name: "fakes",
							modules: [{ type: "ESModule" as const, path: path.join(__dirname, "test/fakes.js") }],
							compatibilityDate: "2025-11-28",
						},
					],
				},
			}),
		],
		resolve: {
			alias: {
				"virtual:react-router/server-build": path.join(__dirname, "test/server-build-stub.ts"),
			},
		},
		test: {
			include: ["test/**/*.test.ts"],
			setupFiles: ["./test/setup.ts"],
			onUnhandledError(error: { message?: string }) {
				// An error thrown inside a Durable Object is reported here as well as
				// to its caller. A test throws this one on purpose and checks it.
				if (error.message?.startsWith("createEmail: this mailbox is being deleted")) return false;
			},
		},
	};
});
