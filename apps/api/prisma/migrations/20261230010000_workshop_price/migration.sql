-- Envío a taller simplificado: el precio por prenda se carga en el envío.
ALTER TABLE "workshop_dispatches" ADD COLUMN "unit_price" DECIMAL(18,2);

-- Insumo que representa la confección de un taller externo: al recibir prendas de un taller,
-- esa línea de la ficha se reemplaza por el precio del envío (no se cuenta dos veces).
ALTER TABLE "materials" ADD COLUMN "is_workshop_labor" BOOLEAN NOT NULL DEFAULT false;
