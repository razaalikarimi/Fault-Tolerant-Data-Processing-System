const { createFingerprint } = require('../utils/fingerprint');
const Normalizer = require('./normalizer');

class EventProcessor {
    constructor(db) {
        this.db = db;
        this.normalizer = new Normalizer();
        this.simulateFailure = false;
    }

    async processEvent(rawEvent) {
        const normalizationResult = this.normalizer.normalize(rawEvent);
        
        if (!normalizationResult.success) {
            return {
                success: false,
                error: normalizationResult.error,
                stage: 'normalization'
            };
        }

        const normalized = normalizationResult.normalized;
        const fingerprint = createFingerprint(normalized);

        const rawEventsCollection = this.db.collection('raw_events');
        const normalizedEventsCollection = this.db.collection('normalized_events');

        const existingEvent = await normalizedEventsCollection.findOne(
            { fingerprint: fingerprint },
            { projection: { _id: 1, raw_event_id: 1 } }
        );

        if (existingEvent) {
            return {
                success: true,
                duplicate: true,
                message: 'Event already processed',
                normalized_event_id: existingEvent._id.toString()
            };
        }

        const existingRaw = await rawEventsCollection.findOne(
            { fingerprint: fingerprint },
            { projection: { _id: 1, processing_status: 1 } }
        );

        let rawEventId;
        if (existingRaw) {
            rawEventId = existingRaw._id;
            await rawEventsCollection.updateOne(
                { _id: rawEventId },
                { 
                    $set: { 
                        processing_status: 'processing',
                        error_message: null
                    } 
                }
            );
        } else {
            const rawData = JSON.stringify(rawEvent);
            const now = new Date();
            const result = await rawEventsCollection.insertOne({
                raw_data: rawData,
                fingerprint: fingerprint,
                processing_status: 'processing',
                created_at: now,
                processed_at: null,
                error_message: null
            });
            rawEventId = result.insertedId;
        }

        if (this.simulateFailure) {
            throw new Error('Simulated database failure');
        }

        try {
            let isDuplicate = false;
            await this.db.transaction(async (transactionDb) => {
                const rawColl = transactionDb.collection('raw_events');
                const normColl = transactionDb.collection('normalized_events');
                const now = new Date();

                try {
                    await normColl.insertOne({
                        raw_event_id: rawEventId,
                        client_id: normalized.client_id,
                        metric: normalized.metric,
                        amount: normalized.amount,
                        timestamp: normalized.timestamp,
                        fingerprint: fingerprint,
                        created_at: now
                    });
                } catch (insertError) {
                    if (insertError.code === 11000) {
                        const existing = await normColl.findOne({ fingerprint: fingerprint });
                        if (existing) {
                            isDuplicate = true;
                            await rawColl.updateOne(
                                { _id: rawEventId },
                                { 
                                    $set: { 
                                        processing_status: 'success',
                                        processed_at: now
                                    } 
                                }
                            );
                            return;
                        }
                    }
                    throw insertError;
                }

                await rawColl.updateOne(
                    { _id: rawEventId },
                    { 
                        $set: { 
                            processing_status: 'success',
                            processed_at: now
                        } 
                    }
                );
            });

            if (isDuplicate) {
                return {
                    success: true,
                    duplicate: true,
                    message: 'Event already processed',
                    normalized_event_id: rawEventId.toString()
                };
            }

            return {
                success: true,
                normalized_event_id: rawEventId.toString(),
                normalized
            };
        } catch (error) {
            await rawEventsCollection.updateOne(
                { _id: rawEventId },
                { 
                    $set: { 
                        processing_status: 'failed',
                        error_message: error.message
                    } 
                }
            );

            return {
                success: false,
                error: error.message,
                stage: 'database',
                raw_event_id: rawEventId.toString(),
                retry_possible: true
            };
        }
    }

    setSimulateFailure(enabled) {
        this.simulateFailure = enabled;
    }
}

module.exports = EventProcessor;
