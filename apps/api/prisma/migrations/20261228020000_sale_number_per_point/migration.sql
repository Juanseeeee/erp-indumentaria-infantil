-- La numeración de ventas es por punto de facturación: Caro y Fer pueden tener el mismo punto de venta.
-- La reemplaza fiscal_documents_sale_number_key (punto de facturación, tipo, número).
DROP INDEX IF EXISTS fd_sale_number;
