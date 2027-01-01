// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { applyD1Migrations } from "cloudflare:test";
import { beforeAll, beforeEach } from "vitest";
import { env } from "./helpers";

beforeAll(async () => {
	await applyD1Migrations(env.IDENTITY_DB, env.TEST_MIGRATIONS);
});

beforeEach(async () => {
	await env.FAKES.reset();
});
