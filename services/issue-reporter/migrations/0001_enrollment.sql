PRAGMA foreign_keys = ON;
CREATE TABLE pairings (
 id TEXT PRIMARY KEY CHECK(length(id)=32),
 proof_hash TEXT NOT NULL CHECK(length(proof_hash)=64),
 credential_hash TEXT NOT NULL UNIQUE CHECK(length(credential_hash)=64),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','revoked')),
 credential_expires_at INTEGER,
 approved_at INTEGER
);
CREATE INDEX pairings_created ON pairings(created_at);
CREATE INDEX pairings_pending ON pairings(state, expires_at);
CREATE TABLE reports (
 id TEXT PRIMARY KEY CHECK(length(id)=32),
 installation_id TEXT NOT NULL REFERENCES pairings(id),
 event_id TEXT NOT NULL CHECK(length(event_id)=32),
 payload_hash TEXT NOT NULL CHECK(length(payload_hash)=64),
 body TEXT,
 created_at INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('reserved','in_flight','uncertain','created','needs_review')),
 issue_number INTEGER,
 UNIQUE(installation_id,event_id)
);
CREATE INDEX reports_created ON reports(created_at);
CREATE INDEX reports_installation_created ON reports(installation_id,created_at);
CREATE INDEX reports_state ON reports(state,created_at);
CREATE TABLE rate_counters (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL);
-- Triggers run in the same SQLite write transaction as INSERT, including concurrent requests.
CREATE TRIGGER pairing_limits BEFORE INSERT ON pairings BEGIN
 SELECT CASE WHEN (SELECT COUNT(*) FROM pairings WHERE created_at >= NEW.created_at-86400) >= 100
  OR (SELECT COUNT(*) FROM pairings WHERE state='pending' AND expires_at>NEW.created_at) >= 20
  THEN RAISE(ABORT,'pairing_limit') END;
END;
CREATE TRIGGER report_limits BEFORE INSERT ON reports BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pairings WHERE id=NEW.installation_id AND state='approved'
  AND credential_expires_at>NEW.created_at) THEN RAISE(ABORT,'not_authorized') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM reports WHERE created_at>=NEW.created_at-86400)>=20
  OR (SELECT COUNT(*) FROM reports WHERE installation_id=NEW.installation_id AND created_at>=NEW.created_at-86400)>=5
  THEN RAISE(ABORT,'report_limit') END;
END;
