# postgres:16 with pgvector and Apache AGE built in, so the five data layers
# in CLAUDE.md rule 4 live in one instance. Extensions are still *enabled* by
# a migration (drizzle/0000_enable_extensions.sql), never by hand — this
# image only makes CREATE EXTENSION possible.
FROM postgres:16

ARG PGVECTOR_VERSION=v0.8.0
ARG AGE_VERSION=release/PG16/1.5.0

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential \
        git \
        ca-certificates \
        flex \
        bison \
        postgresql-server-dev-16 \
    && git clone --branch ${PGVECTOR_VERSION} --depth 1 \
        https://github.com/pgvector/pgvector.git /tmp/pgvector \
    && make -C /tmp/pgvector \
    && make -C /tmp/pgvector install \
    && git clone --branch ${AGE_VERSION} --depth 1 \
        https://github.com/apache/age.git /tmp/age \
    && make -C /tmp/age install \
    && apt-get purge -y --auto-remove build-essential git flex bison postgresql-server-dev-16 \
    && rm -rf /var/lib/apt/lists/* /tmp/pgvector /tmp/age
