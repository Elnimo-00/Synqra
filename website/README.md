# Synqra frontend

React + TypeScript frontend for the hospital request and inventory workflows. Vite builds the static application and nginx serves it in production.

## Local development

```bash
npm ci
cp .env.example .env.local
npm run dev
```

By default, the Vite dev server proxies `/api` and `/auth` to `http://localhost:8000`. Override `VITE_DEV_PROXY_TARGET` when the backend runs elsewhere. Set `VITE_API_BASE_URL` only when the browser must call an absolute, CORS-enabled API URL.

Use `VITE_USE_MOCK_API=true` to run with the contract-shaped MSW demo API.

## Checks

```bash
npm run lint
npm run build
```

## Container deployment

The multi-stage Docker build writes the Vite output to nginx. At runtime, nginx proxies `/api/` and `/auth/` to `BACKEND_URL`, so production does not bake credentials or backend secrets into the browser bundle.
