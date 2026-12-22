-- Phase 2b-4 — clients et fournisseurs persistés.
-- Les routes CRUD génériques acceptent des champs arbitraires (ex. :
-- commentaire) qui n'ont pas de colonne : ils sont conservés en JSON pour
-- survivre à une relecture MySQL, comme sales/invoices/payments (006).
ALTER TABLE clients ADD COLUMN extra JSON;
ALTER TABLE fournisseurs ADD COLUMN extra JSON;
