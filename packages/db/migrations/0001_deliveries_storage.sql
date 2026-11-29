-- The deliveries table is also the Postgres queue (spec §8), so each row is updated
-- several times: claimed, recorded, rescheduled.
--
-- fillfactor 80 leaves free space on every page. A lease update (locked_until, locked_by,
-- lock_token) touches no indexed column, so with room on the page Postgres can make it a
-- HOT update and skip writing every index.
--
-- The tighter autovacuum thresholds clean up dead row versions after 2% of the table
-- changes, instead of the default 20%. On a busy queue the default lets bloat build up.
ALTER TABLE "sendhook"."deliveries" SET (
  fillfactor = 80,
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_analyze_scale_factor = 0.02
);
