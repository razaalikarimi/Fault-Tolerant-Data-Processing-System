const express = require('express');
const cors = require('cors');
const Database = require('./db/database');
const EventProcessor = require('./services/eventProcessor');
const Aggregator = require('./services/aggregator');
const createEventRoutes = require('./routes/events');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

let db, eventProcessor, aggregator;

async function initialize() {
    try {
        const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017';
        db = new Database(mongoUri, 'events_db');
        await db.connect();

        eventProcessor = new EventProcessor(db);
        aggregator = new Aggregator(db);

        app.use('/api', createEventRoutes(eventProcessor, aggregator));

        app.get('/health', (req, res) => {
            res.json({ status: 'ok', timestamp: new Date().toISOString() });
        });

        app.listen(PORT, () => {
            console.log(`Server running on http://localhost:${PORT}`);
            console.log('Fault-tolerant data processing system ready');
        });
    } catch (error) {
        console.error('Failed to initialize server:', error);
        process.exit(1);
    }
}

process.on('SIGINT', async () => {
    console.log('\nShutting down gracefully...');
    if (db) {
        await db.close();
    }
    process.exit(0);
});

initialize();
