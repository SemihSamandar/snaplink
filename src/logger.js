const pino = require('pino');

// Structured JSON logger.
// - "level" is written as a word (info/warn/error) instead of a number,
//   so it is easy to filter in Grafana Loki: | json | level="error"
// - every line carries the service name and the student ID
function createLogger(options = {}) {
  return pino({
    level: options.level || process.env.LOG_LEVEL || 'info',
    base: {
      service: 'snaplink',
      student: process.env.STUDENT_ID || 'unknown',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
    },
  });
}

module.exports = { createLogger };
