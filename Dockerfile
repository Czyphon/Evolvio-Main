FROM node:24-bookworm-slim AS web
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM python:3.12-slim-bookworm AS demo
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
RUN apt-get update \
    && apt-get install -y --no-install-recommends libstdc++6 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=web /usr/local/bin/node /usr/local/bin/node
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY --chown=10001:10001 backend ./backend
COPY --chown=10001:10001 catalog ./catalog
COPY --chown=10001:10001 dummy/engine ./dummy/engine
COPY package.json ./
COPY --chown=10001:10001 --from=web /app/.next/standalone ./
COPY --chown=10001:10001 --from=web /app/.next/static ./.next/static
COPY --chown=10001:10001 --from=web /app/public ./public
RUN mkdir -p .next/cache .evolvio && chown 10001:10001 .next .next/cache .evolvio
USER 10001:10001
CMD ["python", "-m", "backend.serve_demo"]
