const crypto = require('crypto');

function createFingerprint(normalizedEvent) {
    const { client_id, metric, amount, timestamp } = normalizedEvent;
    
    const normalizedTimestamp = normalizeTimestamp(timestamp);
    
    const fingerprintData = `${client_id}|${metric}|${amount}|${normalizedTimestamp}`;
    
    return crypto.createHash('sha256').update(fingerprintData).digest('hex');
}

function normalizeTimestamp(timestamp) {
    if (!timestamp) {
        return new Date().toISOString();
    }
    
    if (typeof timestamp === 'string' && timestamp.match(/^\d{4}-\d{2}-\d{2}T/)) {
        return timestamp;
    }
    
    const date = new Date(timestamp);
    if (isNaN(date.getTime())) {
        return new Date().toISOString();
    }
    
    return date.toISOString();
}

module.exports = {
    createFingerprint,
    normalizeTimestamp
};
