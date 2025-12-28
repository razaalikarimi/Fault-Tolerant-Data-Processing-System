class Aggregator {
    constructor(db) {
        this.db = db;
    }

    async getTotal(clientId = null, metric = null, timeRange = null) {
        const collection = this.db.collection('normalized_events');
        
        const matchStage = {};
        
        if (clientId) {
            matchStage.client_id = clientId;
        }
        
        if (metric) {
            matchStage.metric = metric;
        }
        
        if (timeRange) {
            matchStage.timestamp = {};
            if (timeRange.start) {
                matchStage.timestamp.$gte = timeRange.start;
            }
            if (timeRange.end) {
                matchStage.timestamp.$lte = timeRange.end;
            }
        }

        const pipeline = [
            { $match: matchStage },
            { $group: { _id: null, total: { $sum: '$amount' } } }
        ];

        const result = await collection.aggregate(pipeline).toArray();
        const total = result.length > 0 ? result[0].total : 0;

        return {
            total: total,
            client_id: clientId,
            metric: metric,
            time_range: timeRange
        };
    }

    async getCount(clientId = null, metric = null, timeRange = null) {
        const collection = this.db.collection('normalized_events');
        
        const matchStage = {};
        
        if (clientId) {
            matchStage.client_id = clientId;
        }
        
        if (metric) {
            matchStage.metric = metric;
        }
        
        if (timeRange) {
            matchStage.timestamp = {};
            if (timeRange.start) {
                matchStage.timestamp.$gte = timeRange.start;
            }
            if (timeRange.end) {
                matchStage.timestamp.$lte = timeRange.end;
            }
        }

        const count = await collection.countDocuments(matchStage);

        return {
            count: count,
            client_id: clientId,
            metric: metric,
            time_range: timeRange
        };
    }

    async getStatsGrouped(clientId = null, timeRange = null) {
        const collection = this.db.collection('normalized_events');
        
        const matchStage = {};
        
        if (clientId) {
            matchStage.client_id = clientId;
        }
        
        if (timeRange) {
            matchStage.timestamp = {};
            if (timeRange.start) {
                matchStage.timestamp.$gte = timeRange.start;
            }
            if (timeRange.end) {
                matchStage.timestamp.$lte = timeRange.end;
            }
        }

        const pipeline = [
            { $match: matchStage },
            {
                $group: {
                    _id: {
                        client_id: '$client_id',
                        metric: '$metric'
                    },
                    total_amount: { $sum: '$amount' },
                    event_count: { $sum: 1 }
                }
            },
            {
                $project: {
                    _id: 0,
                    client_id: '$_id.client_id',
                    metric: '$_id.metric',
                    total_amount: 1,
                    event_count: 1
                }
            },
            { $sort: { client_id: 1, metric: 1 } }
        ];

        const results = await collection.aggregate(pipeline).toArray();
        return results;
    }

    async getProcessedEvents(limit = 100, offset = 0, clientId = null) {
        const collection = this.db.collection('normalized_events');
        
        const matchStage = {};
        if (clientId) {
            matchStage.client_id = clientId;
        }

        const pipeline = [
            { $match: matchStage },
            {
                $lookup: {
                    from: 'raw_events',
                    localField: 'raw_event_id',
                    foreignField: '_id',
                    as: 'raw_event'
                }
            },
            {
                $unwind: {
                    path: '$raw_event',
                    preserveNullAndEmptyArrays: true
                }
            },
            {
                $project: {
                    id: { $toString: '$_id' },
                    client_id: 1,
                    metric: 1,
                    amount: 1,
                    timestamp: 1,
                    created_at: 1,
                    processing_status: '$raw_event.processing_status'
                }
            },
            { $sort: { created_at: -1 } },
            { $skip: offset },
            { $limit: limit }
        ];

        const results = await collection.aggregate(pipeline).toArray();
        return results;
    }

    async getFailedEvents(limit = 100, offset = 0) {
        const collection = this.db.collection('raw_events');
        
        const pipeline = [
            { $match: { processing_status: 'failed' } },
            {
                $project: {
                    id: { $toString: '$_id' },
                    raw_data: 1,
                    fingerprint: 1,
                    created_at: 1,
                    error_message: 1,
                    processing_status: 1
                }
            },
            { $sort: { created_at: -1 } },
            { $skip: offset },
            { $limit: limit }
        ];

        const results = await collection.aggregate(pipeline).toArray();
        return results;
    }
}

module.exports = Aggregator;
