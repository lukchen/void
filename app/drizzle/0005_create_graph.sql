-- Custom SQL migration file, put your code below! -----

-- Superseded 2026-12-24 (plan/history.md): this used to LOAD the AGE
-- extension and create an AGE graph object. AGE isn't available on a
-- managed Postgres (e.g. Supabase) and needs a custom-compiled server
-- image everywhere else, which was the one thing forcing Docker on local
-- dev. The graph layer is now plain tables (graph_nodes, graph_edges),
-- defined in src/db/graph-schema.ts and created by the next migration
-- like any other table. Left in place, now empty, so migration numbering
-- doesn't shift under anyone who already applied it.
