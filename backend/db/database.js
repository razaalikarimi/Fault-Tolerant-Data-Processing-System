const { MongoClient } = require('mongodb');

class Database {
    constructor(connectionString = 'mongodb://localhost:27017', dbName = 'events_db') {
        this.connectionString = connectionString;
        this.dbName = dbName;
        this.client = null;
        this.db = null;
    }

    async connect() {
        try {
            this.client = new MongoClient(this.connectionString);
            await this.client.connect();
            this.db = this.client.db(this.dbName);
            
            console.log(`Connected to MongoDB: ${this.dbName}`);
            
            await this.initializeIndexes();
            
            return this;
        } catch (error) {
            console.error('Failed to connect to MongoDB:', error);
            throw error;
        }
    }

    async initializeIndexes() {
        try {
            const rawEventsCollection = this.db.collection('raw_events');
            await rawEventsCollection.createIndex({ fingerprint: 1 }, { unique: true });
            await rawEventsCollection.createIndex({ processing_status: 1 });
            await rawEventsCollection.createIndex({ created_at: -1 });

            const normalizedEventsCollection = this.db.collection('normalized_events');
            await normalizedEventsCollection.createIndex({ fingerprint: 1 }, { unique: true });
            await normalizedEventsCollection.createIndex({ client_id: 1, metric: 1 });
            await normalizedEventsCollection.createIndex({ timestamp: 1 });
            await normalizedEventsCollection.createIndex({ created_at: -1 });

            console.log('Database indexes initialized');
        } catch (error) {
            console.error('Failed to initialize indexes:', error);
            throw error;
        }
    }

    collection(name) {
        if (!this.db) {
            throw new Error('Database not connected. Call connect() first.');
        }
        return this.db.collection(name);
    }

    async transaction(callback) {
        try {
            const fallbackDb = {
                collection: (name) => this.db.collection(name)
            };
            return await callback(fallbackDb);
        } catch (error) {
            console.error('Transaction error:', error);
            throw error;
        }
    }

    async close() {
        if (this.client) {
            await this.client.close();
            console.log('MongoDB connection closed');
        }
    }
}

module.exports = Database;
