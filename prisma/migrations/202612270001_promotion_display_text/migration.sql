-- M07: benefit and hand-written rule text shown with a promotion. Display only: pricing never reads them.
ALTER TABLE promotions
  ADD COLUMN benefit_text TEXT NOT NULL DEFAULT '',
  ADD COLUMN rule_text TEXT NOT NULL DEFAULT '';
