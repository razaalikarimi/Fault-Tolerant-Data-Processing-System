# Key Code Snippets

This document highlights the critical implementation details for the fault-tolerant data processing system.

## 1. Normalization (Tolerant & Configurable)

**File**: `backend/services/normalizer.js`

```javascript
normalize(rawEvent, clientConfig = 'default') {
    const config = this.mapping[clientConfig] || this.mapping.default;
    const normalized = {};
    const errors = [];

    // Extract each required field
    for (const [targetField, fieldConfig] of Object.entries(config)) {
        const value = this.extractField(rawEvent, fieldConfig);
        
        if (value === null && fieldConfig.required) {
            errors.push(`Missing required field: ${targetField}`);
            continue;
        }

        // Apply transformation if needed
        normalized[targetField] = this.transformValue(value, fieldConfig);
    }

    // Ensure timestamp is always present and normalized
    if (!normalized.timestamp) {
        normalized.timestamp = new Date().toISOString();
    } else {
        normalized.timestamp = normalizeTimestamp(normalized.timestamp);
    }

    // Ensure amount is a number
    if (normalized.amount === null || normalized.amount === undefined) {
        normalized.amount = 0;
    }

    return {
        success: true,
        normalized,
        errors: errors.length > 0 ? errors : undefined
    };
}
```

**Key Features:**
- Tries multiple field name variations (from config)
- Uses defaults for missing non-critical fields
- Applies type transformations
- Returns errors but doesn't fail on extra fields

---

## 2. Deduplication (Fingerprint-Based)

**File**: `backend/utils/fingerprint.js`

```javascript
function createFingerprint(normalizedEvent) {
    const { client_id, metric, amount, timestamp } = normalizedEvent;
    
    // Normalize timestamp to ISO format for consistency
    const normalizedTimestamp = normalizeTimestamp(timestamp);
    
    // Create deterministic string representation
    const fingerprintData = `${client_id}|${metric}|${amount}|${normalizedTimestamp}`;
    
    // Generate SHA-256 hash
    return crypto.createHash('sha256').update(fingerprintData).digest('hex');
}
```

**File**: `backend/services/eventProcessor.js` (deduplication check)

```javascript
// Step 2: Check for duplicate (idempotency)
const existingEvent = await this.db.get(
    'SELECT id, raw_event_id FROM normalized_events WHERE fingerprint = ?',
    [fingerprint]
);

if (existingEvent) {
    // Already processed - return success (idempotent)
    return {
        success: true,
        duplicate: true,
        message: 'Event already processed',
        normalized_event_id: existingEvent.id
    };
}
```

**Key Features:**
- Deterministic fingerprint from normalized data
- Database unique constraint as safety net
- Idempotent response (same event = success)

---

## 3. Partial Failure Handling (Transaction Safety)

**File**: `backend/services/eventProcessor.js`

```javascript
async processEvent(rawEvent) {
    // ... normalization and fingerprint generation ...

    // Step 3: Store raw event first (for audit trail and recovery)
    const rawData = JSON.stringify(rawEvent);
    const result = await this.db.run(
        `INSERT INTO raw_events (raw_data, fingerprint, processing_status) 
         VALUES (?, ?, ?)`,
        [rawData, fingerprint, 'processing']
    );
    rawEventId = result.lastID;

    // Step 4: Simulate failure if enabled (for testing)
    if (this.simulateFailure) {
        throw new Error('Simulated database failure');
    }

    // Step 5: Store normalized event in transaction
    try {
        await this.db.transaction(async (db) => {
            // Insert normalized event
            await db.run(
                `INSERT INTO normalized_events 
                 (raw_event_id, client_id, metric, amount, timestamp, fingerprint) 
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [
                    rawEventId,
                    normalized.client_id,
                    normalized.metric,
                    normalized.amount,
                    normalized.timestamp,
                    fingerprint
                ]
            );

            // Update raw event status
            await db.run(
                'UPDATE raw_events SET processing_status = ?, processed_at = CURRENT_TIMESTAMP WHERE id = ?',
                ['success', rawEventId]
            );
        });

        return {
            success: true,
            normalized_event_id: rawEventId,
            normalized
        };
    } catch (error) {
        // Transaction failed - update raw event with error
        await this.db.run(
            'UPDATE raw_events SET processing_status = ?, error_message = ? WHERE id = ?',
            ['failed', error.message, rawEventId]
        );

        return {
            success: false,
            error: error.message,
            stage: 'database',
            raw_event_id: rawEventId,
            retry_possible: true
        };
    }
}
```

**Key Features:**
- Raw event stored BEFORE transaction (recovery point)
- Normalized event stored IN transaction (atomicity)
- On failure: raw event marked as 'failed' with error
- On retry: system detects existing raw event and retries

---

## 4. Retry Detection & Recovery

**File**: `backend/services/eventProcessor.js`

```javascript
// Check if raw event with same fingerprint exists (retry scenario)
const existingRaw = await this.db.get(
    'SELECT id, processing_status FROM raw_events WHERE fingerprint = ?',
    [fingerprint]
);

