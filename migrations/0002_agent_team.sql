-- How agents work together, and what they tell people.

-- The mailbox whose agent this one reports to. An agent can pass mail down to
-- the agents that report to it, and back up when it needs help.
ALTER TABLE mailboxes ADD COLUMN reports_to TEXT REFERENCES mailboxes(id);
-- What this mailbox's agent handles, in the words of the person who set it up.
ALTER TABLE mailboxes ADD COLUMN agent_role TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_mailboxes_reports_to ON mailboxes(reports_to);

-- What a mailbox's agent did or needs. Everything except 'handed_off' is also
-- emailed to the person behind the mailbox.
CREATE TABLE agent_events (
	id TEXT PRIMARY KEY,
	tenant_id TEXT NOT NULL REFERENCES tenants(id),
	mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
	kind TEXT NOT NULL CHECK (kind IN ('approval', 'escalated', 'blocked', 'failed', 'handed_off')),
	email_id TEXT,
	subject TEXT,
	detail TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	notified_at INTEGER,
	notify_error TEXT
);
CREATE INDEX idx_events_mailbox ON agent_events(mailbox_id, created_at);
