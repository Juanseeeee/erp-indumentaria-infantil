-- Puntos de facturación: cada uno es un emisor con su CUIT y punto de venta de ARCA (p. ej. «Caro» y «Fer»,
-- cada uno con su propio CUIT), o un punto interno que emite comprobantes no fiscales (letra X, sin CAE).
CREATE TABLE "invoicing_points" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "legal_name" TEXT NOT NULL,
    "cuit" TEXT,
    "tax_condition" TEXT,
    "address" TEXT,
    "gross_income" TEXT,
    "activity_start" DATE,
    "point_of_sale" INTEGER NOT NULL,
    "arca_mode" TEXT NOT NULL DEFAULT 'SIMULATED',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "invoicing_points_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ip_kind" CHECK ("kind" IN ('ARCA', 'INTERNAL')),
    CONSTRAINT "ip_arca_mode" CHECK ("arca_mode" IN ('SIMULATED', 'HOMOLOGATION', 'PRODUCTION')),
    CONSTRAINT "ip_pos" CHECK ("point_of_sale" BETWEEN 0 AND 99999),
    CONSTRAINT "ip_arca_data" CHECK ("kind" = 'INTERNAL' OR ("cuit" IS NOT NULL AND "tax_condition" IS NOT NULL))
);
CREATE UNIQUE INDEX "invoicing_points_company_id_name_key" ON "invoicing_points"("company_id", "name");
CREATE UNIQUE INDEX "invoicing_points_one_default" ON "invoicing_points"("company_id") WHERE "is_default";

GRANT SELECT, INSERT, UPDATE, DELETE ON "invoicing_points" TO erp_app;
ALTER TABLE "invoicing_points" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoicing_points" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "invoicing_points" USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

ALTER TABLE "fiscal_documents" ADD COLUMN "invoicing_point_id" UUID;
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_invoicing_point_id_fkey" FOREIGN KEY ("invoicing_point_id") REFERENCES "invoicing_points"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Las empresas que ya existen quedan con un punto «Principal» con sus datos, y sus ventas se le asignan.
INSERT INTO "invoicing_points" ("id", "company_id", "name", "kind", "legal_name", "cuit", "tax_condition", "address", "point_of_sale", "is_default")
SELECT gen_random_uuid(), c.id, 'Principal', 'ARCA', c.legal_name, c.cuit, c.tax_condition, c.address,
       COALESCE((SELECT MIN(b.arca_point_of_sale) FROM branches b WHERE b.company_id = c.id AND b.arca_point_of_sale IS NOT NULL), 1), true
FROM companies c;
UPDATE "fiscal_documents" f SET "invoicing_point_id" = p.id
FROM "invoicing_points" p WHERE p.company_id = f.company_id AND p.is_default AND f.direction = 'SALE';

-- Unicidad: las compras, por proveedor; las ventas, por punto de facturación (dos CUIT pueden tener el mismo punto de venta).
DROP INDEX "fiscal_documents_company_id_direction_party_id_doc_type_poi_key";
CREATE UNIQUE INDEX "fiscal_documents_purchase_number_key" ON "fiscal_documents"("company_id", "party_id", "doc_type", "point_of_sale", "number") WHERE "direction" = 'PURCHASE';
CREATE UNIQUE INDEX "fiscal_documents_sale_number_key" ON "fiscal_documents"("invoicing_point_id", "doc_type", "number") WHERE "direction" = 'SALE' AND "number" IS NOT NULL;
CREATE INDEX "fiscal_documents_invoicing_point_id_idx" ON "fiscal_documents"("invoicing_point_id");
