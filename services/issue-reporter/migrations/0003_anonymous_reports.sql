-- Keep all existing report IDs/outcomes while removing the enrollment FK.
CREATE TABLE reports_anonymous (
 id TEXT PRIMARY KEY CHECK(length(id)=32),
 installation_id TEXT NOT NULL CHECK(installation_id='anonymous' OR length(installation_id)=32),
 event_id TEXT NOT NULL CHECK(length(event_id)=32),
 payload_hash TEXT NOT NULL CHECK(length(payload_hash)=64),
 body TEXT,
 created_at INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('reserved','in_flight','uncertain','created','needs_review')),
 issue_number INTEGER,
 updated_at INTEGER,
 failure_code TEXT,
 UNIQUE(installation_id,event_id)
);
INSERT INTO reports_anonymous SELECT id,installation_id,event_id,payload_hash,body,created_at,state,issue_number,updated_at,failure_code FROM reports;
DROP TABLE reports;
ALTER TABLE reports_anonymous RENAME TO reports;
CREATE INDEX reports_created ON reports(created_at);
CREATE INDEX reports_installation_created ON reports(installation_id,created_at);
CREATE INDEX reports_state ON reports(state,created_at);
CREATE INDEX reports_event ON reports(event_id);
-- Anonymous traffic has no trustworthy device identity. Enforce the existing
-- global cap, without inventing an enrollment or a client-held secret.
CREATE TRIGGER report_limits BEFORE INSERT ON reports BEGIN
 SELECT CASE WHEN NEW.installation_id<>'anonymous' AND NOT EXISTS(SELECT 1 FROM pairings WHERE id=NEW.installation_id AND state='approved'
  AND credential_expires_at>NEW.created_at) THEN RAISE(ABORT,'not_authorized') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM reports WHERE created_at>=NEW.created_at-86400)>=20
  OR (NEW.installation_id<>'anonymous' AND (SELECT COUNT(*) FROM reports WHERE installation_id=NEW.installation_id AND created_at>=NEW.created_at-86400)>=5)
  THEN RAISE(ABORT,'report_limit') END;
END;
CREATE TRIGGER report_unique_event BEFORE INSERT ON reports BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM reports WHERE event_id=NEW.event_id) THEN RAISE(ABORT,'duplicate_event') END;
END;
CREATE TRIGGER report_capacity BEFORE INSERT ON reports BEGIN
 SELECT CASE WHEN (SELECT COUNT(*) FROM reports)>=1000 THEN RAISE(ABORT,'report_limit') END;
END;
