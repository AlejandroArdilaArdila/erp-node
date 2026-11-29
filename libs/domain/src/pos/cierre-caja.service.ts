import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { exigirAccesoAUsuario, type UsuarioAutenticado } from '@erp/domain/auth';
import { type FacturaPos, FacturasPosService } from '@erp/domain/facturacion';
import {
  Decimal,
  formatearFecha,
  formatearFechaHora,
  phpEntero,
  phpEnteroDeEntrada,
  type PhpJson,
  phpJsonDecode,
  PhpDecimal,
  Reloj,
} from '@erp/shared';
import { AperturasRepositorio } from './aperturas.repositorio.js';
import { textoRecortado } from './entrada.js';
import { MovimientosCajaRepositorio } from './movimientos-caja.repositorio.js';
import { TerminalesRepositorio } from './terminales.repositorio.js';
import { UbicacionesCaja } from './ubicaciones-caja.js';

interface CantidadValor {
  cantidad: number;
  valor: number;
}

/** Respuesta de POST /api.php/integrospos/cashcontrol/getCierreCaja (contrato apipos). */
export interface CierreCajaLegado {
  totalVentas: number;
  totalAperturaCaja: number;
  fechaApertura: string;
  ref_local: string | null;
  fk_apertura: number;
  almacen: string | null;
  turno: string | null;
  sucursal: string | null;
  device_ape: string;
  /** El JSON de la columna como texto, igual que lo devolvía Eloquent (sin cast). */
  observacion: string | null;
  mEfectivo: number;
  mTransferencia: number;
  totalEntradas: number;
  totalSalidas: number;
  ventasTotales: Array<{ idMetodo: number; tipo: string; valor: number }>;
  cantidadFacturas: {
    POS: CantidadValor;
    ELECTRONICAS: CantidadValor;
    BORRADOR: CantidadValor;
    NOTAS_CREDITO: CantidadValor;
  };
}

/** `(int) $valor` de un valor decodificado de JSON (PhpJson). */
function enteroDeJson(valor: PhpJson | undefined): number {
  if (valor instanceof PhpDecimal) return Math.trunc(valor.valor);
  if (valor instanceof Map) return valor.size > 0 ? 1 : 0;
  return phpEntero(valor ?? 0);
}

/** `strtoupper()` de PHP 8: solo letras ASCII. */
function mayusculasAscii(texto: string): string {
  return texto.replace(/[a-z]+/g, (letras) => letras.toUpperCase());
}

/** Clave de `cantidadFacturas` según tipo_fac de una factura estándar. */
const CLAVE_POR_TIPO_FAC: Record<number, 'POS' | 'ELECTRONICAS' | 'BORRADOR'> = {
  2: 'POS',
  1: 'ELECTRONICAS',
  3: 'BORRADOR',
};

