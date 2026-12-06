ALTER TABLE redemption_codes ADD COLUMN revoked_by TEXT REFERENCES users(id);
ALTER TABLE redemption_codes ADD COLUMN revoke_reason TEXT;

-- Revocation and its entitlement change are one atomic statement.
CREATE TRIGGER redemption_revoke AFTER UPDATE OF revoked_at ON redemption_codes
WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
BEGIN
 UPDATE entitlements SET status='revoked' WHERE id='redeem:' || NEW.id;
 INSERT INTO audit_events(id,user_id,event_type,subject_type,subject_id,metadata_json,created_at)
 VALUES('revoke:' || NEW.id,NEW.revoked_by,'redemption_revoked','redemption_code',NEW.id,
 json_object('reason',NEW.revoke_reason),NEW.revoked_at);
END;
