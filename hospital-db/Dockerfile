# Per-hospital pgvector database with that hospital's inventory embeddings pre-loaded.
# Build: docker build --build-arg HOSPITAL=hospital-a -t equilibrium/hospital-db:hospital-a hospital-db
# The dump runs once, on first boot with an empty data dir (the postgres image's initdb hook),
# so on k8s a fresh PVC gets the seed data and a restarted pod keeps whatever it has.
# Password/user still come from POSTGRES_* env at runtime; nothing secret is baked in.
FROM pgvector/pgvector:pg16
ARG HOSPITAL
ENV POSTGRES_USER=rag POSTGRES_DB=rag
COPY ${HOSPITAL}.sql /docker-entrypoint-initdb.d/10-${HOSPITAL}.sql
