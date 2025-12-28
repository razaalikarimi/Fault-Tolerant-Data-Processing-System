# Fault-Tolerant Data Ingestion & Processing System

A production-ready system for ingesting, normalizing, and aggregating unreliable event data from multiple external clients.

## Quick Start

### Prerequisites

- **MongoDB**: Ensure MongoDB is running on `mongodb://localhost:27017`
  - Default connection string: `mongodb://localhost:27017`
  - Database name: `events_db` (created automatically)

### Backend

```bash
cd backend
npm install
npm start
```

Server runs on `http://localhost:3001`

**Note**: The backend will automatically connect to MongoDB and create necessary indexes on startup.

### Frontend

```bash
cd frontend
npm install
npm start
```

Frontend runs on `http://localhost:3000`

## Project Structure

```
.
├── backend/
│   ├── config/
│   │   └── normalization-mapping.json  # Configurable field mappings
│   ├── db/
│   │   └── database.js                  # MongoDB wrapper with transactions
│   ├── routes/
│   │   └── events.js                    # API endpoints
│   ├── services/
│   │   ├── eventProcessor.js            # Core processing logic
│   │   ├── normalizer.js                # Normalization service
│   │   └── aggregator.js                # Aggregation queries
│   ├── utils/
│   │   └── fingerprint.js               # Deduplication fingerprinting
│   └── server.js                         # Express server
│
├── frontend/
│   ├── src/
│   │   ├── App.js                       # Main React component
│   │   ├── index.js
│   │   └── index.css
│   └── public/
│
├── ARCHITECTURE.md                      # Detailed architecture documentation
└── README.md                            # This file
```

## API Endpoints

### Event Ingestion
- `POST /api/events` - Submit raw event

### Query Events
- `GET /api/events/processed` - Get successfully processed events
- `GET /api/events/failed` - Get failed/rejected events

### Aggregation
- `GET /api/aggregate/total?client_id=X&metric=Y` - Get total amount
- `GET /api/aggregate/count?client_id=X&metric=Y` - Get event count
- `GET /api/aggregate/stats?client_id=X` - Get grouped statistics

### Configuration
- `POST /api/config/simulate-failure` - Toggle DB failure simulation

## Design Decisions

### Normalization
- **Configurable mapping**: Field mappings defined in JSON config, not hardcoded
- **Tolerant validation**: Missing fields use defaults; extra fields ignored
- **Multiple field name support**: Tries variations (e.g., `client_id`, `clientId`, `client`)

### Deduplication
- **Fingerprint-based**: SHA-256 hash of normalized event data
- **Components**: `client_id + metric + amount + normalized_timestamp`
- **Database constraint**: Unique constraint on fingerprint prevents duplicates
- **Idempotent**: Same event returns success on retry

### Failure Handling
- **Two-phase storage**: Raw event stored first, then normalized event in transaction
- **Status tracking**: Raw events track processing status (`pending`, `processing`, `success`, `failed`)
- **Retry detection**: System detects existing raw events and retries processing
- **Transaction safety**: All-or-nothing atomicity for normalized event creation

---

## Required Answers

### 1. What assumptions were made?

**Assumptions:**
1. **Event semantics**: Events with identical `client_id + metric + amount + timestamp` are considered duplicates, even if other fields differ. This assumes the business logic treats these as the same logical event.

2. **Timestamp precision**: Timestamps are normalized to ISO 8601 format. Assumes millisecond precision is sufficient and original format doesn't need preservation (though original is kept in `raw_events`).

3. **Amount equality**: Two events with same `client_id`, `metric`, `timestamp` but slightly different amounts (e.g., 100.0 vs 100.00) are treated as different events. Assumes floating-point equality is acceptable.

4. **Single instance**: System designed for single database instance. Assumes no concurrent processing across multiple application instances without coordination.

5. **Client behavior**: Assumes clients will retry failed requests, but doesn't guarantee exactly-once delivery without idempotency keys from clients.

6. **Data volume**: Initial design assumes moderate volume. MongoDB chosen for flexibility and scalability.

7. **Network reliability**: Assumes network failures are handled at HTTP level (client retries). Application doesn't implement retry logic itself.

8. **Schema evolution**: Assumes normalization config can be updated without breaking existing data (backward compatible field mappings).

---

