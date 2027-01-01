// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Link } from "react-router";
import { AuthPage } from "~/components/AuthPage";
import EmailLinkForm from "~/components/EmailLinkForm";
import api from "~/services/api";

export function meta() {
	return [{ title: "Reset your password — Agentic Inbox" }];
}

export default function ForgotRoute() {
	return (
		<AuthPage title="Reset your password">
			<EmailLinkForm
				intro="We will email you a link to choose a new password."
				submitLabel="Send link"
				sent="If that address has an account, a link is on its way. It works for an hour."
				onSubmit={api.forgotPassword}
			/>
			<p className="mt-5 text-sm">
				<Link to="/login" className="text-kumo-link">
					Back to sign in
				</Link>
			</p>
		</AuthPage>
	);
}
