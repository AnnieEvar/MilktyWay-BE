-- Staff phone is contact information, not a credential or a customer identity.
ALTER TABLE users ADD COLUMN phone VARCHAR(10);
ALTER TABLE users ADD CONSTRAINT users_phone_check
  CHECK (phone IS NULL OR phone ~ '^0[0-9]{9}$');
