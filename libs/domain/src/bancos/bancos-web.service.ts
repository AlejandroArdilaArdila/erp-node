import { Injectable, NotFoundException } from '@nestjs/common';
import type { ReadStream } from 'node:fs';
import { validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { type CarpetaDocumentos, DocumentosService } from '@erp/domain/documentos';
import {
  BancosWebRepositorio,
  CAMPOS_BANCO,
  type CuentaFila,
  type FichaCuenta,
  type MovimientoCuenta,
} from './bancos-web.repositorio.js';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Claves que Dolibarr guarda en la descripción de los movimientos (traducciones de es_CO). */
const CLAVES: Record<string, string> = {
  '(InitialBankBalance)': 'Saldo inicial',
  '(CustomerInvoicePayment)': 'Pago de cliente',
  '(CustomerInvoicePaymentBack)': 'Reembolso a cliente',
  '(SupplierInvoicePayment)': 'Pago a proveedor',
  '(SupplierInvoicePaymentBack)': 'Reembolso de proveedor',
  '(SocialContributionPayment)': 'Pago de impuesto o carga social',
  '(SalaryPayment)': 'Pago de salario',
  '(DonationPayment)': 'Pago de donación',
  '(ExpenseReportPayment)': 'Pago de informe de gastos',
  '(WithdrawalPayment)': 'Domiciliación',
  '(VATPayment)': 'Pago de IVA',
  '(LoanPayment)': 'Pago de préstamo',
  '(DepositRefund)': 'Devolución de anticipo',
};

/** Descripción legible: la clave traducida o el texto tal cual. */
export function descripcionMovimiento(label: string | null): string | null {
  if (!label) return null;
  return CLAVES[label.trim()] ?? label;
}

/**
 * Bancos y cajas de la aplicación web, en consulta (reemplaza compta/bank/list.php y la ficha
 * custom/integros/bank/card.php en lectura, con sus movimientos como compta/bank/bankentries_list.php):
 * listado con saldo, ficha, movimientos con saldo acumulado y documentos. Permiso banque.lire (el
 * controlador). Crear, editar, cerrar y eliminar cuentas siguen en Dolibarr.
 */
@Injectable()
export class BancosWebService {
  constructor(
    private readonly repositorio: BancosWebRepositorio,
    private readonly documentos: DocumentosService,
  ) {}

  consultar(entity: number, entrada: unknown): Promise<{ filas: CuentaFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_BANCO, entrada), entity);
  }

  private async cuenta(actor: UsuarioAutenticado, id: number): Promise<FichaCuenta> {
    const c = await this.repositorio.ficha(id, actor.entity);
    if (!c) throw new NotFoundException({ error: 'La cuenta no existe.' });
    return c;
  }

  ficha(actor: UsuarioAutenticado, id: number): Promise<FichaCuenta> {
    return this.cuenta(actor, id);
  }

  async movimientos(
    actor: UsuarioAutenticado,
    id: number,
    consulta: { desde?: string; cantidad?: string; fechaDesde?: string; fechaHasta?: string },
  ): Promise<{ total: number; movimientos: MovimientoCuenta[] }> {
    await this.cuenta(actor, id);
    const desde = Math.max(0, Number.parseInt(consulta.desde ?? '0', 10) || 0);
    const cantidad = Math.min(
      500,
      Math.max(1, Number.parseInt(consulta.cantidad ?? '50', 10) || 50),
    );
    const fecha = (v: string | undefined) => (v && FECHA.test(v) ? v : null);
    const r = await this.repositorio.movimientos(id, desde, cantidad, {
      desde: fecha(consulta.fechaDesde),
      hasta: fecha(consulta.fechaHasta),
    });
    return {
      total: r.total,
      movimientos: r.movimientos.map((m) => ({
        ...m,
        descripcion: descripcionMovimiento(m.descripcion),
      })),
    };
  }

  // ── Documentos (documents/bank/<ref>, solo lectura) ─────────────────────────────────────

  private carpeta(c: FichaCuenta): CarpetaDocumentos {
    return { modulo: 'bank', id: c.id, subcarpeta: c.ref, tipoObjeto: 'bank_account' };
  }

  async listarDocumentos(actor: UsuarioAutenticado, id: number) {
    const c = await this.cuenta(actor, id);
    const r = await this.documentos.listar(this.carpeta(c), actor.entity);
    return { ...r, editable: false };
  }

  async abrirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    const c = await this.cuenta(actor, id);
    return this.documentos.abrir(this.carpeta(c), nombre);
  }
}