### 2. How double counting is prevented?

**Multi-layer deduplication strategy:**

1. **Fingerprint Generation**
   - Creates deterministic SHA-256 hash from normalized event data
   - Components: `client_id + metric + amount + normalized_timestamp`
   - Same logical event always produces same fingerprint

2. **Database Unique Constraint**
   - `normalized_events.fingerprint` has UNIQUE constraint
   - Database enforces uniqueness at storage level
   - Prevents duplicate inserts even under race conditions

3. **Application-Level Check**
   - Before inserting, system queries for existing fingerprint
   - If found, returns success immediately (idempotent response)
   - Avoids unnecessary database operations

4. **Transaction Isolation**
   - All inserts happen within database transaction
   - Transaction isolation prevents concurrent duplicate inserts
   - If two requests arrive simultaneously, one will succeed, one will fail on constraint

5. **Retry Handling**
   - On retry, same fingerprint is generated
   - System detects existing normalized_event and returns success
   - No duplicate processing occurs

**Example Flow:**
```
Request 1: Event A → Fingerprint F1 → Insert → Success
Request 2: Event A (retry) → Fingerprint F1 → Check exists → Return success (no insert)
Request 3: Event B (different) → Fingerprint F2 → Insert → Success
```

**Edge Cases Handled:**
- **Race condition**: Two identical events arrive simultaneously → Database constraint ensures only one succeeds
- **Partial failure retry**: Event stored in raw_events but normalized_event failed → On retry, fingerprint check prevents duplicate normalized_event
- **Timestamp variations**: Timestamps normalized to ISO format, so "2024-01-01T00:00:00Z" and "2024-01-01T00:00:00.000Z" produce same fingerprint

---

### 3. What happens if DB fails mid-request?

**Failure Scenario:**
```
1. Event received ✓
2. Event normalized ✓
3. Fingerprint generated ✓
4. Raw event stored with status='processing' ✓
5. Transaction begins for normalized_event ✗ (DB fails here)
6. Transaction rolls back
7. Raw event status updated to 'failed' with error message
```

**What is preserved:**
- ✅ Raw event data is stored (in `raw_events` table)
- ✅ Fingerprint is stored (for retry detection)
- ✅ Error message is recorded
- ✅ Timestamp of failure is recorded

**What is NOT created:**
- ❌ Normalized event (transaction rolled back)
- ❌ Aggregation data (depends on normalized events)

**On Client Retry:**
```
1. Same event arrives
2. Normalization produces same fingerprint
3. Check normalized_events: Not found
4. Check raw_events: Found with status='failed'
5. Reuse raw_event_id
6. Retry transaction:
   - Insert normalized_event
   - Update raw_event status to 'success'
7. If successful: Event now fully processed
8. If fails again: Raw event remains with 'failed' status
```

**Safety Guarantees:**
- ✅ **No data loss**: Raw event always persisted before transaction
- ✅ **No double processing**: Fingerprint unique constraint prevents duplicate normalized_events
- ✅ **Recoverable**: System can retry processing from raw_event
- ✅ **Auditable**: All failures logged in raw_events table

**Transaction Design:**
- Raw event stored OUTSIDE transaction (for recovery)
- Normalized event stored INSIDE transaction (for atomicity)
- If transaction fails, raw event provides recovery point
- If transaction succeeds, both tables updated atomically

**Why this works:**
The two-phase approach (raw first, then normalized in transaction) ensures:
1. We never lose the original data
2. We can retry processing without client resending
3. Database constraint prevents duplicates even on concurrent retries
4. System remains consistent (either fully processed or not)

---

### 4. What would break first at scale?

**Bottlenecks in order of failure:**

#### 1. **Database Connection & Concurrency** (First to break)
- **Current**: MongoDB with single connection pool
- **Problem**: Connection pool exhaustion under high load
- **Symptom**: Requests timeout, connection errors
- **At Scale**: Need connection pooling configuration, replica set for read scaling
- **Impact**: High - system becomes unusable

#### 2. **Transaction Lock Contention** (Second)
- **Current**: Single transaction per event, locks normalized_events table
- **Problem**: High write contention on same table
- **Symptom**: Slow inserts, increasing latency
- **At Scale**: 
  - Partition normalized_events by client_id or time
  - Use database-level locking (SELECT FOR UPDATE)
  - Consider eventual consistency for aggregations
