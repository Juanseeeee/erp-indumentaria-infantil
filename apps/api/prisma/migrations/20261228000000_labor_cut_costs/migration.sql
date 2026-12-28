-- Costos de producción: mano de obra propia (minutos por prenda × $/minuto) y corte por prenda.
ALTER TABLE "tech_sheet_versions" ADD COLUMN "labor_minutes" DECIMAL(10,2);
ALTER TABLE "tech_sheet_versions" ADD COLUMN "cut_cost" DECIMAL(18,2);
ALTER TABLE "tech_sheet_versions" ADD CONSTRAINT "tsv_costs" CHECK (("labor_minutes" IS NULL OR "labor_minutes" >= 0) AND ("cut_cost" IS NULL OR "cut_cost" >= 0));
ALTER TABLE "production_cost_snapshots" ADD COLUMN "labor" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "production_cost_snapshots" ADD COLUMN "cutting" DECIMAL(18,2) NOT NULL DEFAULT 0;
