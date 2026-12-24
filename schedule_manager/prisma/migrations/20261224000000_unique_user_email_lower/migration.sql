-- Enforce case-insensitive uniqueness on User.email to prevent concurrent pre-registration races.
CREATE UNIQUE INDEX "User_email_lower_key" ON "User" (lower("email"));
