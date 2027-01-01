// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Input } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { AuthForm, AuthPage } from "~/components/AuthPage";
import { safeNext } from "~/lib/auth";
import api from "~/services/api";

export function meta() {
	return [{ title: "Sign in — Agentic Inbox" }];
}

export default function LoginRoute() {
	const [searchParams] = useSearchParams();
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const { data: config } = useQuery({ queryKey: ["auth-config"], queryFn: () => api.getAuthConfig() });

	return (
		<AuthPage title="Sign in">
			<AuthForm
				submitLabel="Sign in"
				onSubmit={async () => {
					await api.logIn(email, password);
					// A full page load: the destination can be a page outside React, such
					// as the one that connects an MCP client.
					window.location.assign(safeNext(searchParams.get("next")));
				}}
			>
				<Input
					label="Email"
					name="email"
					type="email"
					autoComplete="email"
					value={email}
					onChange={(e) => setEmail(e.target.value)}
					required
				/>
				<Input
					label="Password"
					name="password"
					type="password"
					autoComplete="current-password"
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					required
				/>
			</AuthForm>
			<div className="mt-5 flex justify-between text-sm">
				<Link to="/forgot" className="text-kumo-link">
					Forgot password?
				</Link>
				{config?.signup && (
					<Link to="/signup" className="text-kumo-link">
						Create an account
					</Link>
				)}
			</div>
		</AuthPage>
	);
}
