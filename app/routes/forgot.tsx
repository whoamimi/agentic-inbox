// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Link } from "react-router";
import { AuthLinks, AuthPage } from "~/components/AuthPage";
import EmailLinkForm from "~/components/EmailLinkForm";
import api from "~/services/api";

export function meta() {
	return [{ title: "Reset your password · Mimeus" }];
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
			<AuthLinks>
				<Link to="/login">Back to sign in</Link>
			</AuthLinks>
		</AuthPage>
	);
}
