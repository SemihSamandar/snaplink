// Generates demo traffic for SnapLink: normal requests, errors and slow requests.
//
//   node scripts/traffic.js                # 60 seconds against http://localhost:3000
//   BASE_URL=http://localhost:3000 DURATION=120 node scripts/traffic.js

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const DURATION_S = Number(process.env.DURATION) || 60;

const sites = [
  'https://github.com',
  'https://prometheus.io/docs/introduction/overview/',
  'https://grafana.com/docs/loki/latest/',
  'https://nodejs.org/en/docs',
  'https://expressjs.com/',
];
const codes = [];
const counts = {};

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(name, path, options = {}) {
  try {
    const res = await fetch(BASE_URL + path, { redirect: 'manual', ...options });
    const key = `${name} -> ${res.status}`;
    counts[key] = (counts[key] || 0) + 1;
    return res;
  } catch (err) {
    counts[`${name} -> network error`] = (counts[`${name} -> network error`] || 0) + 1;
    return null;
  }
}

const postJson = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

async function oneRound() {
  const r = Math.random();

  if (r < 0.25 || codes.length === 0) {
    // create a short link (normal)
    const res = await call('POST /shorten', '/shorten', postJson({ url: pick(sites) }));
    if (res && res.status === 201) codes.push((await res.json()).code);
  } else if (r < 0.60) {
    // follow a short link (normal)
    await call('GET /:code', `/${pick(codes)}`);
  } else if (r < 0.72) {
    // read statistics (normal)
    await call('GET /stats/:code', `/stats/${pick(codes)}`);
  } else if (r < 0.80) {
    // unknown code -> 404
    await call('GET /:code (unknown)', `/missing${Math.floor(Math.random() * 1000)}`);
  } else if (r < 0.87) {
    // invalid url -> 400
    await call('POST /shorten (invalid)', '/shorten', postJson({ url: 'this-is-not-a-url' }));
  } else if (r < 0.92) {
    // custom code that is already used -> 409
    await call('POST /shorten (duplicate)', '/shorten', postJson({ url: pick(sites), customCode: 'esof401' }));
  } else if (r < 0.96) {
    // slow request (1-2.5 s)
    const delay = 1000 + Math.floor(Math.random() * 1500);
    await call('GET /stats/:code (slow)', `/stats/${pick(codes)}?delay=${delay}`);
  } else {
    await call('GET /health', '/health');
  }
}

async function main() {
  console.log(`Sending traffic to ${BASE_URL} for ${DURATION_S} seconds...`);
  const end = Date.now() + DURATION_S * 1000;

  // 4 parallel "users"
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (Date.now() < end) {
        await oneRound();
        await sleep(100 + Math.random() * 300);
      }
    }),
  );

  console.log('\nRequests sent:');
  console.table(
    Object.entries(counts)
      .sort()
      .map(([request, total]) => ({ request, total })),
  );
}

main();
