/**
 * Idempotent schema bootstrap.
 *
 * When the app runs against the embedded PGlite database (no DATABASE_URL) we
 * create the schema on first use. External Postgres deployments should keep
 * using `drizzle-kit push`; these statements are `IF NOT EXISTS` so they are
 * safe to run anywhere.
 */
export const DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS tracks (
    id serial PRIMARY KEY,
    source_url text NOT NULL,
    video_id text,
    title text NOT NULL,
    channel text,
    thumbnail_url text,
    duration_sec double precision,
    status text NOT NULL DEFAULT 'queued',
    progress integer NOT NULL DEFAULT 0,
    stage text NOT NULL DEFAULT 'queued',
    log_text text NOT NULL DEFAULT '',
    error text,
    file_name text,
    file_size integer,
    bitrate_kbps integer,
    source text NOT NULL DEFAULT 'youtube',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS tracks_created_at_idx ON tracks (created_at)`,
  `CREATE INDEX IF NOT EXISTS tracks_video_id_idx ON tracks (video_id)`,
  `CREATE TABLE IF NOT EXISTS clips (
    id serial PRIMARY KEY,
    track_id integer NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    title text NOT NULL,
    start_ms integer NOT NULL,
    end_ms integer NOT NULL,
    duration_ms integer NOT NULL,
    fade_in_ms integer NOT NULL DEFAULT 0,
    fade_out_ms integer NOT NULL DEFAULT 0,
    gain_db double precision NOT NULL DEFAULT 0,
    normalized boolean NOT NULL DEFAULT false,
    bitrate_kbps integer NOT NULL DEFAULT 192,
    file_name text NOT NULL,
    file_size integer NOT NULL DEFAULT 0,
    speaker text,
    auto_generated boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS clips_track_id_idx ON clips (track_id)`,
  `CREATE TABLE IF NOT EXISTS speaker_segments (
    id serial PRIMARY KEY,
    track_id integer NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    speaker text NOT NULL,
    start_ms integer NOT NULL,
    end_ms integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS speaker_segments_track_id_idx ON speaker_segments (track_id)`,
  `CREATE TABLE IF NOT EXISTS drive_uploads (
    id serial PRIMARY KEY,
    track_id integer REFERENCES tracks(id) ON DELETE CASCADE,
    clip_id integer REFERENCES clips(id) ON DELETE CASCADE,
    kind text NOT NULL,
    name text NOT NULL,
    drive_file_id text,
    folder_id text,
    web_view_link text,
    bytes integer NOT NULL DEFAULT 0,
    status text NOT NULL DEFAULT 'pending',
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS drive_uploads_track_id_idx ON drive_uploads (track_id)`,
  `CREATE INDEX IF NOT EXISTS drive_uploads_status_idx ON drive_uploads (status)`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    key text PRIMARY KEY,
    value text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
];

/** Column-level upgrades for databases created by earlier versions. */
export const DDL_UPGRADES: string[] = [
  `ALTER TABLE clips ADD COLUMN IF NOT EXISTS speaker text`,
  `ALTER TABLE clips ADD COLUMN IF NOT EXISTS auto_generated boolean NOT NULL DEFAULT false`,
];