let rawEventId;
if (existingRaw) {
    rawEventId = existingRaw.id;
    // Update status to processing
    await this.db.run(
        'UPDATE raw_events SET processing_status = ?, error_message = NULL WHERE id = ?',
        ['processing', rawEventId]
    );
} else {
    // Store raw event first (for audit trail and recovery)
    const rawData = JSON.stringify(rawEvent);
    const result = await this.db.run(
        `INSERT INTO raw_events (raw_data, fingerprint, processing_status) 
         VALUES (?, ?, ?)`,
        [rawData, fingerprint, 'processing']
    );
    rawEventId = result.lastID;
}
```

**Key Features:**
- Detects existing raw event by fingerprint
- Reuses raw_event_id on retry
- Updates status to track retry attempts
- Prevents duplicate raw_event entries

---

## 5. Aggregation (Idempotent Queries)

**File**: `backend/services/aggregator.js`

```javascript
async getTotal(clientId = null, metric = null, timeRange = null) {
    let query = 'SELECT SUM(amount) as total FROM normalized_events WHERE 1=1';
    const params = [];

    if (clientId) {
        query += ' AND client_id = ?';
        params.push(clientId);
    }

    if (metric) {
        query += ' AND metric = ?';
        params.push(metric);
    }

    if (timeRange) {
        if (timeRange.start) {
            query += ' AND timestamp >= ?';
            params.push(timeRange.start);
        }
        if (timeRange.end) {
            query += ' AND timestamp <= ?';
            params.push(timeRange.end);
        }
    }

    const result = await this.db.get(query, params);
    return {
        total: result?.total || 0,
        client_id: clientId,
        metric: metric,
        time_range: timeRange
    };
}
```

**Key Features:**
- Read-only queries (idempotent)
- Flexible filtering (client, metric, time range)
- Safe to retry (no side effects)

---

## 6. Database Transaction Implementation

**File**: `backend/db/database.js`

```javascript
async transaction(callback) {
    return new Promise((resolve, reject) => {
        this.db.serialize(() => {
            this.db.run('BEGIN TRANSACTION', (beginErr) => {
                if (beginErr) {
                    reject(beginErr);
                    return;
                }
                
                callback(this)
                    .then(() => {
                        this.db.run('COMMIT', (commitErr) => {
                            if (commitErr) {
                                this.db.run('ROLLBACK', () => reject(commitErr));
                            } else {
                                resolve();
                            }
                        });
                    })
                    .catch((err) => {
                        this.db.run('ROLLBACK', (rollbackErr) => {
                            reject(err);
                        });
                    });
            });
        });
    });
}
```

**Key Features:**
- Atomic operations (all-or-nothing)
- Automatic rollback on error
- Proper error handling

---

## 7. Failure Simulation (Testing)

**File**: `backend/services/eventProcessor.js`

```javascript
setSimulateFailure(enabled) {
    this.simulateFailure = enabled;
}
```

**File**: `backend/routes/events.js`

```javascript
router.post('/config/simulate-failure', (req, res) => {
    const enabled = req.body.enabled === true;
    eventProcessor.setSimulateFailure(enabled);
    res.json({
        success: true,
        message: `Failure simulation ${enabled ? 'enabled' : 'disabled'}`,
        simulate_failure: enabled
    });
});
```

**Key Features:**
- Toggle for testing retry behavior
- Throws error at critical point (before transaction commit)
- Allows testing of failure recovery

---

## Database Schema Highlights

**File**: `backend/db/schema.sql`

```sql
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
```

**Key Features:**
- Two-table design (raw + normalized)
- Unique constraint on fingerprint (prevents duplicates)
- Status tracking in raw_events
- Foreign key relationship for audit trail

