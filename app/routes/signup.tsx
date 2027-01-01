// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { AuthPage } from "~/components/AuthPage";
import EmailLinkForm from "~/components/EmailLinkForm";
import api from "~/services/api";

export function meta() {
	return [{ title: "Create an account — Agentic Inbox" }];
}

export default function SignupRoute() {
	const { data: config } = useQuery({ queryKey: ["auth-config"], queryFn: () => api.getAuthConfig() });

	return (
		<AuthPage title="Create an account">
			{config && !config.signup ? (
				<p className="text-sm text-kumo-subtle">Sign-up is closed on this server.</p>
			) : (
				<EmailLinkForm
					intro="We will email you a link to choose a password."
					submitLabel="Send link"
					sent="Open the link we sent to finish signing up. It works for an hour."
					onSubmit={api.signUp}
				/>
			)}
			<p className="mt-5 text-sm">
				<Link to="/login" className="text-kumo-link">
					Back to sign in
				</Link>
			</p>
		</AuthPage>
	);
}
