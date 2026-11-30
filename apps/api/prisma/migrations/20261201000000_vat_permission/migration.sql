-- Permiso para cambiar la alícuota de IVA de una operación (el IVA por defecto sale de la condición
-- fiscal de la empresa: 0 si es monotributista). Se otorga a los roles de sistema que lo incluyen.
INSERT INTO permissions (code, module, description)
VALUES ('taxes.vat.edit', 'taxes', 'Cambiar la alícuota de IVA de una operación (pedidos, notas, compras, liquidaciones)')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_code, company_id)
SELECT r.id, 'taxes.vat.edit', r.company_id FROM roles r
WHERE r.is_system AND r.code IN ('SUPERADMIN', 'OWNER', 'ADMIN', 'PURCHASING')
ON CONFLICT DO NOTHING;
