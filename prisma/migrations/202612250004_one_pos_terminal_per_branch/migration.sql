BEGIN;

LOCK TABLE pos_terminals, cash_shifts IN SHARE ROW EXCLUSIVE MODE;

-- Multiple open cash shifts need to be reconciled before their terminals can be archived.
DO $$
BEGIN
  IF EXISTS (
    SELECT terminal.branch_id
    FROM cash_shifts shift
    JOIN pos_terminals terminal ON terminal.terminal_id = shift.terminal_id
    WHERE shift.closed_at IS NULL
    GROUP BY terminal.branch_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Close extra open cash shifts before enforcing one POS terminal per branch.';
  END IF;
END $$;

ALTER TABLE pos_terminals ADD COLUMN archived_at timestamptz(3);

WITH ranked AS (
  SELECT terminal.terminal_id,
    row_number() OVER (
      PARTITION BY terminal.branch_id
      ORDER BY (shift.shift_id IS NOT NULL) DESC, terminal.is_active DESC,
        (upper(terminal.code) = 'Q1') DESC, terminal.code, terminal.terminal_id
    ) AS branch_rank
  FROM pos_terminals terminal
  LEFT JOIN cash_shifts shift ON shift.terminal_id = terminal.terminal_id AND shift.closed_at IS NULL
)
UPDATE pos_terminals terminal
SET archived_at = CURRENT_TIMESTAMP, is_active = false
FROM ranked
WHERE ranked.terminal_id = terminal.terminal_id AND ranked.branch_rank > 1;

UPDATE staff_assignments assignment
SET terminal_id = current_terminal.terminal_id
FROM pos_terminals archived_terminal
JOIN pos_terminals current_terminal
  ON current_terminal.branch_id = archived_terminal.branch_id AND current_terminal.archived_at IS NULL
WHERE assignment.terminal_id = archived_terminal.terminal_id
  AND assignment.branch_id = current_terminal.branch_id
  AND assignment.ended_at IS NULL
  AND archived_terminal.archived_at IS NOT NULL;

ALTER TABLE pos_terminals ADD CONSTRAINT pos_terminals_archived_inactive
  CHECK (archived_at IS NULL OR NOT is_active);
CREATE UNIQUE INDEX pos_terminals_one_current_per_branch_key
  ON pos_terminals (branch_id) WHERE archived_at IS NULL;

COMMIT;
