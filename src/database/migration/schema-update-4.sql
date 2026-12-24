BEGIN TRANSACTION;
UPDATE schema_information SET value = "4" WHERE key = "version";
ALTER TABLE `order` ADD COLUMN strategy_id CHAR(16) NULL CHECK (length(strategy_id) <= 16);
COMMIT;
