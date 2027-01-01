// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Input } from "@cloudflare/kumo";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { AuthForm, AuthPage } from "~/components/AuthPage";
import api from "~/services/api";

export function meta() {
	return [{ title: "Choose a password · Mimeus" }];
}

/** Where the links in sign-up and password reset emails lead. */
export default function CompleteRoute() {
	// The token is in the URL's fragment, which only the browser sees.
	const [link, setLink] = useState<{ purpose: string; token: string } | null | undefined>(undefined);
	const [name, setName] = useState("");
	const [password, setPassword] = useState("");

	useEffect(() => {
		const match = window.location.hash.match(/^#(signup|reset)=([\w-]+)$/);
		setLink(match ? { purpose: match[1], token: match[2] } : null);
	}, []);

	if (link === undefined) return <AuthPage title="One moment">{null}</AuthPage>;
	if (link === null) {
		return (
			<AuthPage title="This link is incomplete">
				<p className="text-base leading-normal text-kumo-subtle">
					Open the link from the email again, or{" "}
					<Link to="/login" className="text-kumo-link">
						go to sign in
					</Link>
					.
				</p>
			</AuthPage>
		);
	}

	const isSignup = link.purpose === "signup";
	return (
		<AuthPage title={isSignup ? "Finish signing up" : "Choose a new password"}>
			<AuthForm
				submitLabel={isSignup ? "Create account" : "Save and sign in"}
				onSubmit={async () => {
					if (isSignup) await api.completeSignUp(link.token, name, password);
					else await api.resetPassword(link.token, password);
					window.location.replace("/");
				}}
			>
				{isSignup && (
					<Input
						label="Your name"
						name="name"
						autoComplete="name"
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
				)}
				<Input
					label="Password"
					description="At least 10 characters."
					name="password"
					type="password"
					autoComplete="new-password"
					minLength={10}
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					required
				/>
			</AuthForm>
		</AuthPage>
	);
}
