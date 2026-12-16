const crypto = require('node:crypto');
const express = require('express');

const CODE_ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const CUSTOM_CODE_PATTERN = /^[a-zA-Z0-9_-]{3,32}$/;
const RESERVED_CODES = new Set(['health', 'metrics', 'shorten', 'stats']);
const MAX_DELAY_MS = 3000;

function randomCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

function isValidUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createApp({ store, logger, metrics }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));

  // --- Request logging + HTTP metrics for every request -------------------
  app.use((req, res, next) => {
    if (req.path === '/metrics') return next(); // Prometheus scrapes are not user traffic

    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const seconds = Number(process.hrtime.bigint() - start) / 1e9;
      // Use the route pattern (/stats/:code), not the real path, to keep label values few
      const route = req.route ? req.baseUrl + req.route.path : 'unmatched';
      const labels = { method: req.method, route, status: String(res.statusCode) };

      metrics.httpRequestsTotal.inc(labels);
      metrics.httpRequestDuration.observe(labels, seconds);

      const entry = { ...labels, path: req.path, durationMs: Math.round(seconds * 1000) };
      if (res.statusCode >= 500) logger.error(entry, 'request failed');
      else if (res.statusCode >= 400) logger.warn(entry, 'request rejected');
      else logger.info(entry, 'request completed');
    });
    next();
  });

  // --- Health check ---------------------------------------------------------
  app.get('/health', async (req, res) => {
    let storage = 'up';
    try {
      await store.ping();
    } catch {
      storage = 'down';
    }
    const healthy = storage === 'up';
    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'degraded',
      storage,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  // --- Prometheus metrics ---------------------------------------------------
  app.get('/metrics', async (req, res) => {
    res.set('Content-Type', metrics.register.contentType);
    res.send(await metrics.register.metrics());
  });

  // --- Create a short link --------------------------------------------------
  app.post('/shorten', async (req, res) => {
    const { url, customCode } = req.body || {};

    if (!isValidUrl(url)) {
      logger.warn({ url }, 'invalid url rejected');
      return res.status(400).json({ error: 'A valid http(s) "url" is required' });
    }

    let code = customCode;
    if (code !== undefined) {
      if (!CUSTOM_CODE_PATTERN.test(code) || RESERVED_CODES.has(code)) {
        return res.status(400).json({ error: 'customCode must be 3-32 letters, digits, "-" or "_"' });
      }
      if (await store.exists(code)) {
        logger.warn({ code }, 'custom code already taken');
        return res.status(409).json({ error: `Code "${code}" is already in use` });
      }
    } else {
      do {
        code = randomCode();
      } while (await store.exists(code));
    }

    const link = await store.save(code, url);
    metrics.linksCreatedTotal.inc();
    logger.info({ code, url }, 'short link created');

    return res.status(201).json({
      code: link.code,
      shortUrl: `${req.protocol}://${req.get('host')}/${link.code}`,
      url: link.url,
      createdAt: link.createdAt,
    });
  });

  // --- Statistics of a short link ------------------------------------------
  // ?delay=<ms> simulates a slow request (for response-time graphs)
  app.get('/stats/:code', async (req, res) => {
    const delay = Math.min(Number(req.query.delay) || 0, MAX_DELAY_MS);
    if (delay > 0) {
      logger.warn({ delayMs: delay }, 'slow request simulated');
      await sleep(delay);
    }

    const link = await store.get(req.params.code);
    if (!link) {
      return res.status(404).json({ error: 'Short link not found' });
    }
    return res.json(link);
  });

  // --- Redirect (must be the last route) ------------------------------------
  app.get('/:code', async (req, res) => {
    const link = await store.get(req.params.code);
    if (!link) {
      logger.warn({ code: req.params.code }, 'unknown short code');
      return res.status(404).json({ error: 'Short link not found' });
    }
    await store.incrementClicks(link.code);
    metrics.redirectsTotal.inc();
    return res.redirect(302, link.url);
  });

  // --- Errors -----------------------------------------------------------------
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Request body must be valid JSON' });
    }
    logger.error({ err: { message: err.message, stack: err.stack } }, 'unhandled error');
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

module.exports = { createApp, isValidUrl };
