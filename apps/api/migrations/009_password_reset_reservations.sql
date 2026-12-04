-- US-001.03: short-lived ownership of hashing work, without holding a SQL lock.
-- Existing recovery proofs remain valid; interrupted work can be retried after expiry.
ALTER TABLE password_recovery_challenges
  ADD COLUMN reset_reservation_id uuid,
  ADD COLUMN reset_reserved_until timestamptz,
  ADD CONSTRAINT password_recovery_reset_reservation_pair
    CHECK ((reset_reservation_id IS NULL) = (reset_reserved_until IS NULL));
