<div align="center">
  <h1>Agentic Inbox</h1>
  <p><em>A self-hosted email client with an AI agent, running entirely on Cloudflare Workers</em></p>
</div>

Agentic Inbox lets you send, receive, and manage emails through a modern web interface -- all powered by your own Cloudflare account. Incoming emails arrive via [Cloudflare Email Routing](https://developers.cloudflare.com/email-routing/), and each mailbox, with its attachments, is isolated in its own [Durable Object](https://developers.cloudflare.com/durable-objects/) with a SQLite database. It runs on [Cloudflare's free plan](#running-on-the-free-plan).

An **AI-powered Email Agent** can read your inbox, search conversations, and draft replies -- built with the [Cloudflare Agents SDK](https://developers.cloudflare.com/agents/) and [Workers AI](https://developers.cloudflare.com/workers-ai/).

![Agentic Inbox screenshot](./demo_app.png)


Read the blog post to learn more about Cloudflare Email Service and how to use it with the Agents SDK, MCP, and from the Wrangler CLI: [Email for Agents](https://blog.cloudflare.com/email-for-agents/).

## How to setup

**Important**: Clicking the 'Deploy to Cloudflare' button is only one part of the setup. You must follow the **After deploying** steps as well. For a full step-by-step guide with screenshots, refer to this comment: 
https://github.com/cloudflare/agentic-inbox/issues/4#issuecomment-4269118513

### To set up

1. Deploy to Cloudflare. The deploy flow provisions D1, KV, Durable Objects, and Workers AI. You'll be prompted for **DOMAINS**, which is the domain (yourdomain.com) you want to receive emails for (email@yourdomain.com).

     [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/cloudflare/agentic-inbox)

2. **Set up how people sign in** -- with Cloudflare Access, with public sign-up, or with both. See [Signing in](#signing-in). Until you do, nobody can get in.
3. **Set up Email Routing** -- In the Cloudflare dashboard, go to your domain > Email Routing and create a catch-all rule that sends to this Worker. One rule is enough: the app decides which mailbox and which agent gets each message. Mail for an address without a mailbox is rejected, so the sender finds out. Turn on subaddressing in the Email Routing settings if `name+detail@` should reach `name@`.
4. **Enable Email Service** -- The worker needs the `send_email` binding to send outbound emails. See [Email Service docs](https://developers.cloudflare.com/email-routing/email-workers/send-email-workers/)
5. **Create a mailbox** -- Visit your deployed app and create a mailbox for any address on your domain (e.g. `hello@example.com`)

### Signing in

**Cloudflare Access** is for you and your team. Enable [one-click Cloudflare Access](https://developers.cloudflare.com/changelog/post/2025-10-03-one-click-access-for-workers/) on your Worker under Settings > Domains & Routes. The modal shows your `POLICY_AUD` and `TEAM_DOMAIN` values. `TEAM_DOMAIN` can be either your Access team URL or the full `.../cdn-cgi/access/certs` URL. **You must set these as secrets for your Worker.** The first person to sign in becomes the owner, so make sure that is you. Everyone after that gets the role in `ACCESS_DEFAULT_ROLE`.

**Public sign-up** lets anyone with an email address create an account with a password. Each account gets an organization of its own and cannot see anyone else's mail. It is closed by default. To open it, set these in `wrangler.jsonc`:

| Variable | Value |
|---|---|
| `SIGNUP_MODE` | `open` |
| `AUTH_EMAIL_FROM` | Sender of sign-up and password emails, such as `noreply@example.com` |
| `SHARED_DOMAINS` | Those of your `DOMAINS` that sign-ups may create addresses on. Leave empty to make them bring their own domain |
| `MAX_MAILBOXES_PER_USER` | Limit for people who signed up. `0` means no limit |
| `PUBLIC_ORIGIN` | The app's URL, if the Worker answers on more than one hostname |

Access in front of the whole Worker blocks the sign-up pages. To use both, put Access on a separate hostname.

### Connecting AI tools over MCP

Add `https://your-app/mcp` to any MCP client that supports OAuth. It opens a page where you choose which mailboxes the client may use and what it may do. Disconnect it on the Account page.

If Access covers the Worker, MCP clients cannot pass its login page. Add an Access application with a **Bypass** policy for the paths `/mcp`, `/oauth/*` and `/.well-known/oauth-*`. Those paths check OAuth credentials themselves. Leave `/authorize` behind Access: that is where you sign in and give consent.

### Troubleshooting Access

If you see `Invalid or expired Access token`, that usually means the `POLICY_AUD` or `TEAM_DOMAIN` secrets are incorrect. [Turn Access off and back on for the Worker to get the Access modal again](https://developers.cloudflare.com/changelog/post/2025-10-03-one-click-access-for-workers/), then reset your Worker secrets to the values shown there.

If you see the app's own sign-in page instead of Access, the two secrets are missing or Access is not enabled on that hostname.

## Agent teams

Every mailbox has an assistant. Under Settings > Agent team, describe what it handles and choose which assistant it reports to. For example:

```
lead@        everything else
├─ billing@  invoices and payments
│  └─ refunds@
└─ support@  problems with the product
```

When mail arrives, the assistant does one of three things:

- **Draft a reply**, which waits for a person.
- **Delegate** to an assistant that reports to it. The email is copied to that mailbox with its attachments, and the reply comes from there.
- **Escalate** to the assistant it reports to. At the top, it asks a person.

An email never returns to a mailbox it has already been through, so it cannot go round in circles. Only someone who manages both mailboxes can connect them, and a mailbox that is suspended is passed over.

**Telling people.** When an assistant escalates to a person, sets aside a suspicious email, or fails, and when an MCP client asks for approval, the mailbox's owner gets an email at the address they sign in with. At most ten an hour go out per mailbox. Settings > Agent activity lists everything, including why a notice could not be sent.

## Running on the free plan

Everything works on the Workers Free plan, within these limits:

- **Sending only reaches [verified destination addresses](https://developers.cloudflare.com/email-service/configuration/destination-addresses/)** of your Cloudflare account. Notices to you work once you have verified your own address. Replies to anyone else stay in Drafts, and sending them fails with an explanation. Writing to everyone needs Workers Paid.
- **Workers AI** includes 10,000 neurons a day. When they run out, mail is still delivered and its assistant leaves it alone until the next day.
- **Storage** is 5 GB in total and 1 GB per mailbox, attachments included.

## Upgrading from a version without accounts

If that version kept attachments in R2, add its bucket to `wrangler.jsonc` as `"r2_buckets": [{ "binding": "BUCKET", "bucket_name": "agentic-inbox" }]`. Without it, old mailboxes are not imported. New attachments do not go there.


Existing mailboxes keep their mail. They are imported into the identity database the first time someone signs in or a message arrives. Before you deploy, create the new D1 database and KV namespace (see [Configuration](#configuration)). Then expect these changes:

- **Access users no longer see every mailbox.** Imported mailboxes belong to the organization, so only owners and administrators see them until they are shared. Set `ACCESS_DEFAULT_ROLE` to `admin` to keep the old behavior.
- **MCP clients have to reconnect** through OAuth. Access service tokens no longer work.
- **Mail to unknown addresses is rejected** instead of dropped.
- **Agents ask before they send or delete.** Change that per mailbox under Settings.
- **Mailbox URLs contain an ID** instead of the address. The API still accepts either.

## Features

- **Full email client** — Send and receive emails via Cloudflare Email Routing with a rich text composer, reply/forward threading, folder organization, search, and attachments
- **Per-mailbox isolation** — Each mailbox runs in its own Durable Object with SQLite storage, attachments included
- **Accounts and sharing** — Sign in with Cloudflare Access or a password. Share a mailbox with read, draft, organize, delete, send, or manage permission
- **Addresses that can move** — A mailbox has a permanent ID and up to 20 addresses, which can be added, removed, and reassigned. A released address is held back from other organizations for 30 days
- **Disposable mailboxes** — Give a mailbox a lifetime and it deletes itself, including mail, attachments, and chat history
- **Delivery receipts** — Every send is recorded with who sent it, from which address, and whether the mail service accepted it
- **Built-in AI agent** — Side panel with email tools for reading, searching, drafting, and asking to send
- **Agent teams** — Assistants pass mail to each other along a hierarchy you define, and ask a person when none of them can help
- **Auto-draft on new email** — Agent automatically reads inbound emails and generates draft replies. Sending needs a person's approval unless the mailbox's policy says otherwise
- **Configurable and persistent** — Custom system prompts per mailbox, persistent chat history, streaming markdown responses, and tool call visibility

## Stack

- **Frontend:** React 19, React Router v7, Tailwind CSS, Zustand, TipTap, `@cloudflare/kumo`
- **Backend:** Hono, Cloudflare Workers, Durable Objects (SQLite), D1, KV, Email Routing
- **AI Agent:** Cloudflare Agents SDK (`AIChatAgent`), AI SDK v6, Workers AI (`@cf/zai-org/glm-4.7-flash`), `react-markdown` + `remark-gfm`
- **Auth:** Cloudflare Access JWT validation or email and password, OAuth 2.1 for MCP (`@cloudflare/workers-oauth-provider`)

## Getting Started

```bash
npm install
npm run dev
```

Locally you are signed in as the owner. To try the sign-in pages, set `AUTH_DEV_BYPASS=off` in `.dev.vars` and `SIGNUP_MODE` to `open`. Sign-up links are printed to the terminal while `AUTH_EMAIL_FROM` is empty.

```bash
npm test
```

### Configuration

1. Set your domain in `wrangler.jsonc`
2. Create the identity database with `npx wrangler d1 create agentic-inbox-identity`, and add the ID it prints to the `IDENTITY_DB` entry as `"database_id"`
3. Create the OAuth store with `npx wrangler kv namespace create agentic-inbox-oauth`, and add the ID it prints to the `OAUTH_KV` entry as `"id"`

### Deploy

```bash
npm run deploy
```

This applies new database migrations first.

## Prerequisites

- Cloudflare account with a domain
- [Email Routing](https://developers.cloudflare.com/email-routing/) enabled for receiving
- [Email Service](https://developers.cloudflare.com/email-service/) enabled for sending
- [Workers AI](https://developers.cloudflare.com/workers-ai/) enabled (for the agent)
- [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/) configured, or public sign-up opened

## Who can do what

- **Organizations** keep data apart. Nobody can see another organization's mailboxes.
- **Owners and administrators** can use every mailbox in their organization, including reading its mail. **Members** can use the ones they created and those shared with them.
- **Agents** never have more access than the person they act for has at that moment. MCP clients are limited further to the mailboxes and actions chosen when they were connected. The built-in assistant only reaches its own mailbox, and can pass mail only to the mailboxes a person connected it to.
- **Agent policy** is set per mailbox and decides whether agents may send or permanently delete: after approval (the default), freely, or never. Only people can approve.
- **Domains** can be used by an organization once it has proved ownership with a DNS record. The domains in `DOMAINS` belong to the operator's organization.

Inbound mail is delivered by its SMTP envelope recipient, so aliases and BCC work and forged `To` headers have no effect.

## Architecture

```
┌──────────────┐     ┌──────────────────┐     ┌─────────────────┐
│   Browser    │────>│  Hono Worker     │────>│  MailboxDO      │
│  React SPA   │     │  (API + SSR)     │     │  (SQLite)       │
│  Agent Panel │     │                  │     └─────────────────┘
└──────┬───────┘     │  /agents/* ──────┼────>┌─────────────────┐
       │             │                  │     │  EmailAgent DO  │
       │ WebSocket   │                  │     │  (AIChatAgent)  │
       └─────────────┤                  │     │  Email tools    │
                     │                  │────>│  Workers AI     │
                     └────────┬─────────┘     └─────────────────┘
┌──────────────┐              │
│  MCP client  │──── /mcp ────┤               ┌─────────────────┐
│   (OAuth)    │              └──────────────>│  D1: identities │
└──────────────┘                              │  KV: OAuth      │
                                              └─────────────────┘
```

## License

Apache 2.0 -- see [LICENSE](LICENSE).
