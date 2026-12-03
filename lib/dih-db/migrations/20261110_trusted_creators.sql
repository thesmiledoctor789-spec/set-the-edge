CREATE TABLE IF NOT EXISTS sessions (sid varchar PRIMARY KEY, sess jsonb NOT NULL, expire timestamp NOT NULL);
CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON sessions(expire);
CREATE TABLE IF NOT EXISTS users (id varchar PRIMARY KEY DEFAULT gen_random_uuid(), email varchar UNIQUE,
first_name varchar,last_name varchar,profile_image_url varchar,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE creators ADD COLUMN IF NOT EXISTS youtube_url text NOT NULL DEFAULT '';
ALTER TABLE creators ADD COLUMN IF NOT EXISTS patreon_url text NOT NULL DEFAULT '';
ALTER TABLE creators ADD COLUMN IF NOT EXISTS x_url text NOT NULL DEFAULT '';
ALTER TABLE creators ADD COLUMN IF NOT EXISTS backfill_floor integer NOT NULL DEFAULT 2026 CHECK(backfill_floor IN (2024,2026));
ALTER TABLE creators ADD COLUMN IF NOT EXISTS creator_access_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS creator_emails (email text PRIMARY KEY CHECK(email=lower(trim(email))),creator_id integer NOT NULL REFERENCES creators(id) ON DELETE CASCADE, user_id varchar REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS creator_emails_creator ON creator_emails(creator_id);
CREATE TABLE IF NOT EXISTS creator_avatar_uploads (object_path text PRIMARY KEY, creator_id integer NOT NULL REFERENCES creators(id) ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT now(), completed boolean NOT NULL DEFAULT false);
ALTER TABLE bets ADD COLUMN IF NOT EXISTS release_at timestamptz;
ALTER TABLE bets ADD COLUMN IF NOT EXISTS entry_origin text NOT NULL DEFAULT 'imported';
ALTER TABLE bets ADD COLUMN IF NOT EXISTS units double precision NOT NULL DEFAULT 1 CHECK(units BETWEEN 0.1 AND 10 AND round((units*10)::numeric)=(units*10)::numeric);
ALTER TABLE bets ADD COLUMN IF NOT EXISTS odds_taken double precision;
ALTER TABLE bets ADD COLUMN IF NOT EXISTS taken_book text;
ALTER TABLE bets ADD COLUMN IF NOT EXISTS price_verification text;
INSERT INTO creators(name,slug,bio,creator_access_enabled) VALUES ('Rob (ProFanatics)','profanatics','',false) ON CONFLICT(slug) DO NOTHING;
