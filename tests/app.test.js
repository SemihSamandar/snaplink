const request = require('supertest');
const { createApp, isValidUrl } = require('../src/app');
const { createLogger } = require('../src/logger');
const { createMetrics } = require('../src/metrics');
const { MemoryStore } = require('../src/store');

function buildApp(store = new MemoryStore()) {
  const logger = createLogger({ level: 'silent' });
  const metrics = createMetrics();
  return { app: createApp({ store, logger, metrics }), store };
}

describe('GET /health', () => {
  it('returns ok when storage is reachable', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.storage).toBe('up');
  });

  it('returns 503 when storage is down', async () => {
    const store = new MemoryStore();
    store.ping = async () => {
      throw new Error('connection refused');
    };
    const { app } = buildApp(store);
    const res = await request(app).get('/health');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
  });
});

describe('POST /shorten', () => {
  it('creates a short link with a random code', async () => {
    const { app } = buildApp();
    const res = await request(app).post('/shorten').send({ url: 'https://example.com/a/long/path' });
    expect(res.status).toBe(201);
    expect(res.body.code).toMatch(/^[a-zA-Z0-9]{6}$/);
    expect(res.body.shortUrl).toContain(`/${res.body.code}`);
  });

  it('accepts a custom code and rejects it the second time', async () => {
    const { app } = buildApp();
    const first = await request(app).post('/shorten').send({ url: 'https://example.com', customCode: 'esof401' });
    expect(first.status).toBe(201);
    expect(first.body.code).toBe('esof401');

    const second = await request(app).post('/shorten').send({ url: 'https://example.org', customCode: 'esof401' });
    expect(second.status).toBe(409);
  });

  it('rejects an invalid url', async () => {
    const { app } = buildApp();
    const res = await request(app).post('/shorten').send({ url: 'not-a-url' });
    expect(res.status).toBe(400);
  });

  it('rejects a reserved custom code', async () => {
    const { app } = buildApp();
    const res = await request(app).post('/shorten').send({ url: 'https://example.com', customCode: 'metrics' });
    expect(res.status).toBe(400);
  });

  it('rejects a broken JSON body', async () => {
    const { app } = buildApp();
    const res = await request(app).post('/shorten').set('Content-Type', 'application/json').send('{"url":');
    expect(res.status).toBe(400);
  });
});

describe('GET /:code and GET /stats/:code', () => {
  it('redirects to the original url and counts the click', async () => {
    const { app } = buildApp();
    await request(app).post('/shorten').send({ url: 'https://example.com/target', customCode: 'abc' });

    const redirect = await request(app).get('/abc');
    expect(redirect.status).toBe(302);
    expect(redirect.headers.location).toBe('https://example.com/target');

    const stats = await request(app).get('/stats/abc');
    expect(stats.status).toBe(200);
    expect(stats.body.clicks).toBe(1);
  });

  it('returns 404 for an unknown code', async () => {
    const { app } = buildApp();
    expect((await request(app).get('/doesnotexist')).status).toBe(404);
    expect((await request(app).get('/stats/doesnotexist')).status).toBe(404);
  });
});

describe('GET /metrics', () => {
  it('exposes Prometheus metrics', async () => {
    const { app } = buildApp();
    await request(app).post('/shorten').send({ url: 'https://example.com' });
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.text).toContain('http_requests_total');
    expect(res.text).toContain('snaplink_links_created_total{app="snaplink"} 1');
  });
});

describe('isValidUrl', () => {
  it.each([
    ['https://example.com', true],
    ['http://localhost:3000/x', true],
    ['ftp://example.com', false],
    ['javascript:alert(1)', false],
    ['', false],
    [42, false],
  ])('%p -> %p', (input, expected) => {
    expect(isValidUrl(input)).toBe(expected);
  });
});
