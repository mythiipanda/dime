FROM node:22.19.0-bookworm-slim@sha256:4a4884e8a44826194dff92ba316264f392056cbe243dcc9fd3551e71cea02b90 AS analyst-deps
WORKDIR /analyst
COPY analyst/package.json analyst/package-lock.json ./
RUN npm ci --ignore-scripts
COPY analyst/*.py analyst/*.ts analyst/tsconfig.json analyst/gen-manifest.mjs ./
COPY analyst/tools ./tools
COPY analyst/skills ./skills
COPY analyst/http-assets ./http-assets
RUN npm run build && npm prune --omit=dev --ignore-scripts && node --input-type=module -e "await import('./dist/runtime.js')"

FROM python:3.11-slim-bookworm@sha256:ef56ae98435cc40d8a27020b0b32a9941515acd5840f0fba34858bb34dd362d1 AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 bubblewrap && rm -rf /var/lib/apt/lists/*
COPY --from=analyst-deps /usr/local/bin/node /usr/local/bin/node
COPY --from=analyst-deps /analyst /srv/analyst
WORKDIR /srv
ARG DIME_REVISION=unknown
ARG DIME_WAREHOUSE_SHA256=unknown
ENV DIME_REVISION=$DIME_REVISION
ENV DIME_WAREHOUSE_SHA256=$DIME_WAREHOUSE_SHA256
LABEL org.opencontainers.image.source="https://github.com/mythiipanda/dime"
LABEL org.opencontainers.image.revision=$DIME_REVISION
LABEL dime.backend.base-analyst="node:22.19.0-bookworm-slim@sha256:4a4884e8a44826194dff92ba316264f392056cbe243dcc9fd3551e71cea02b90"
LABEL dime.backend.base-runtime="python:3.11-slim-bookworm@sha256:ef56ae98435cc40d8a27020b0b32a9941515acd5840f0fba34858bb34dd362d1"
LABEL dime.backend.warehouse-sha256=$DIME_WAREHOUSE_SHA256
LABEL dime.backend.python-requirements="requirements-lock.txt"
COPY requirements.txt requirements-lock.txt ./
RUN pip install --no-cache-dir --require-hashes -r requirements-lock.txt
COPY shared ./shared

COPY scripts/build_team_four_factors.py scripts/seed_team_ratings.py ./scripts/
COPY data ./data
RUN cp data/warehouse.duckdb data/_build.duckdb && \
    DIME_ENV=dev DIME_WAREHOUSE=/srv/data/_build.duckdb python scripts/build_team_four_factors.py && \
    DIME_ENV=dev DIME_WAREHOUSE=/srv/data/_build.duckdb python scripts/seed_team_ratings.py 2024-25 && \
    mv data/_build.duckdb data/warehouse.duckdb
RUN node analyst/dist/host.js manifest /srv/manifest/expected_asset_manifest.json
ENV DIME_EXPECTED_ASSET_MANIFEST=/srv/manifest/expected_asset_manifest.json
ENV PORT=8000
ENV DIME_HOST=0.0.0.0
EXPOSE 8000
CMD ["node", "analyst/dist/host.js"]