- **Impact**: High - throughput degrades significantly

#### 3. **Fingerprint Index Size** (Third)
- **Current**: B-tree index on fingerprint (grows linearly)
- **Problem**: Index becomes large, queries slow down
- **Symptom**: Slower duplicate checks, slower inserts
- **At Scale**:
  - Partition index by time range
  - Archive old events to separate tables
  - Consider Bloom filters for fast negative checks
- **Impact**: Medium - gradual degradation

#### 4. **Synchronous Processing Model** (Fourth)
- **Current**: Request waits for full processing
- **Problem**: Under high load, requests timeout
- **Symptom**: HTTP 504 errors, client retries increase load
- **At Scale**:
  - Move to async queue (RabbitMQ, Kafka)
  - Return 202 Accepted immediately
  - Process in background workers
- **Impact**: Medium - user experience degrades

#### 5. **Memory for Aggregations** (Fifth)
- **Current**: Load all results into memory
- **Problem**: Large result sets consume memory
- **Symptom**: Out of memory errors, slow queries
- **At Scale**:
  - Implement pagination (LIMIT/OFFSET or cursor-based)
  - Stream results instead of loading all
  - Use materialized views for common aggregations
- **Impact**: Low-Medium - affects specific queries

#### 6. **Single Application Instance** (Architectural)
- **Current**: Single Node.js process
- **Problem**: Can't scale horizontally without coordination
- **Symptom**: CPU/memory limits, single point of failure
- **At Scale**:
  - Multiple instances with load balancer
  - Distributed locking (Redis) for deduplication
  - Shared database connection pool
- **Impact**: High - prevents horizontal scaling

**Recommended Scaling Path:**
1. **Immediate**: Migrate to PostgreSQL
2. **Short-term**: Add connection pooling, implement pagination
3. **Medium-term**: Move to async queue, add horizontal scaling
4. **Long-term**: Partition database, implement materialized views, add caching layer

**Monitoring to Add:**
- Database connection pool utilization
- Transaction lock wait time
- Fingerprint index size and query performance
- Request queue depth (if async)
- Memory usage for aggregations

---

## Testing the System

### Test Normalization
```bash
# Standard format
curl -X POST http://localhost:3001/api/events \
  -H "Content-Type: application/json" \
  -d '{"client_id":"client1","metric":"purchase","amount":100,"timestamp":"2024-01-01T00:00:00Z"}'

# Alternative format
curl -X POST http://localhost:3001/api/events \
  -H "Content-Type: application/json" \
  -d '{"clientId":"client2","type":"sale","value":250,"date":"2024-01-01T00:00:00Z"}'
```

### Test Deduplication
```bash
# Submit same event twice
curl -X POST http://localhost:3001/api/events \
  -H "Content-Type: application/json" \
  -d '{"client_id":"client1","metric":"purchase","amount":100,"timestamp":"2024-01-01T00:00:00Z"}'

# Second request should return success (idempotent)
curl -X POST http://localhost:3001/api/events \
  -H "Content-Type: application/json" \
  -d '{"client_id":"client1","metric":"purchase","amount":100,"timestamp":"2024-01-01T00:00:00Z"}'
```

### Test Failure Simulation
```bash
# Enable failure simulation
curl -X POST http://localhost:3001/api/config/simulate-failure \
  -H "Content-Type: application/json" \
  -d '{"enabled":true}'

# Submit event (will fail)
curl -X POST http://localhost:3001/api/events \
  -H "Content-Type: application/json" \
  -d '{"client_id":"client1","metric":"purchase","amount":100,"timestamp":"2024-01-01T00:00:00Z"}'

# Disable failure simulation
curl -X POST http://localhost:3001/api/config/simulate-failure \
  -H "Content-Type: application/json" \
  -d '{"enabled":false}'

# Retry same event (should succeed now)
curl -X POST http://localhost:3001/api/events \
  -H "Content-Type: application/json" \
  -d '{"client_id":"client1","metric":"purchase","amount":100,"timestamp":"2024-01-01T00:00:00Z"}'
```

## License

This is a demonstration project for educational purposes.

#   F a u l t - T o l e r a n t - D a t a - P r o c e s s i n g - S y s t e m  
 