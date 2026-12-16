# SnapLink

A small URL shortener used to practise **packaging, automated deployment and observability** with free industry tools.
ESOF401 – Software Deployment and Maintenance, Final Project.

| Phase | Tool |
|---|---|
| Packaging | **Docker** (Dockerfile + Docker Compose) |
| Deployment (CI/CD) | **GitHub Actions** (build → test → package → push to GHCR) |
| Monitoring | **Prometheus + Grafana** (metrics, dashboard, alert rules) |
| Logging (bonus) | **Grafana Loki** + Grafana Alloy (JSON logs, search and filter by level) |

## Architecture

```mermaid
flowchart LR
    dev[Developer] -- git push --> gh[GitHub repository]
    gh --> ci[GitHub Actions<br/>build → test → package]
    ci -- docker push --> ghcr[(GitHub Container<br/>Registry)]

    subgraph compose[Docker Compose]
        user[Client / traffic script] -- HTTP --> app[SnapLink app<br/>Node.js + Express]
        app -- read / write links --> redis[(Redis)]
        prom[Prometheus] -- scrape /metrics every 5s --> app
        app -- JSON logs on stdout --> alloy[Grafana Alloy]
        alloy -- push --> loki[(Loki)]
        grafana[Grafana] -- PromQL --> prom
        grafana -- LogQL --> loki
    end

    ghcr -. image .-> app
```

## Requirements

- Docker Desktop (or Docker Engine + Docker Compose v2), at least 8 GB RAM
- Node.js 22 – only if you want to run the tests or the traffic script outside Docker

## Quick start

```bash
git clone https://github.com/SemihSamandar/snaplink.git
cd snaplink

cp .env.example .env          # then edit .env: STUDENT_ID and GRAFANA_ADMIN_PASSWORD
docker compose up -d --build  # starts all services
docker compose ps             # everything should be "Up"; app should be "healthy"
```

| Service | URL | Notes |
|---|---|---|
| SnapLink API | http://localhost:3000 | `/health`, `/metrics` |
| Grafana | http://localhost:3001 | login with the user/password from `.env`; dashboard: *SnapLink* folder |
| Prometheus | http://localhost:9090 | *Status → Targets*, *Alerts* |
| Alloy UI | http://localhost:12345 | log pipeline status |

Stop everything with `docker compose down` (add `-v` to also delete the stored data).

## API

| Method | Path | Description | Responses |
|---|---|---|---|
| `POST` | `/shorten` | Body: `{"url": "https://...", "customCode": "optional"}` | 201, 400 (invalid url/code), 409 (code taken) |
| `GET` | `/:code` | Redirects to the original URL and counts the click | 302, 404 |
| `GET` | `/stats/:code` | Link details and click count. `?delay=1500` simulates a slow request (max 3000 ms) | 200, 404 |
| `GET` | `/health` | Application and Redis status | 200, 503 |
| `GET` | `/metrics` | Prometheus metrics | 200 |

```bash
curl -X POST http://localhost:3000/shorten \
  -H "Content-Type: application/json" \
  -d '{"url": "https://github.com/SemihSamandar/snaplink", "customCode": "repo"}'

curl -i http://localhost:3000/repo        # 302 -> GitHub
curl http://localhost:3000/stats/repo     # {"clicks": 1, ...}
curl http://localhost:3000/health
```

## Generating traffic (demo)

```bash
node scripts/traffic.js                   # 60 seconds, 4 parallel users
DURATION=120 node scripts/traffic.js      # longer run
```

The script sends normal requests (create, redirect, stats) and also errors (404, 400, 409) and slow requests (1–2.5 s).
Watch the **SnapLink** dashboard in Grafana while it runs.

**Simulating an outage (to produce `error` logs and 500 / 503 responses):**

```bash
docker compose stop redis     # requests now fail with 500, /health returns 503
curl -i http://localhost:3000/repo
docker compose start redis    # the app reconnects automatically
```

## Logs in Grafana (Loki)

Grafana → *Explore* → data source **Loki**:

| Query | Shows |
|---|---|
| `{job="snaplink"}` | all application logs |
| `{job="snaplink", level="error"}` | only errors |
| `{job="snaplink", level=~"warn\|error"}` | warnings and errors |
| `{job="snaplink"} \| json \| route="/shorten" \| status="400"` | rejected create requests |
| `{job="snaplink"} \| json \| durationMs > 1000` | slow requests |

Every log line is JSON and contains `service` and `student` (your student ID from `.env`).

## Monitoring

- **Metrics** (`/metrics`): `http_requests_total`, `http_request_duration_seconds` (histogram), `snaplink_links_created_total`, `snaplink_redirects_total` and default Node.js process metrics.
- **Dashboard** (`monitoring/grafana/dashboards/snaplink.json`): status, request rate, error rate, links created, redirects, requests by route, p50/p95/p99 response time, status codes, memory, and two log panels.
- **Alert rules** (`monitoring/prometheus/alerts.yml`): `SnapLinkDown`, `SnapLinkHighErrorRate` (> 20 % of requests fail), `SnapLinkSlowResponses` (p95 > 1 s).

## CI/CD (GitHub Actions)

`.github/workflows/ci.yml` runs on every push and pull request to `main`:

1. **Build & test** – `npm ci` and `npm test` (Jest + Supertest).
2. **Package** – builds the Docker image, starts it and checks `/health` (smoke test).
3. **Push** – on `main`, pushes the image to `ghcr.io/semihsamandar/snaplink` with the tags `latest` and the short commit SHA.

The registry login uses the built-in `GITHUB_TOKEN`; no password is stored in the repository.

Run the published image without building:

```bash
docker run -p 3000:3000 ghcr.io/semihsamandar/snaplink:latest
```

## Running without Docker

```bash
npm install
npm test           # run the tests
npm start          # http://localhost:3000, links are kept in memory (no Redis)
```

Set `REDIS_URL=redis://localhost:6379` to use a Redis server instead.

## Project structure

```
snaplink/
├── src/
│   ├── app.js          # routes, request logging, HTTP metrics
│   ├── server.js       # starts the server, graceful shutdown
│   ├── store.js        # Redis store + in-memory store (tests)
│   ├── metrics.js      # Prometheus metrics
│   └── logger.js       # JSON logger (pino)
├── tests/app.test.js   # Jest + Supertest tests
├── scripts/traffic.js  # demo traffic generator
├── Dockerfile
├── docker-compose.yml
├── .github/workflows/ci.yml
└── monitoring/
    ├── prometheus/     # prometheus.yml, alerts.yml
    ├── grafana/        # data sources, dashboard provider, dashboard JSON
    ├── loki/           # loki-config.yml
    └── alloy/          # config.alloy (log collector)
```

## Troubleshooting

- **Port already in use** – change the left side of the port mapping in `docker-compose.yml` (e.g. `"3002:3000"`).
- **No logs in Grafana** – open http://localhost:12345 and check that all Alloy components are healthy. Alloy needs access to the Docker socket (`/var/run/docker.sock`); with Docker Desktop on Windows and macOS this path works by default.
- **Grafana does not start** – `GRAFANA_ADMIN_PASSWORD` must be set in `.env`.
- **Dashboard shows "No data"** – wait ~15 seconds after start and generate some traffic.

## License

MIT
