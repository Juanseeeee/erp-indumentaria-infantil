import { Injectable } from '@nestjs/common';
import { InvoicingPoint } from '@prisma/client';
import { DomainError, ErrorCodes } from '@erp/domain-core';
import { isValidCuit, type InvoicingPointInput } from '@erp/contracts';
import type { Tx } from '../prisma/prisma.service';
import type { RequestContext } from '../common/context';
import { UnitOfWork } from '../common/unit-of-work';
import { AuditService } from '../common/common.service';

/**
 * Puntos de facturación: cada emisor con su CUIT y punto de venta de ARCA (p. ej. «Caro» y «Fer», dos
 * titulares distintos) y puntos internos («Eventual») que emiten un comprobante X sin validez fiscal.
 * Al facturar se elige el punto; si no, se usa el predeterminado.
 */
@Injectable()
export class InvoicingPointsService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly audit: AuditService,
  ) {}

  list(ctx: RequestContext, includeInactive = false) {
    return this.uow.run(ctx, (tx) =>
      tx.invoicingPoint.findMany({ where: includeInactive ? {} : { isActive: true }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] }),
    );
  }

  /** El punto a usar: el indicado (activo) o el predeterminado. Una empresa sin puntos arranca con «Principal» (sus datos). */
  async resolve(tx: Tx, id?: string | null): Promise<InvoicingPoint> {
    let p = id ? await tx.invoicingPoint.findUnique({ where: { id } }) : await tx.invoicingPoint.findFirst({ where: { isDefault: true, isActive: true } });
    if (!p && !id && (await tx.invoicingPoint.count()) === 0) p = await this.createPrincipal(tx);
    if (!p) {
      throw new DomainError(
        ErrorCodes.VALIDACION,
        id ? 'El punto de facturación no existe.' : 'No hay un punto de facturación predeterminado: configuralo en Configuración → Empresa → Puntos de facturación.',
      );
    }
    if (!p.isActive) throw new DomainError(ErrorCodes.VALIDACION, `El punto de facturación «${p.name}» está desactivado.`);
    return p;
  }

  private async createPrincipal(tx: Tx) {
    const company = await tx.company.findFirstOrThrow();
    const configured = await tx.setting.findUnique({ where: { companyId_key: { companyId: company.id, key: 'sales.pointOfSale' } } });
    const branch = await tx.branch.findFirst({ where: { isActive: true, arcaPointOfSale: { not: null } }, orderBy: { name: 'asc' } });
    const pointOfSale = Number(configured?.value ?? branch?.arcaPointOfSale ?? 1);
    return tx.invoicingPoint.create({
      data: { companyId: company.id, name: 'Principal', kind: 'ARCA', legalName: company.legalName, cuit: company.cuit, taxCondition: company.taxCondition, address: company.address, pointOfSale, isDefault: true },
    });
  }

  create(ctx: RequestContext, input: InvoicingPointInput) {
    return this.uow.run(ctx, async (tx) => this.save(tx, ctx, null, input));
  }

  update(ctx: RequestContext, id: string, input: InvoicingPointInput) {
    return this.uow.run(ctx, async (tx) => this.save(tx, ctx, id, input));
  }

  private async save(tx: Tx, ctx: RequestContext, id: string | null, input: InvoicingPointInput) {
    if (input.kind === 'ARCA' && !isValidCuit(input.cuit ?? '')) throw new DomainError(ErrorCodes.VALIDACION, 'El CUIT no es válido (revisá el dígito verificador).');
    const before = id ? await tx.invoicingPoint.findUnique({ where: { id } }) : null;
    if (id && !before) throw new DomainError(ErrorCodes.NO_ENCONTRADO, 'El punto de facturación no existe.', 404);
    // Cambiar el punto de venta o el CUIT de un punto con comprobantes rompería la numeración.
    if (before) {
      const used = await tx.fiscalDocument.count({ where: { invoicingPointId: id!, number: { not: null } } });
      if (used && (before.pointOfSale !== input.pointOfSale || (before.cuit ?? null) !== (input.cuit ?? null) || before.kind !== input.kind)) {
        throw new DomainError(ErrorCodes.VALIDACION, 'El punto ya emitió comprobantes: no se le puede cambiar el tipo, el CUIT ni el punto de venta. Creá otro punto.');
      }
    }
    if (input.isDefault && !input.isActive) throw new DomainError(ErrorCodes.VALIDACION, 'El punto predeterminado tiene que estar activo.');
    if (input.isDefault) await tx.invoicingPoint.updateMany({ where: { isDefault: true, ...(id ? { id: { not: id } } : {}) }, data: { isDefault: false } });
    const data = {
      name: input.name,
      kind: input.kind,
      legalName: input.legalName,
      cuit: input.kind === 'ARCA' ? input.cuit! : null,
      taxCondition: input.kind === 'ARCA' ? input.taxCondition! : null,
      address: input.address ?? null,
      grossIncome: input.grossIncome ?? null,
      activityStart: input.activityStart ? new Date(`${input.activityStart}T00:00:00Z`) : null,
      pointOfSale: input.pointOfSale,
      arcaMode: input.kind === 'ARCA' ? input.arcaMode : 'SIMULATED',
      isDefault: input.isDefault,
      isActive: input.isActive,
    };
    const dup = await tx.invoicingPoint.findFirst({ where: { name: input.name, ...(id ? { id: { not: id } } : {}) } });
    if (dup) throw new DomainError(ErrorCodes.DUPLICADO, `Ya hay un punto de facturación «${input.name}».`, 409);
    const p = id ? await tx.invoicingPoint.update({ where: { id }, data }) : await tx.invoicingPoint.create({ data: { ...data, companyId: ctx.companyId } });
    await this.audit.log(tx, ctx, { entity: 'invoicing_point', entityId: p.id, action: id ? 'update' : 'create', diff: data });
    return p;
  }
}
