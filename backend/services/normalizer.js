const fs = require('fs');
const path = require('path');
const { normalizeTimestamp } = require('../utils/fingerprint');

class Normalizer {
    constructor() {
        this.mapping = this.loadMapping();
    }

    loadMapping() {
        const mappingPath = path.join(__dirname, '../config/normalization-mapping.json');
        const mappingData = fs.readFileSync(mappingPath, 'utf8');
        return JSON.parse(mappingData);
    }

    normalize(rawEvent, clientConfig = 'default') {
        const config = this.mapping[clientConfig] || this.mapping.default;
        const normalized = {};
        const errors = [];

        for (const [targetField, fieldConfig] of Object.entries(config)) {
            const value = this.extractField(rawEvent, fieldConfig);
            
            if (value === null && fieldConfig.required) {
                errors.push(`Missing required field: ${targetField}`);
                continue;
            }

            normalized[targetField] = this.transformValue(value, fieldConfig);
        }

        if (errors.length > 0 && (errors.some(e => e.includes('client_id') || e.includes('metric')))) {
            return {
                success: false,
                error: `Normalization failed: ${errors.join(', ')}`,
                normalized: null
            };
        }

        if (!normalized.timestamp) {
            normalized.timestamp = new Date().toISOString();
        } else {
            normalized.timestamp = normalizeTimestamp(normalized.timestamp);
        }

        if (normalized.amount === null || normalized.amount === undefined) {
            normalized.amount = 0;
        }

        return {
            success: true,
            normalized,
            errors: errors.length > 0 ? errors : undefined
        };
    }

    extractField(rawEvent, fieldConfig) {
        for (const fieldName of fieldConfig.fields) {
            if (rawEvent[fieldName] !== undefined) {
                return rawEvent[fieldName];
            }
            
            const lowerFieldName = fieldName.toLowerCase();
            for (const key in rawEvent) {
                if (key.toLowerCase() === lowerFieldName) {
                    return rawEvent[key];
                }
            }
        }
        return null;
    }

    transformValue(value, fieldConfig) {
        if (value === null || value === undefined) {
            return null;
        }

        if (fieldConfig.transform === 'parseFloat') {
            const num = parseFloat(value);
            return isNaN(num) ? 0 : num;
        }

        if (fieldConfig.transform === 'iso8601') {
            return normalizeTimestamp(value);
        }

        if (fieldConfig.type === 'number') {
            const num = Number(value);
            return isNaN(num) ? 0 : num;
        }

        if (fieldConfig.type === 'string') {
            return String(value);
        }

        return value;
    }
}

module.exports = Normalizer;
