-- Custom SQL migration file, put your code below! -----

-- vector index (item 1.7) needs its extension enabled before any table
-- that uses it can be created. Enabling it here, as a migration, is the
-- point of this item: no one should ever have to psql into a fresh
-- database by hand. The graph layer (item 1.6) is plain tables
-- (src/db/graph-schema.ts), not a separate extension — see
-- 0005_create_graph.sql and plan/history.md for why.
CREATE EXTENSION IF NOT EXISTS vector;
