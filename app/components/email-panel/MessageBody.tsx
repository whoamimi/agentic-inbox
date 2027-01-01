// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import EmailAttachmentList from "~/components/EmailAttachmentList";
import EmailIframe from "~/components/EmailIframe";
import { rewriteInlineImages } from "~/lib/utils";
import type { Email } from "~/types";

export default function MessageBody({
	email,
	mailboxId,
	onPreviewImage,
}: {
	email: Email;
	mailboxId?: string;
	onPreviewImage?: (url: string, filename: string) => void;
}) {
	return (
		<>
			<EmailIframe
				body={rewriteInlineImages(
					email.body || "",
					mailboxId || "",
					email.id,
					email.attachments,
				)}
			/>
			<EmailAttachmentList
				mailboxId={mailboxId}
				emailId={email.id}
				attachments={email.attachments}
				onPreviewImage={onPreviewImage}
				className="mt-5"
				showHeading
			/>
		</>
	);
}
