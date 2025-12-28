import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import './index.css';

const API_BASE = process.env.REACT_APP_API_URL || 'http://localhost:3001/api';

function App() {
  const [rawEvent, setRawEvent] = useState('');
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [message, setMessage] = useState(null);
  const [processedEvents, setProcessedEvents] = useState([]);
  const [failedEvents, setFailedEvents] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    loadProcessedEvents();
    loadFailedEvents();
    loadStats();
    axios.post(`${API_BASE}/config/simulate-failure`, { enabled: false }).catch(() => {});
  }, []);

  const updateFailureSimulation = useCallback(async () => {
    try {
      await axios.post(`${API_BASE}/config/simulate-failure`, {
        enabled: simulateFailure
      });
    } catch (error) {
      console.error('Failed to update failure simulation:', error);
    }
  }, [simulateFailure]);

  useEffect(() => {
    updateFailureSimulation();
  }, [updateFailureSimulation]);

  const loadProcessedEvents = async () => {
    try {
      const response = await axios.get(`${API_BASE}/events/processed?limit=50`);
      setProcessedEvents(response.data.events || []);
    } catch (error) {
      console.error('Failed to load processed events:', error);
    }
  };

  const loadFailedEvents = async () => {
    try {
      const response = await axios.get(`${API_BASE}/events/failed?limit=50`);
      setFailedEvents(response.data.events || []);
    } catch (error) {
      console.error('Failed to load failed events:', error);
    }
  };

  const loadStats = async () => {
    try {
      const totalResponse = await axios.get(`${API_BASE}/aggregate/total`);
      const countResponse = await axios.get(`${API_BASE}/aggregate/count`);
      const statsResponse = await axios.get(`${API_BASE}/aggregate/stats`);

      setStats({
        total: totalResponse.data.total || 0,
        count: countResponse.data.count || 0,
        grouped: statsResponse.data.stats || []
      });
    } catch (error) {
      console.error('Failed to load stats:', error);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMessage(null);

    try {
      let eventData;
      try {
        eventData = JSON.parse(rawEvent);
      } catch (parseError) {
        setMessage({
          type: 'error',
          text: 'Invalid JSON format. Please check your input.'
        });
        setLoading(false);
        return;
      }

      const response = await axios.post(`${API_BASE}/events`, eventData);

      if (response.data.success) {
        setMessage({
          type: response.data.duplicate ? 'info' : 'success',
          text: response.data.message || 'Event processed successfully'
        });
        setRawEvent('');
        loadProcessedEvents();
        loadFailedEvents();
        loadStats();
      } else {
        setMessage({
          type: 'error',
          text: response.data.error || 'Failed to process event'
        });
        loadFailedEvents();
      }
    } catch (error) {
      setMessage({
        type: 'error',
        text: error.response?.data?.error || error.message || 'Failed to submit event'
      });
      loadFailedEvents();
    } finally {
      setLoading(false);
    }
  };

  const exampleEvents = [
    { name: 'Standard Format', json: JSON.stringify({ client_id: 'client1', metric: 'purchase', amount: 100.50, timestamp: new Date().toISOString() }, null, 2) },
    { name: 'Alternative Format', json: JSON.stringify({ clientId: 'client2', type: 'sale', value: 250, date: new Date().toISOString() }, null, 2) },
    { name: 'Minimal Format', json: JSON.stringify({ client: 'client3', name: 'view', count: 1 }, null, 2) }
  ];

  const loadExample = (exampleJson) => {
    setRawEvent(exampleJson);
  };

  return (
    <div className="container">
      <div className="header">
        <h1>Fault-Tolerant Data Processing System</h1>
        <p>Ingest, normalize, and aggregate unreliable event data</p>
      </div>

      <div className="section">
        <h2>Submit Raw Event</h2>
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label>Raw Event JSON:</label>
            <textarea
              value={rawEvent}
              onChange={(e) => setRawEvent(e.target.value)}
              placeholder='{"client_id": "client1", "metric": "purchase", "amount": 100, "timestamp": "2024-01-01T00:00:00Z"}'
              required
            />
          </div>
          <div className="form-group">
            <label>Example Events:</label>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              {exampleEvents.map((example, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="button"
                  onClick={() => loadExample(example.json)}
                  style={{ fontSize: '12px', padding: '5px 10px' }}
                >
                  {example.name}
                </button>
              ))}
            </div>
          </div>
          <div className="form-group">
            <div className="checkbox-group">
              <input
                type="checkbox"
                id="simulateFailure"
                checked={simulateFailure}
                onChange={(e) => setSimulateFailure(e.target.checked)}
              />
              <label htmlFor="simulateFailure" style={{ marginBottom: 0 }}>
                Simulate DB Failure (for testing retry behavior)
              </label>
            </div>
          </div>
          {message && (
            <div className={`message ${message.type}`}>
              {message.text}
            </div>
          )}
          <button type="submit" className="button" disabled={loading}>
            {loading ? 'Processing...' : 'Submit Event'}
          </button>
        </form>
      </div>

      <div className="section">
        <h2>Aggregated Results</h2>
        {stats ? (
          <>
            <div className="stats-grid">
              <div className="stat-card">
                <h3>Total Amount</h3>
                <div className="value">{stats.total.toFixed(2)}</div>
              </div>
              <div className="stat-card">
                <h3>Total Events</h3>
                <div className="value">{stats.count}</div>
              </div>
            </div>
            {stats.grouped.length > 0 && (
              <div style={{ marginTop: '20px' }}>
                <h3 style={{ marginBottom: '10px' }}>By Client & Metric:</h3>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Client ID</th>
                      <th>Metric</th>
                      <th>Total Amount</th>
                      <th>Event Count</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.grouped.map((stat, idx) => (
                      <tr key={idx}>
                        <td>{stat.client_id}</td>
                        <td>{stat.metric}</td>
                        <td>{parseFloat(stat.total_amount).toFixed(2)}</td>
                        <td>{stat.event_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : (
          <div className="loading">Loading stats...</div>
        )}
      </div>

      <div className="section">
        <h2>Successfully Processed Events</h2>
        <button className="button" onClick={loadProcessedEvents} style={{ marginBottom: '10px' }}>
          Refresh
        </button>
        {processedEvents.length > 0 ? (
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Client ID</th>
                <th>Metric</th>
                <th>Amount</th>
                <th>Timestamp</th>
                <th>Processed At</th>
              </tr>
            </thead>
            <tbody>
              {processedEvents.map((event) => (
                <tr key={event.id}>
                  <td>{event.id}</td>
                  <td>{event.client_id}</td>
                  <td>{event.metric}</td>
                  <td>{parseFloat(event.amount).toFixed(2)}</td>
                  <td>{new Date(event.timestamp).toLocaleString()}</td>
                  <td>{new Date(event.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>No processed events yet.</p>
        )}
      </div>

      <div className="section">
        <h2>Failed / Rejected Events</h2>
        <button className="button" onClick={loadFailedEvents} style={{ marginBottom: '10px' }}>
          Refresh
        </button>
        {failedEvents.length > 0 ? (
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Raw Data</th>
                <th>Error Message</th>
                <th>Created At</th>
              </tr>
            </thead>
            <tbody>
              {failedEvents.map((event) => (
                <tr key={event.id}>
                  <td>{event.id}</td>
                  <td style={{ maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {event.raw_data}
                  </td>
                  <td style={{ color: '#e74c3c' }}>{event.error_message || 'Unknown error'}</td>
                  <td>{new Date(event.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>No failed events.</p>
        )}
      </div>
    </div>
  );
}

export default App;

