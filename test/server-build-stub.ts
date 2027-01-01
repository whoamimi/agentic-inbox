// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

// The tests cover the Worker, not the rendered pages, so there is no build here.
export const routes = {};
export const entry = { module: { default: () => new Response("page") } };
