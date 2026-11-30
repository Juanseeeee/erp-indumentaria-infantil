-- Pagos de comisiones a vendedores: el saldo a pagar del vendedor es liquidaciones − pagos vigentes.
-- Cada pago sale de caja/banco como un gasto (expense_id); si el gasto se anula, el pago deja de contar.
CREATE TABLE "commission_payments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "seller_user_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "expense_id" UUID NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,
    CONSTRAINT "commission_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "commission_payments_amount" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "commission_payments_expense_id_key" ON "commission_payments"("expense_id");
CREATE UNIQUE INDEX "commission_payments_company_id_number_key" ON "commission_payments"("company_id", "number");
CREATE INDEX "commission_payments_company_id_seller_user_id_idx" ON "commission_payments"("company_id", "seller_user_id");
ALTER TABLE "commission_payments" ADD CONSTRAINT "commission_payments_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON "commission_payments" TO erp_app;
ALTER TABLE "commission_payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "commission_payments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "commission_payments" USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
