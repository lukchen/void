-- Custom SQL migration file, put your code below! -----

-- One shared AGE graph for all tenants, same as every other layer in
-- this database (one Postgres instance, tenant_id on every row — here,
-- on every vertex and edge property instead). Creating the graph object
-- itself is infrastructure, done once; registering a *new entity type*
-- in it afterwards is just inserting vertices with a new label, which
-- never needs a migration (rule 3) — that's the whole point of item 1.6.
LOAD 'age';
SET search_path = ag_catalog, "$user", public;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ag_catalog.ag_graph WHERE name = 'void_graph') THEN
    PERFORM create_graph('void_graph');
  END IF;
END
$$;
