const { createApp } = require('./app');
const { createLogger } = require('./logger');
const { createMetrics } = require('./metrics');
const { createStore } = require('./store');

const port = Number(process.env.PORT) || 3000;

const logger = createLogger();
const metrics = createMetrics();
const store = createStore(logger);
const app = createApp({ store, logger, metrics });

const server = app.listen(port, () => {
  logger.info(
    { port, storage: process.env.REDIS_URL ? 'redis' : 'memory' },
    'snaplink started',
  );
});

// Graceful shutdown when Docker stops the container
function shutdown(signal) {
  logger.info({ signal }, 'shutting down');
  server.close(async () => {
    await store.close();
    process.exit(0);
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
