import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { DiccionariosService } from '@erp/domain/configuracion';
import { CarteraService, type FacturaCartera } from '@erp/domain/facturacion';
import { Decimal, formatearFecha, phpString, phpTrim, Reloj } from '@erp/shared';
import { type ClienteCartera, ClientesRepositorio } from './clientes.repositorio.js';

interface FacturaPendienteLegado {
  factura_id: number;
  ref: string;
  total_factura: number;
  abonos: number;
  saldo_pendiente: number;
  fecha_factura: string;
  fecha_vencimiento: string;
  dias_vencidos: number;
}

/** Cartera de un cliente (contrato apipos de pos/client/pendingInvoices). */
export interface CarteraClienteLegado {
  cliente: {
    rowid: number;
    nombre: string;
    direccion: string;
    telefono: string;
    cupo_autorizado: number;
    cupo_utilizado: number;
    cupo_disponible: number;
    diasPlazoCupo: number;
  };
  facturas_pendientes: FacturaPendienteLegado[];
}

export type FacturasPendientesLegado =
  ({ status: 200 } & CarteraClienteLegado) | { status: 200; clientes: CarteraClienteLegado[] };

const MS_POR_DIA = 86_400_000;
const UNO = Decimal.desdeTexto('1');
const aMs = (dia: string) => Date.parse(`${dia}T00:00:00Z`);
const diaMas = (dia: string, dias: number) =>
  new Date(aMs(dia) + dias * MS_POR_DIA).toISOString().slice(0, 10);

@Injectable()
export class CarteraClientesService {
  constructor(
    private readonly clientes: ClientesRepositorio,
    private readonly cartera: CarteraService,
    private readonly diccionarios: DiccionariosService,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Réplica de ClientesService::obtenerFacturasPendientes (apipos), para
   * POST pos/client/pendingInvoices: cartera pendiente y cupo de crédito del
   * cliente con `documentoId` (siren), o de todos los clientes con cupo si el
   * documento viene vacío o es "0". El permiso lo exige el controlador.
   *
   * Una factura está pendiente si no es borrador ni abandonada, no se cerró por
   * reemplazo y su saldo (total − pagos − notas crédito) es mayor a 1.
   *
   * Corrige apipos (ADR 0008): saldos, abonos y cupos con decimal exacto
   * (apipos sumaba en float) y "hoy" en hora local para los días vencidos
   * (apipos: UTC). Todos los clientes se consultan en una sola consulta de
   * facturas (apipos: una por cliente).
   */
  async pendientes(entrada: Record<string, unknown>): Promise<FacturasPendientesLegado> {
    const valor = entrada.documentoId ?? '';
    if (valor !== null && typeof valor === 'object') throw new Error('Array to string conversion');
    const documento = phpTrim(phpString(valor));

    if (documento === '' || documento === '0') {
      const conCupo = await this.clientes.paraCartera({ conCupo: true });
      return { status: 200, clientes: await this.carteras(conCupo) };
    }
    const [cliente] = await this.clientes.paraCartera({ documento });
    if (!cliente) {
      throw new HttpException(
        { message: `No se encontro un cliente con documento [${documento}]` },
        HttpStatus.NOT_FOUND,
      );
    }
    const [cartera] = await this.carteras([cliente]);
    return { status: 200, ...cartera };
  }

  private async carteras(clientes: ClienteCartera[]): Promise<CarteraClienteLegado[]> {
    if (clientes.length === 0) return [];
    const [facturas, dias] = await Promise.all([
      this.cartera.noPagadasPorCliente(clientes.map((c) => c.id)),
      this.diccionarios.diasTerminosPago(),
    ]);
    const hoy = formatearFecha(this.reloj.ahora());
    return clientes.map((c) => this.carteraDe(c, facturas.get(c.id) ?? [], dias, hoy));
  }

  private carteraDe(
    cliente: ClienteCartera,
    facturas: FacturaCartera[],
    dias: Map<number, number | null>,
    hoy: string,
  ): CarteraClienteLegado {
    let utilizado = Decimal.CERO;
    const pendientes: FacturaPendienteLegado[] = [];

    for (const f of facturas) {
      const total = Decimal.desdeTexto(f.total);
      const abonos = Decimal.desdeTexto(f.pagos).sumar(Decimal.desdeTexto(f.notasCredito));
      const saldo = total.restar(abonos);
      if (!saldo.mayorQue(UNO)) continue;

      const vence = this.vencimiento(f, cliente, dias);
      const diasVencidos = vence !== null && vence < hoy ? (aMs(hoy) - aMs(vence)) / MS_POR_DIA : 0;
      utilizado = utilizado.sumar(saldo);
      pendientes.push({
        factura_id: f.id,
        ref: f.ref,
        total_factura: total.aNumero(),
        abonos: abonos.redondear(2).aNumero(),
        saldo_pendiente: saldo.redondear(2).aNumero(),
        fecha_factura: f.fecha ? f.fecha.slice(0, 10) : '',
        fecha_vencimiento: vence ?? '',
        dias_vencidos: diasVencidos,
      });
    }

    const autorizado = Decimal.desdeValorPhp(cliente.cupoBase ?? 0);
    const usado = utilizado.redondear(2);
    const plazo = cliente.condReglement === null ? 0 : (dias.get(cliente.condReglement) ?? 0);
    return {
      cliente: {
        rowid: cliente.id,
        nombre: cliente.nom ?? '',
        direccion: cliente.address ?? '',
        telefono: cliente.phone ?? '',
        cupo_autorizado: autorizado.aNumero(),
        cupo_utilizado: usado.aNumero(),
        cupo_disponible: autorizado.restar(usado).redondear(2).aNumero(),
        // calcularDiasPlazoCupo(): 0 o 1 día cuentan como de contado.
        diasPlazoCupo: plazo <= 1 ? 0 : plazo,
      },
      facturas_pendientes: pendientes,
    };
  }

  /**
   * date_lim_reglement; si no tiene, fecha de la factura + días de su condición
   * de pago (o la del cliente), como calcula Dolibarr al validar. Sin fecha → null.
   */
  private vencimiento(
    f: FacturaCartera,
    cliente: ClienteCartera,
    dias: Map<number, number | null>,
  ): string | null {
    if (f.fechaLimite) return f.fechaLimite.slice(0, 10);
    if (!f.fecha) return null;
    const condicion = f.idCondicionPago || cliente.condReglement || 0;
    return diaMas(f.fecha.slice(0, 10), Math.max(0, dias.get(condicion) ?? 0));
  }
}
