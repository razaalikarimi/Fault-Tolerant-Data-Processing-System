# Architecture Overview

## System Design

```
┌─────────────┐
│   Clients   │ (Unreliable, various formats)
└──────┬──────┘
       │ HTTP POST /api/events
       ▼
┌─────────────────────────────────────┐
│      Event Ingestion API            │
│  - Accepts raw JSON                 │
│  - No schema validation upfront     │
└──────┬──────────────────────────────┘
       │
       ▼
┌─────────────────────────────────────┐
│    Normalization Layer              │
│  - Configurable field mapping       │
│  - Tolerant validation              │
│  - Handles missing/extra fields     │
└──────┬──────────────────────────────┘
       │
       ▼
┌─────────────────────────────────────┐
│    Fingerprint Generation           │
│  - SHA-256 hash of:                 │
│    client_id + metric + amount +    │
│    normalized_timestamp             │
└──────┬──────────────────────────────┘
       │
       ▼
┌─────────────────────────────────────┐
│    Deduplication Check              │
│  - Check normalized_events table    │
│  - If exists: return success        │
│    (idempotent)                     │
└──────┬──────────────────────────────┘
       │
       ▼
┌─────────────────────────────────────┐
│    Transaction Processing           │
│  1. Store raw_event (audit)         │
│  2. Store normalized_event          │
│  3. Update raw_event status         │
│  (All in single transaction)        │
└──────┬──────────────────────────────┘
       │
       ▼
┌─────────────────────────────────────┐
│      MongoDB Database               │
│  - raw_events collection (audit)    │
│  - normalized_events collection    │
│  - Unique index on fingerprint      │
└─────────────────────────────────────┘
       │
       ▼
┌─────────────────────────────────────┐
│    Aggregation API                  │
│  - Totals, counts, grouped stats    │
│  - Separate from ingestion          │
│  - Idempotent queries               │
└─────────────────────────────────────┘
```

## Key Design Decisions

### 1. Two-Table Storage Strategy
- **raw_events**: Stores original unreliable input for audit/recovery
- **normalized_events**: Stores canonical format for querying
- **Rationale**: Separation allows recovery from partial failures and maintains audit trail

### 2. Fingerprint-Based Deduplication
- **Method**: SHA-256 hash of normalized event data
- **Components**: client_id + metric + amount + normalized_timestamp
- **Rationale**: 
  - No reliable unique IDs from clients
  - Timestamps are normalized to ISO format for consistency
  - Database unique constraint prevents duplicates at DB level
  - Same logical event = same fingerprint (even on retry)

### 3. Transaction-Based Processing
- **Strategy**: Single transaction for raw + normalized storage
- **Failure Handling**: 
  - If transaction fails, raw_event remains with 'failed' status
  - On retry, system detects existing raw_event and attempts reprocessing
  - Fingerprint check prevents double-processing
- **Rationale**: Atomicity ensures consistency

### 4. Configurable Normalization
- **Method**: JSON configuration file with field mappings
- **Features**:
  - Multiple field name variations per target field
  - Type transformations
  - Default values for missing fields
- **Rationale**: No hardcoding per client, easy to extend

### 5. Idempotent Operations
- **Ingestion**: Same event (same fingerprint) returns success on retry
- **Aggregation**: Queries are read-only, safe to retry
- **Rationale**: Handles client retries gracefully

## Partial Failure Scenarios

### Scenario: DB Write Fails Mid-Request

**What happens:**
1. Event received and normalized ✓
2. Fingerprint generated ✓
3. Raw event stored with 'processing' status ✓
4. Transaction begins for normalized event ✗ (fails here)
5. Transaction rolls back
6. Raw event status updated to 'failed' with error message

**On Retry:**
1. Same event arrives
2. Normalization produces same fingerprint
3. System checks: normalized_event exists? No
4. System checks: raw_event exists? Yes (with 'failed' status)
5. System reuses raw_event_id and retries transaction
6. If successful: normalized_event created, raw_event status = 'success'
7. If fails again: raw_event remains with 'failed' status

**Safety Guarantees:**
- No data loss: raw_event is always stored
- No double processing: fingerprint unique constraint prevents duplicates
- Retry-safe: system can recover from any partial failure

## Trade-offs

### 1. Fingerprint Collision Risk
- **Risk**: Two different events could theoretically produce same fingerprint
- **Mitigation**: SHA-256 provides 2^256 possible values (extremely low collision probability)
- **Trade-off**: Acceptable for this use case; could add sequence number if needed

### 2. Timestamp Normalization
- **Approach**: Normalize all timestamps to ISO 8601
- **Trade-off**: Loses original timestamp precision/format
- **Rationale**: Necessary for consistent fingerprinting; original preserved in raw_event

### 3. No Distributed Locking
- **Current**: Single database instance
- **Limitation**: Won't work across multiple instances without coordination
- **Trade-off**: Simplicity vs. horizontal scalability
- **At Scale**: Would need distributed locking (Redis, etc.) or database-level locking

### 4. Synchronous Processing
- **Current**: Request waits for full processing
- **Trade-off**: Lower latency vs. higher throughput
- **At Scale**: Would move to async queue (RabbitMQ, Kafka) for better throughput

## Scalability Considerations

### What Would Break First at Scale?

1. **Database Connection Pool** (First bottleneck)
   - MongoDB connection pool exhaustion under high load
   - Would need PostgreSQL with connection pooling

2. **Single Transaction Lock**
   - High contention on normalized_events table
   - Would need partitioning or sharding

3. **Fingerprint Index**
   - Index size grows linearly
   - Would need periodic cleanup or archival

4. **Synchronous Processing**
   - Request timeout under high load
   - Would need async queue pattern

5. **Memory for Aggregations**
   - Large result sets consume memory
   - Would need pagination and streaming

