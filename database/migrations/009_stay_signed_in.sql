-- Staying signed in on a phone.
--
-- A sign-in now lasts 60 days and renews itself every time the app is
-- opened, so a rep opening GoMichi from the home screen isn't asked for a
-- password every time. A sign-in that long has to be something that can be
-- ended from anywhere: a phone gets lost, a laptop gets sold. Every sign-in
-- carries the account's session_version, and the server only accepts the
-- current one. Changing or resetting the password, or "Sign out on all
-- devices", adds one, which ends every sign-in made before it at once.
--
-- Sign-ins made before this change carry no version; they count as 0 and keep
-- working until they expire, so nobody is signed out by the update itself.

ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;
