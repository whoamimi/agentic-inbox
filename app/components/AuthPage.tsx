// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Text } from "@cloudflare/kumo";
import { type FormEvent, type ReactNode, useState } from "react";

/** The frame all sign-in pages share. */
export function AuthPage({ title, children }: { title: string; children: ReactNode }) {
	return (
		<main className="touch flex min-h-dvh flex-col bg-kumo-recessed px-6 pb-[max(24px,env(safe-area-inset-bottom))] pt-[max(22px,env(safe-area-inset-top))]">
			<span className="text-xl font-semibold tracking-[-0.01em]">Mimeus</span>
			<div className="mx-auto flex w-full max-w-[400px] flex-1 flex-col lg:justify-center lg:pb-16">
				<div className="flex min-h-[140px] flex-1 items-center justify-center lg:mb-8 lg:flex-none lg:justify-start">
					<img src="/mimeus.svg" alt="" className="w-[min(56vw,28vh)] lg:w-40" />
				</div>
				<h1 className="mb-6 text-[38px] font-medium leading-none tracking-[-0.045em] text-balance">
					{title}
				</h1>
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
		<form method="post" onSubmit={handleSubmit} className="space-y-4 [&_input]:h-12 [&_input]:w-full [&_input]:rounded-xl">
			{children}
			{error && (
				<div role="alert">
					<Text variant="error">{error}</Text>
				</div>
			)}
			<Button
				type="submit"
				variant="primary"
				loading={isBusy}
				className="!mt-6 h-14 w-full justify-center rounded-2xl text-[17px] font-semibold"
			>
				{submitLabel}
			</Button>
		</form>
	);
}

/** The links under a sign-in form. */
export function AuthLinks({ children }: { children: ReactNode }) {
	return (
		<div className="mt-3 flex justify-between text-base [&_a]:flex [&_a]:min-h-11 [&_a]:items-center [&_a]:text-kumo-link [&_a]:no-underline">
			{children}
		</div>
	);
}
