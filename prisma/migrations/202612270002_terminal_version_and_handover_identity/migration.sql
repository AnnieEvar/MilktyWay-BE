ALTER TABLE pos_terminals ADD COLUMN lock_version INTEGER NOT NULL DEFAULT 0
  CHECK (lock_version >= 0);

-- Employee codes are stable identifiers; retain them with the existing handover.
UPDATE cash_shifts AS s
SET handover = jsonb_set(s.handover, '{reviewerEmployeeCode}', to_jsonb(u.employee_code))
FROM users AS u
WHERE s.handover->>'reviewerId' = u.user_id::text
  AND NOT (s.handover ? 'reviewerEmployeeCode');

UPDATE cash_shifts AS s
SET handover = jsonb_set(s.handover, '{lastRejection,reviewerEmployeeCode}', to_jsonb(u.employee_code))
FROM users AS u
WHERE s.handover->'lastRejection'->>'reviewerId' = u.user_id::text
  AND NOT (s.handover->'lastRejection' ? 'reviewerEmployeeCode');
