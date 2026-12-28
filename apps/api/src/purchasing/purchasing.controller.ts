import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  GoodsReceiptCreateInput,
  GoodsReceiptCreateSchema,
  PurchaseOrderCreateInput,
  PurchaseOrderCreateSchema,
  PurchaseRequestCreateSchema,
  SupplierInvoiceCreateInput,
  SupplierInvoiceCreateSchema,
  zQueryBool,
} from '@erp/contracts';
import { Ctx, RequirePermissions } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import type { RequestContext } from '../common/context';
import { PurchasingService } from './purchasing.service';

const Page = z.object({
  status: z.string().optional(),
  supplierId: z.string().uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
const InvoiceDefaultsQuery = z.object({
  supplierId: z.string().uuid().optional(),
  docType: SupplierInvoiceCreateSchema.shape.docType.default('FA'),
  pointOfSale: z.coerce.number().int().min(0).max(99999).optional(),
});
const ReceiptQuery = z.object({ supplierId: z.string().uuid().optional(), pendingInvoice: zQueryBool().default(false) });
const Reason = z.object({ reason: z.string().trim().min(3, 'Indicá el motivo') });

const LastPricesQuery = z.object({
  itemIds: z.string().transform((v) => v.split(',').filter(Boolean)).pipe(z.array(z.string().uuid()).max(200)),
  supplierId: z.string().uuid().optional(),
});

@Controller('purchasing')
export class PurchasingController {
  constructor(private readonly purchasing: PurchasingService) {}

  @Get('requests')
  @RequirePermissions('purchasing.view')
  requests(@Ctx() ctx: RequestContext, @Query(new ZodPipe(Page)) q: z.infer<typeof Page>) {
    return this.purchasing.listRequests(ctx, q.status);
  }

  @Post('requests')
  @RequirePermissions('purchasing.order')
  createRequest(@Ctx() ctx: RequestContext, @Body(new ZodPipe(PurchaseRequestCreateSchema)) b: z.infer<typeof PurchaseRequestCreateSchema>) {
    return this.purchasing.createRequest(ctx, b);
  }

  @Post('requests/:id/cancel')
  @RequirePermissions('purchasing.order')
  cancelRequest(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.purchasing.cancelRequest(ctx, id);
  }

  /** Último precio de compra de cada artículo (de ese proveedor si lo hay) para precargar una OC. */
  @Get('last-prices')
  @RequirePermissions('purchasing.view')
  lastPrices(@Ctx() ctx: RequestContext, @Query(new ZodPipe(LastPricesQuery)) q: z.infer<typeof LastPricesQuery>) {
    return this.purchasing.lastPrices(ctx, q.itemIds, q.supplierId ?? null);
  }

  @Get('orders')
  @RequirePermissions('purchasing.view')
  orders(@Ctx() ctx: RequestContext, @Query(new ZodPipe(Page)) q: z.infer<typeof Page>) {
    return this.purchasing.listOrders(ctx, q);
  }

  @Get('orders/:id')
  @RequirePermissions('purchasing.view')
  order(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.purchasing.getOrder(ctx, id);
  }

  @Post('orders')
  @RequirePermissions('purchasing.order')
  createOrder(@Ctx() ctx: RequestContext, @Body(new ZodPipe(PurchaseOrderCreateSchema)) b: PurchaseOrderCreateInput) {
    return this.purchasing.createOrder(ctx, b);
  }

  @Post('orders/:id/approve')
  @RequirePermissions('purchasing.approve')
  approve(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.purchasing.approveOrder(ctx, id);
  }

  @Post('orders/:id/cancel')
  @RequirePermissions('purchasing.order')
  cancel(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(Reason)) b: z.infer<typeof Reason>) {
    return this.purchasing.cancelOrder(ctx, id, b.reason);
  }

  @Get('receipts')
  @RequirePermissions('purchasing.view')
  receipts(@Ctx() ctx: RequestContext, @Query(new ZodPipe(ReceiptQuery)) q: z.infer<typeof ReceiptQuery>) {
    return this.purchasing.listReceipts(ctx, q);
  }

  @Get('receipts/:id')
  @RequirePermissions('purchasing.view')
  receipt(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.purchasing.getReceipt(ctx, id);
  }

  @Post('receipts')
  @RequirePermissions('purchasing.receive')
  createReceipt(@Ctx() ctx: RequestContext, @Body(new ZodPipe(GoodsReceiptCreateSchema)) b: GoodsReceiptCreateInput) {
    return this.purchasing.createReceipt(ctx, b);
  }

  @Get('invoices')
  @RequirePermissions('purchasing.view')
  invoices(@Ctx() ctx: RequestContext, @Query(new ZodPipe(Page)) q: z.infer<typeof Page>) {
    return this.purchasing.listInvoices(ctx, q);
  }

  /** Valores sugeridos al cargar un comprobante: puntos de venta configurados y próximo número. */
  @Get('invoices/defaults')
  @RequirePermissions('purchasing.invoice')
  invoiceDefaults(@Ctx() ctx: RequestContext, @Query(new ZodPipe(InvoiceDefaultsQuery)) q: z.infer<typeof InvoiceDefaultsQuery>) {
    return this.purchasing.invoiceDefaults(ctx, q);
  }

  @Get('invoices/:id')
  @RequirePermissions('purchasing.view')
  invoice(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.purchasing.getInvoice(ctx, id);
  }

  @Post('invoices')
  @RequirePermissions('purchasing.invoice')
  createInvoice(@Ctx() ctx: RequestContext, @Body(new ZodPipe(SupplierInvoiceCreateSchema)) b: SupplierInvoiceCreateInput) {
    return this.purchasing.createInvoice(ctx, b);
  }
}
