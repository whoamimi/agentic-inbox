-- Shared identity database.
--
-- Mail itself stays in per-mailbox Durable Objects and R2. This database holds
-- who people and agents are, what they may do, which address reaches which
-- mailbox, and a record of what was sent or approved.
-- All timestamps are Unix milliseconds. All addresses and domains are lowercase.

CREATE TABLE tenants (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
	created_at INTEGER NOT NULL
);

-- The operator's own tenant. Everyone who signs in through Cloudflare Access
-- belongs to it, as do mailboxes that existed before this database did.
INSERT INTO tenants (id, name, created_at) VALUES ('tenant_platform', 'Platform', 0);

CREATE TABLE users (
	id TEXT PRIMARY KEY,
	tenant_id TEXT NOT NULL REFERENCES tenants(id),
	role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
	email TEXT NOT NULL,
	name TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
	created_at INTEGER NOT NULL
);
CREATE INDEX idx_users_tenant ON users(tenant_id);

-- How a user proves who they are. An Access login and a password login with the
-- same email are deliberately different users: linking them by email would let
-- one provider take over an account created through the other.
CREATE TABLE user_identities (
	provider TEXT NOT NULL CHECK (provider IN ('access', 'password', 'dev')),
	subject TEXT NOT NULL,
	user_id TEXT NOT NULL REFERENCES users(id),
	password_hash TEXT,
	created_at INTEGER NOT NULL,
	PRIMARY KEY (provider, subject)
);
CREATE INDEX idx_identities_user ON user_identities(user_id);

CREATE TABLE sessions (
	token_hash TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id),
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expiry ON sessions(expires_at);

-- Single-use links sent by email.
CREATE TABLE auth_tokens (
	token_hash TEXT PRIMARY KEY,
	purpose TEXT NOT NULL CHECK (purpose IN ('signup', 'reset')),
	email TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL,
	used_at INTEGER
);
CREATE INDEX idx_auth_tokens_expiry ON auth_tokens(expires_at);

-- Domains a tenant claims beyond the operator's DOMAINS. Anyone may claim a
-- domain, but only one tenant can hold it verified.
CREATE TABLE tenant_domains (
	tenant_id TEXT NOT NULL REFERENCES tenants(id),
	domain TEXT NOT NULL,
	verification_token TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	verified_at INTEGER,
	PRIMARY KEY (tenant_id, domain)
);
CREATE UNIQUE INDEX idx_domains_verified ON tenant_domains(domain) WHERE verified_at IS NOT NULL;

-- `id` never changes and never names an address. `do_name` is the Durable
-- Object name: the id for new mailboxes, the old email address for mailboxes
-- imported from the R2 registry, whose objects cannot be renamed.
CREATE TABLE mailboxes (
	id TEXT PRIMARY KEY,
	tenant_id TEXT NOT NULL REFERENCES tenants(id),
	owner_user_id TEXT REFERENCES users(id),
	do_name TEXT NOT NULL UNIQUE,
	settings TEXT NOT NULL DEFAULT '{}',
	policy TEXT NOT NULL DEFAULT '{}',
	kind TEXT NOT NULL DEFAULT 'standard' CHECK (kind IN ('standard', 'disposable')),
	status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleting', 'deleted')),
	created_at INTEGER NOT NULL,
	expires_at INTEGER,
	deleted_at INTEGER
);
CREATE INDEX idx_mailboxes_tenant ON mailboxes(tenant_id, status);
CREATE INDEX idx_mailboxes_status ON mailboxes(status, expires_at);

-- Addresses that reach a mailbox. A released address keeps its row so another
-- tenant cannot pick it up at once and receive mail meant for its last holder.
CREATE TABLE mailbox_aliases (
	address TEXT PRIMARY KEY,
	mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
	tenant_id TEXT NOT NULL REFERENCES tenants(id),
	is_primary INTEGER NOT NULL DEFAULT 0,
	status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
	created_at INTEGER NOT NULL,
	released_at INTEGER
);
CREATE INDEX idx_aliases_mailbox ON mailbox_aliases(mailbox_id, status);

-- Access given to a tenant member who neither owns the mailbox nor administers
-- the tenant. `capabilities` is a comma-separated list.
CREATE TABLE mailbox_grants (
	mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
	user_id TEXT NOT NULL REFERENCES users(id),
	capabilities TEXT NOT NULL,
	granted_by TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	PRIMARY KEY (mailbox_id, user_id)
);
CREATE INDEX idx_grants_user ON mailbox_grants(user_id);

-- One row per OAuth consent: this client, acting for this user, with these
-- scopes, on these mailboxes.
CREATE TABLE agents (
	id TEXT PRIMARY KEY,
	tenant_id TEXT NOT NULL REFERENCES tenants(id),
	user_id TEXT NOT NULL REFERENCES users(id),
	client_id TEXT NOT NULL,
	name TEXT NOT NULL,
	scopes TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	revoked_at INTEGER
);
CREATE INDEX idx_agents_user ON agents(user_id, revoked_at);

CREATE TABLE agent_mailboxes (
	agent_id TEXT NOT NULL REFERENCES agents(id),
	mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
	PRIMARY KEY (agent_id, mailbox_id)
);

-- Something an agent wants to do that a person must decide on. `email_id` is a
-- draft to send or an email to delete. Drafts are never edited in place, so the
-- id pins the exact content that was approved.
CREATE TABLE approvals (
	id TEXT PRIMARY KEY,
	tenant_id TEXT NOT NULL REFERENCES tenants(id),
	mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
	requested_by TEXT NOT NULL,
	requester_name TEXT NOT NULL,
	action TEXT NOT NULL CHECK (action IN ('send', 'delete')),
	email_id TEXT NOT NULL,
	recipient TEXT,
	subject TEXT,
	status TEXT NOT NULL DEFAULT 'pending'
		CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'expired', 'executed', 'failed')),
	decided_by TEXT,
	error TEXT,
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL,
	decided_at INTEGER
);
CREATE INDEX idx_approvals_mailbox ON approvals(mailbox_id, status, created_at);
CREATE UNIQUE INDEX idx_approvals_pending ON approvals(mailbox_id, action, email_id) WHERE status = 'pending';

-- One row per outbound message, written before it is handed to Email Service.
-- 'accepted' means Email Service took the message, not that it was delivered.
CREATE TABLE delivery_receipts (
	id TEXT PRIMARY KEY,
	tenant_id TEXT,
	mailbox_id TEXT,
	email_id TEXT,
	principal TEXT NOT NULL,
	from_address TEXT NOT NULL,
	recipients TEXT NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('queued', 'accepted', 'failed', 'unknown')),
	provider_message_id TEXT,
	error_code TEXT,
	error TEXT,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);
CREATE INDEX idx_receipts_mailbox ON delivery_receipts(mailbox_id, created_at);
CREATE INDEX idx_receipts_tenant ON delivery_receipts(tenant_id, created_at);
CREATE INDEX idx_receipts_status ON delivery_receipts(status, created_at);

CREATE TABLE audit_log (
	id TEXT PRIMARY KEY,
	tenant_id TEXT,
	principal TEXT NOT NULL,
	action TEXT NOT NULL,
	target TEXT,
	outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'denied', 'pending', 'error')),
	detail TEXT,
	created_at INTEGER NOT NULL
);
CREATE INDEX idx_audit_tenant ON audit_log(tenant_id, created_at);

CREATE TABLE app_meta (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);
