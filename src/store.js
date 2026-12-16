const { Redis } = require('ioredis');

// Two interchangeable stores with the same methods:
// - RedisStore: used when REDIS_URL is set (Docker Compose)
// - MemoryStore: used in tests and for quick local runs

class MemoryStore {
  constructor() {
    this.links = new Map();
  }

  async exists(code) {
    return this.links.has(code);
  }

  async save(code, url) {
    const link = { code, url, createdAt: new Date().toISOString(), clicks: 0 };
    this.links.set(code, link);
    return link;
  }

  async get(code) {
    return this.links.get(code) || null;
  }

  async incrementClicks(code) {
    const link = this.links.get(code);
    if (link) link.clicks += 1;
  }

  async count() {
    return this.links.size;
  }

  async ping() {
    return true;
  }

  async close() {}
}

class RedisStore {
  constructor(url, logger) {
    this.redis = new Redis(url, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false, // fail fast while Redis is down instead of waiting
      connectTimeout: 2000,
      commandTimeout: 2000,
    });

    // Connection problems are written as JSON logs (once per outage, not on every retry)
    let down = false;
    this.redis.on('error', (err) => {
      if (!down) logger.error({ err: { message: err.message } }, 'redis connection lost');
      down = true;
    });
    this.redis.on('ready', () => {
      logger.info(down ? 'redis connection restored' : 'redis connected');
      down = false;
    });
  }

  key(code) {
    return `link:${code}`;
  }

  async exists(code) {
    return (await this.redis.exists(this.key(code))) === 1;
  }

  async save(code, url) {
    const link = { code, url, createdAt: new Date().toISOString(), clicks: 0 };
    await this.redis.hset(this.key(code), link);
    await this.redis.sadd('links', code);
    return link;
  }

  async get(code) {
    const data = await this.redis.hgetall(this.key(code));
    if (!data || !data.url) return null;
    return { ...data, clicks: Number(data.clicks) };
  }

  async incrementClicks(code) {
    await this.redis.hincrby(this.key(code), 'clicks', 1);
  }

  async count() {
    return this.redis.scard('links');
  }

  async ping() {
    return (await this.redis.ping()) === 'PONG';
  }

  async close() {
    await this.redis.quit();
  }
}

function createStore(logger) {
  return process.env.REDIS_URL ? new RedisStore(process.env.REDIS_URL, logger) : new MemoryStore();
}

module.exports = { MemoryStore, RedisStore, createStore };
