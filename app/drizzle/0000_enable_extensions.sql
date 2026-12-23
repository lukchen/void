-- Custom SQL migration file, put your code below! -----

-- vector index (item 1.7) and graph layer (item 1.6) both need their
-- extensions enabled before any table that uses them can be created.
-- Enabling them here, as a migration, is the point of this item: no one
-- should ever have to psql into a fresh database by hand.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS age;

-- AGE requires `LOAD 'age'` plus `ag_catalog` on the search_path for every
-- session that uses graph functions (cypher(), etc). That belongs with the
-- graph layer itself (item 1.6), not here — this migration only makes the
-- extension available.
