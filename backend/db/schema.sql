-- Raw events table: stores original unreliable input
CREATE TABLE IF NOT EXISTS raw_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    raw_data TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    processed_at DATETIME,
    processing_status TEXT DEFAULT 'pending',
    error_message TEXT,
    UNIQUE(fingerprint)
);

-- Normalized events table: stores canonical format
CREATE TABLE IF NOT EXISTS normalized_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    raw_event_id INTEGER,
    client_id TEXT NOT NULL,
    metric TEXT NOT NULL,
    amount REAL NOT NULL,
    timestamp TEXT NOT NULL,
    fingerprint TEXT NOT NULL UNIQUE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (raw_event_id) REFERENCES raw_events(id)
);

-- Aggregation cache (optional, for performance)
CREATE TABLE IF NOT EXISTS aggregations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT,
    metric TEXT,
    total_amount REAL,
    event_count INTEGER,
    time_range_start TEXT,
    time_range_end TEXT,
    last_updated DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_normalized_client_metric ON normalized_events(client_id, metric);
CREATE INDEX IF NOT EXISTS idx_normalized_timestamp ON normalized_events(timestamp);
CREATE INDEX IF NOT EXISTS idx_raw_fingerprint ON raw_events(fingerprint);
CREATE INDEX IF NOT EXISTS idx_raw_status ON raw_events(processing_status);

