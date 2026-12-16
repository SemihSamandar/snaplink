const client = require('prom-client');

// Prometheus metrics exposed on GET /metrics.
function createMetrics() {
  const register = new client.Registry();
  register.setDefaultLabels({ app: 'snaplink' });

  // CPU, memory, event loop lag, ... of the Node.js process
  client.collectDefaultMetrics({ register });

  const httpRequestsTotal = new client.Counter({
    name: 'http_requests_total',
    help: 'Total number of HTTP requests',
    labelNames: ['method', 'route', 'status'],
    registers: [register],
  });

  const httpRequestDuration = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [register],
  });

  const linksCreatedTotal = new client.Counter({
    name: 'snaplink_links_created_total',
    help: 'Number of short links created',
    registers: [register],
  });

  const redirectsTotal = new client.Counter({
    name: 'snaplink_redirects_total',
    help: 'Number of successful redirects',
    registers: [register],
  });

  return { register, httpRequestsTotal, httpRequestDuration, linksCreatedTotal, redirectsTotal };
}

module.exports = { createMetrics };
