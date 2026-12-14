import {
  pgTable,
  serial,
  text,
  integer,
  doublePrecision,
  boolean,
  timestamp,
  index,
} from "drizzle-orm/pg-core";

/**
 * A downloaded + mp3-converted audio source (usually a YouTube video).
 */
export const tracks = pgTable(
  "tracks",
  {
    id: serial("id").primaryKey(),
    sourceUrl: text("source_url").notNull(),
    videoId: text("video_id"),
    title: text("title").notNull(),
    channel: text("channel"),
    thumbnailUrl: text("thumbnail_url"),
    durationSec: doublePrecision("duration_sec"),
    /** queued | fetching | downloading | converting | ready | failed */
    status: text("status").notNull().default("queued"),
    progress: integer("progress").notNull().default(0),
    stage: text("stage").notNull().default("queued"),
    logText: text("log_text").notNull().default(""),
    error: text("error"),
    fileName: text("file_name"),
    fileSize: integer("file_size"),
    bitrateKbps: integer("bitrate_kbps"),
    source: text("source").notNull().default("youtube"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("tracks_created_at_idx").on(table.createdAt)],
);

/**
 * A manually cut mp3 slice of a track.
 */
export const clips = pgTable(
  "clips",
  {
    id: serial("id").primaryKey(),
    trackId: integer("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    startMs: integer("start_ms").notNull(),
    endMs: integer("end_ms").notNull(),
    durationMs: integer("duration_ms").notNull(),
    fadeInMs: integer("fade_in_ms").notNull().default(0),
    fadeOutMs: integer("fade_out_ms").notNull().default(0),
    gainDb: doublePrecision("gain_db").notNull().default(0),
    normalized: boolean("normalized").notNull().default(false),
    bitrateKbps: integer("bitrate_kbps").notNull().default(192),
    fileName: text("file_name").notNull(),
    fileSize: integer("file_size").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("clips_track_id_idx").on(table.trackId)],
);

export type Track = typeof tracks.$inferSelect;
export type Clip = typeof clips.$inferSelect;
