// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Input } from "@cloudflare/kumo";
import { useState } from "react";
import { AuthForm } from "./AuthPage";

interface EmailLinkFormProps {
	intro: string;
	submitLabel: string;
	/** Shown in place of the form once the request was accepted. */
	sent: string;
	onSubmit: (email: string) => Promise<void>;
}

/** Asks for an email address to send a link to. */
export default function EmailLinkForm({ intro, submitLabel, sent, onSubmit }: EmailLinkFormProps) {
	const [email, setEmail] = useState("");
	const [isSent, setIsSent] = useState(false);

	if (isSent) {
		return (
			<p role="status" className="text-base leading-normal text-kumo-default">
				{sent}
			</p>
		);
	}
	return (
		<AuthForm
			submitLabel={submitLabel}
			onSubmit={async () => {
				await onSubmit(email);
				setIsSent(true);
			}}
		>
			<p className="text-base leading-normal text-kumo-subtle">{intro}</p>
			<Input
				label="Email"
				name="email"
				type="email"
				autoComplete="email"
				value={email}
				onChange={(e) => setEmail(e.target.value)}
				required
			/>
		</AuthForm>
	);
}
