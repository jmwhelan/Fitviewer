ALTER TABLE reports ADD COLUMN updated_at INTEGER;
ALTER TABLE reports ADD COLUMN failure_code TEXT;
-- Hard safety ceilings remain until the retention/operator policies are reviewed.
CREATE TRIGGER report_capacity BEFORE INSERT ON reports BEGIN
 SELECT CASE WHEN (SELECT COUNT(*) FROM reports)>=1000 THEN RAISE(ABORT,'report_limit') END;
END;
CREATE TRIGGER pairing_capacity BEFORE INSERT ON pairings BEGIN
 SELECT CASE WHEN (SELECT COUNT(*) FROM pairings)>=1000 THEN RAISE(ABORT,'pairing_limit') END;
END;
