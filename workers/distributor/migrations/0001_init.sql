CREATE TABLE supply_points (
	supply_point_id TEXT PRIMARY KEY,
	chain TEXT NOT NULL,
	store_id TEXT NOT NULL,
	name TEXT NOT NULL,
	address TEXT,
	detail_url TEXT,
	lat REAL NOT NULL,
	lng REAL NOT NULL,
	status TEXT NOT NULL,
	first_seen_at TEXT,
	last_seen_at TEXT,
	closed_detected_at TEXT,
	mart_version TEXT NOT NULL,
	sync_version TEXT NOT NULL
);

CREATE INDEX supply_points_lat_lng ON supply_points (lat, lng);
CREATE INDEX supply_points_chain ON supply_points (chain);

-- current_version / pending_version / pending_chunks / pending_count / pending_started_at
CREATE TABLE meta (
	key TEXT PRIMARY KEY,
	value TEXT
);

CREATE TABLE sync_chunks (
	version TEXT NOT NULL,
	chunk INTEGER NOT NULL,
	done_at TEXT NOT NULL,
	PRIMARY KEY (version, chunk)
);