@Injectable()
export class CierreCajaService {
  constructor(
    private readonly aperturas: AperturasRepositorio,
    private readonly terminales: TerminalesRepositorio,
    private readonly movimientos: MovimientosCajaRepositorio,
    private readonly ubicaciones: UbicacionesCaja,
    private readonly facturas: FacturasPosService,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Réplica de AperturaCierreService::getCierreCaja (apipos): datos para el
   * cuadre de la caja abierta del usuario `idTerminal` (la del equipo `device`
   * si hay una; si no, la última abierta).
   *
   * Corrige apipos (ADR 0008):
   * - R4: sumas con decimal exacto (apipos sumaba en float);
   * - "hoy" y "ahora" en hora local (apipos usaba UTC);
   * - S7: `idTerminal` debe ser el usuario de la DOLAPIKEY o un administrador;
   * - un pago de `metodoPago` que no es un objeto se ignora (apipos: 500).
   * Lo que se conserva y está anotado como B8 en docs/pendientes-equipo.md:
   * ventas solo del día de la apertura, mEfectivo sin restar el cambio, conteo
   * de facturas de hoy en cualquier estado y movimientos por usuario y fecha.
   */
  async cierre(
    entrada: Record<string, unknown>,
    actual: UsuarioAutenticado,
  ): Promise<CierreCajaLegado> {
    const idUsuario = phpEnteroDeEntrada(entrada.idTerminal ?? null);
    const dispositivo = textoRecortado(entrada.device ?? '');
    // Con idTerminal 0 no hay apertura y responde el 403 de siempre.
    if (idUsuario !== 0) exigirAccesoAUsuario(actual, idUsuario);

    const apertura =
      (dispositivo !== '' ? await this.aperturas.abiertaDeUsuario(idUsuario, dispositivo) : null) ??
      (await this.aperturas.abiertaDeUsuario(idUsuario, null));
    if (!apertura) {
      throw new HttpException(
        { error: 'NO SE ENCONTRÓ APERTURA DE CAJA ACTIVA' },
        HttpStatus.FORBIDDEN,
      );
    }

    const terminal = (await this.terminales.ultimaTerminalDeUsuario(idUsuario)) ?? 0;
    const ahora = this.reloj.ahora();
    const diaApertura = apertura.fechaApertura.slice(0, 10);

    const [metodos, facturasSesion, facturasHoy, totales, ubicacion] = await Promise.all([
      this.facturas.metodosPago(),
      this.facturas.deTerminalEnDia({
        terminal,
        dia: diaApertura,
        tipos: [0, 2],
        estados: [1, 2],
      }),
      this.facturas.deTerminalEnDia({ terminal, dia: formatearFecha(ahora) }),
      this.movimientos.totalesPorTipo(idUsuario, apertura.fechaApertura, formatearFechaHora(ahora)),
      this.ubicaciones.describir([apertura.idAlmacen]),
    ]);

    const ventas = this.ventasDeSesion(facturasSesion, metodos);
    const total = (tipo: number) =>
      Decimal.desdeTexto(totales.find((t) => t.tipo === tipo)?.total ?? '0').aNumero();

    return {
      totalVentas: ventas.total.aNumero(),
      totalAperturaCaja: apertura.base,
      fechaApertura: apertura.fechaApertura,
      ref_local: apertura.refLocal,
      fk_apertura: apertura.id,
      almacen: ubicacion(apertura.idAlmacen).almacen,
      turno: apertura.turno,
      sucursal: ubicacion(apertura.idAlmacen).sucursal,
      device_ape: apertura.dispositivoApertura ?? '',
      observacion: apertura.observacion,
      mEfectivo: ventas.efectivo.aNumero(),
      mTransferencia: ventas.transferencia.aNumero(),
      totalEntradas: total(1),
      totalSalidas: total(2),
      ventasTotales: [...ventas.porMetodo].map(([idMetodo, valor]) => ({
        idMetodo,
        tipo: metodos.get(idMetodo) ?? 'Sin método',
        valor: valor.aNumero(),
      })),
      cantidadFacturas: this.cantidadFacturas(facturasHoy),
    };
  }

  /** Total, efectivo, transferencias y neto por método de las facturas de la sesión. */
  private ventasDeSesion(facturas: FacturaPos[], metodos: Map<number, string>) {
    let total = Decimal.CERO;
    let efectivo = Decimal.CERO;
    let transferencia = Decimal.CERO;
    const porMetodo = new Map<number, Decimal>();

    for (const factura of facturas) {
      total = total.sumar(Decimal.desdeTexto(factura.total));
      const pagos = phpJsonDecode(factura.metodoPago ?? '');
      if (!(pagos instanceof Map)) continue;

      for (const pago of pagos.values()) {
        if (!(pago instanceof Map)) continue;
        const idMetodo = enteroDeJson(pago.get('idMetodo'));
        const valor = Decimal.desdeValorPhp(pago.get('valor') ?? 0);
        const esEfectivo = mayusculasAscii(metodos.get(idMetodo) ?? '').includes('EFEC');

        let regresado = Decimal.CERO;
        if (esEfectivo) {
          efectivo = efectivo.sumar(valor);
          regresado = Decimal.desdeValorPhp(factura.regreso ?? 0);
        } else {
          transferencia = transferencia.sumar(valor);
        }
        porMetodo.set(
          idMetodo,
          (porMetodo.get(idMetodo) ?? Decimal.CERO).sumar(valor).restar(regresado),
        );
      }
    }
    return { total, efectivo, transferencia, porMetodo };
  }

  /** Cantidad y valor de las facturas de hoy por tipo de documento. */
  private cantidadFacturas(facturas: FacturaPos[]): CierreCajaLegado['cantidadFacturas'] {
    const grupos = {
      POS: { cantidad: 0, valor: Decimal.CERO },
      ELECTRONICAS: { cantidad: 0, valor: Decimal.CERO },
      BORRADOR: { cantidad: 0, valor: Decimal.CERO },
      NOTAS_CREDITO: { cantidad: 0, valor: Decimal.CERO },
    };
    for (const factura of facturas) {
      const clave =
        factura.tipo === 2
          ? 'NOTAS_CREDITO'
          : factura.tipo === 0
            ? CLAVE_POR_TIPO_FAC[phpEntero(factura.tipoFac ?? 0)]
            : undefined;
      if (clave === undefined) continue;
      grupos[clave].cantidad++;
      grupos[clave].valor = grupos[clave].valor.sumar(Decimal.desdeTexto(factura.total));
    }
    const salida = (g: { cantidad: number; valor: Decimal }) => ({
      cantidad: g.cantidad,
      valor: g.valor.aNumero(),
    });
    return {
      POS: salida(grupos.POS),
      ELECTRONICAS: salida(grupos.ELECTRONICAS),
      BORRADOR: salida(grupos.BORRADOR),
      NOTAS_CREDITO: salida(grupos.NOTAS_CREDITO),
    };
  }
}
