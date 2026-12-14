-- Approval template is applied automatically to a new contract with this organization and kind
ALTER TABLE cr_approval_templates ADD COLUMN IF NOT EXISTS org_id INTEGER DEFAULT 0;
ALTER TABLE cr_approval_templates ADD COLUMN IF NOT EXISTS doc_type_id INTEGER DEFAULT 0;
