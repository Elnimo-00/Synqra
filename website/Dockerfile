FROM node:22-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Static files + reverse proxy. BACKEND_URL: where backend-api is reachable from this container
# (k8s: http://backend-api.central.svc.cluster.local:8000). PORT: listen port.
FROM nginx:1.27-alpine
ENV PORT=8080 BACKEND_URL=http://localhost:8000
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 8080
