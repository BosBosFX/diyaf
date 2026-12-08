# Contributing

Diyaf is a personal MVP, not production-ready: there are no backups and no real restaurants use it
yet. Forks and pull requests are welcome. Please **open an issue before big changes**.

Run it locally (Node.js 22+, Docker) and run the tests:

```bash
cp .env.example .env && npm install
docker compose up -d postgres && npm run db:migrate && npm run db:seed
npm run dev        # api :3000, web :5173
npm run ci         # lint + typecheck + unit/integration tests (needs Postgres)
npm run e2e        # Playwright end-to-end tests
```
