-- Counterparty legal form (ЮЛ / ИП / физлицо / иностранная компания) and the fields only some forms need.
ALTER TABLE cr_counterparties ADD COLUMN IF NOT EXISTS legal_form TEXT DEFAULT 'ul';
ALTER TABLE cr_counterparties ADD COLUMN IF NOT EXISTS country TEXT DEFAULT '';
ALTER TABLE cr_counterparties ADD COLUMN IF NOT EXISTS passport TEXT DEFAULT '';

-- Contract files: a human title, and which card section the file belongs to (files / specs).
ALTER TABLE cr_contract_files ADD COLUMN IF NOT EXISTS title TEXT DEFAULT '';
ALTER TABLE cr_contract_files ADD COLUMN IF NOT EXISTS section TEXT DEFAULT 'files';
