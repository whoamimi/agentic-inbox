// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Text } from "@cloudflare/kumo";
import { EnvelopeIcon } from "@phosphor-icons/react";
import { type FormEvent, type ReactNode, useState } from "react";

/** The card all sign-in pages share. */
export function AuthPage({ title, children }: { title: string; children: ReactNode }) {
	return (
		<main className="flex min-h-screen items-center justify-center bg-kumo-recessed px-4 py-8">
			<div className="w-full max-w-sm rounded-xl border border-kumo-line bg-kumo-base p-6">
				<div className="mb-5 flex items-center gap-2 text-sm text-kumo-subtle">
					<EnvelopeIcon size={18} />
					Agentic Inbox
				</div>
				<h1 className="mb-5 text-xl font-bold text-kumo-default">{title}</h1>
				{children}
			</div>
		</main>
	);
}

interface AuthFormProps {
	submitLabel: string;
	onSubmit: () => Promise<void>;
	children: ReactNode;
}

export function AuthForm({ submitLabel, onSubmit, children }: AuthFormProps) {
	const [error, setError] = useState<string | null>(null);
	const [isBusy, setIsBusy] = useState(false);

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault();
		setError(null);
		setIsBusy(true);
		try {
			await onSubmit();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Something went wrong");
			setIsBusy(false);
		}
	};

	return (
		// method="post" keeps a password out of the URL if the form is submitted
		// before this page's script has loaded.
		<form method="post" onSubmit={handleSubmit} className="space-y-4">
			{children}
			{error && (
				<div role="alert">
					<Text variant="error" size="sm">
						{error}
					</Text>
				</div>
			)}
			<Button type="submit" variant="primary" loading={isBusy} className="w-full justify-center">
				{submitLabel}
			</Button>
		</form>
	);
}
