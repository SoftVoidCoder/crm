-- One shared list of contract kinds (prefix only), the running number belongs to our organization,
-- as in «Договор Партнёр»: ЕТС КОРДА → ДПП-39, ДТТ-40, …
ALTER TABLE cr_counterparties ADD COLUMN IF NOT EXISTS contract_counter INTEGER DEFAULT 0;
ALTER TABLE cr_contract_files ADD COLUMN IF NOT EXISTS item_id INTEGER DEFAULT 0;

INSERT INTO cr_doc_types (name, prefix, counterparty_id) SELECT 'Договор продажи товаров', 'ДПТ-', 0 WHERE NOT EXISTS (SELECT 1 FROM cr_doc_types WHERE name = 'Договор продажи товаров');
INSERT INTO cr_doc_types (name, prefix, counterparty_id) SELECT 'Договор продажи продукции', 'ДПП-', 0 WHERE NOT EXISTS (SELECT 1 FROM cr_doc_types WHERE name = 'Договор продажи продукции');
INSERT INTO cr_doc_types (name, prefix, counterparty_id) SELECT 'Договор продажи услуг', 'ДПУ-', 0 WHERE NOT EXISTS (SELECT 1 FROM cr_doc_types WHERE name = 'Договор продажи услуг');
INSERT INTO cr_doc_types (name, prefix, counterparty_id) SELECT 'Договор закупки услуг', 'ДЗУ-', 0 WHERE NOT EXISTS (SELECT 1 FROM cr_doc_types WHERE name = 'Договор закупки услуг');
INSERT INTO cr_doc_types (name, prefix, counterparty_id) SELECT 'Договор тендерный товаров', 'ДТТ-', 0 WHERE NOT EXISTS (SELECT 1 FROM cr_doc_types WHERE name = 'Договор тендерный товаров');
INSERT INTO cr_doc_types (name, prefix, counterparty_id) SELECT 'Договор тендерной продукции', 'ДТП-', 0 WHERE NOT EXISTS (SELECT 1 FROM cr_doc_types WHERE name = 'Договор тендерной продукции');
INSERT INTO cr_doc_types (name, prefix, counterparty_id) SELECT 'Договор закупки товара', 'ДЗТ-', 0 WHERE NOT EXISTS (SELECT 1 FROM cr_doc_types WHERE name = 'Договор закупки товара');

-- Start the counter of each organization after the numbers it already used.
UPDATE cr_counterparties SET contract_counter = (
    SELECT COALESCE(MAX(k.seq_no), 0) FROM cr_contracts k JOIN cr_doc_types t ON t.id = k.doc_type_id WHERE t.counterparty_id = cr_counterparties.id
) WHERE is_own = 1 AND COALESCE(contract_counter, 0) = 0;
