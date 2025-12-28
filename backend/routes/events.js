const express = require('express');
const router = express.Router();

function createEventRoutes(eventProcessor, aggregator) {
    router.post('/events', async (req, res) => {
        try {
            const rawEvent = req.body;
            
            if (!rawEvent || typeof rawEvent !== 'object') {
                return res.status(400).json({
                    success: false,
                    error: 'Invalid event data: expected JSON object'
                });
            }

            const result = await eventProcessor.processEvent(rawEvent);

            if (result.success) {
                if (result.duplicate) {
                    return res.status(200).json({
                        success: true,
                        message: 'Event already processed (idempotent)',
                        duplicate: true
                    });
                }
                return res.status(201).json({
                    success: true,
                    message: 'Event processed successfully',
                    normalized_event_id: result.normalized_event_id
                });
            } else {
                return res.status(400).json({
                    success: false,
                    error: result.error,
                    stage: result.stage,
                    retry_possible: result.retry_possible || false
                });
            }
        } catch (error) {
            console.error('Event processing error:', error);
            console.error('Error stack:', error.stack);
            console.error('Request body:', JSON.stringify(req.body));
            return res.status(500).json({
                success: false,
                error: 'Internal server error',
                message: error.message,
                details: process.env.NODE_ENV === 'development' ? error.stack : undefined
            });
        }
    });

    router.get('/events/processed', async (req, res) => {
        try {
            const limit = parseInt(req.query.limit) || 100;
            const offset = parseInt(req.query.offset) || 0;
            const clientId = req.query.client_id || null;

            const events = await aggregator.getProcessedEvents(limit, offset, clientId);
            res.json({ success: true, events, count: events.length });
        } catch (error) {
            console.error('Error fetching processed events:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    router.get('/events/failed', async (req, res) => {
        try {
            const limit = parseInt(req.query.limit) || 100;
            const offset = parseInt(req.query.offset) || 0;

            const events = await aggregator.getFailedEvents(limit, offset);
            res.json({ success: true, events, count: events.length });
        } catch (error) {
            console.error('Error fetching failed events:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    router.get('/aggregate/total', async (req, res) => {
        try {
            const clientId = req.query.client_id || null;
            const metric = req.query.metric || null;
            const timeRange = req.query.start || req.query.end ? {
                start: req.query.start || null,
                end: req.query.end || null
            } : null;

            const result = await aggregator.getTotal(clientId, metric, timeRange);
            res.json({ success: true, ...result });
        } catch (error) {
            console.error('Error calculating total:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    router.get('/aggregate/count', async (req, res) => {
        try {
            const clientId = req.query.client_id || null;
            const metric = req.query.metric || null;
            const timeRange = req.query.start || req.query.end ? {
                start: req.query.start || null,
                end: req.query.end || null
            } : null;

            const result = await aggregator.getCount(clientId, metric, timeRange);
            res.json({ success: true, ...result });
        } catch (error) {
            console.error('Error calculating count:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    router.get('/aggregate/stats', async (req, res) => {
        try {
            const clientId = req.query.client_id || null;
            const timeRange = req.query.start || req.query.end ? {
                start: req.query.start || null,
                end: req.query.end || null
            } : null;

            const stats = await aggregator.getStatsGrouped(clientId, timeRange);
            res.json({ success: true, stats });
        } catch (error) {
            console.error('Error fetching stats:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    router.post('/config/simulate-failure', (req, res) => {
        const enabled = req.body.enabled === true;
        eventProcessor.setSimulateFailure(enabled);
        res.json({
            success: true,
            message: `Failure simulation ${enabled ? 'enabled' : 'disabled'}`,
            simulate_failure: enabled
        });
    });

    return router;
}

module.exports = createEventRoutes;
