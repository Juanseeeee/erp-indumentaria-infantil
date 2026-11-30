import { DomainError, ErrorCodes, dec } from '@erp/domain-core';
import type { Tx } from '../prisma/prisma.service';
import { can, type RequestContext } from './context';
import { readSetting } from './common.service';

/** Alícuota que usa la empresa cuando discrimina IVA (responsable inscripto). */
export const VAT_RATE_KEY = 'sales.vatRate';

/** Condiciones fiscales que no discriminan IVA: todas las operaciones van con IVA 0. */
export const NO_VAT_CONDITIONS = ['MONOTRIBUTO', 'EXENTO'];

/**
 * IVA por defecto de las operaciones de la empresa: 0 si es monotributista o exenta; si es
 * responsable inscripta, la alícuota configurada (21 % si no se configuró).
 */
export async function defaultVatRate(tx: Tx, companyId: string): Promise<string> {
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { taxCondition: true } });
  if (NO_VAT_CONDITIONS.includes(company.taxCondition)) return '0';
  return String(await readSetting(tx, companyId, VAT_RATE_KEY, '21'));
}

/**
 * Alícuota de una operación: la pedida, o la de la empresa si no se indica. Usar una distinta a la de la
 * empresa exige el permiso `taxes.vat.edit` (el vendedor no lo tiene).
 */
export async function resolveVatRate(tx: Tx, ctx: RequestContext, requested: string | null | undefined, fallback?: string): Promise<string> {
  const base = fallback ?? (await defaultVatRate(tx, ctx.companyId));
  if (requested === null || requested === undefined || requested === '') return base;
  if (!dec(requested).eq(base) && !can(ctx, 'taxes.vat.edit')) {
    throw new DomainError(ErrorCodes.SIN_PERMISO, `No tenés permiso para cambiar el IVA (la empresa usa ${base} %).`, 403);
  }
  return dec(requested).toString();
}
