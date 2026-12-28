-- Instructivo por etapa de la ficha técnica ({ stageId: texto }): se imprime en PDF para llevar al taller.
ALTER TABLE "tech_sheet_versions" ADD COLUMN "stage_instructions" JSONB NOT NULL DEFAULT '{}';
