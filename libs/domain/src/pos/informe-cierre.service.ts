import { Injectable } from '@nestjs/common';
import { DirectorioUsuariosService } from '@erp/domain/auth';
import { type CuentaBancaria, type FacturaPos, FacturasPosService } from '@erp/domain/facturacion';
import {
  Decimal,
  phpEntero,
  type PhpJson,
  phpJsonDecode,
  phpJsonFalso,
  PhpDecimal,
  phpTrim,
  phpVacio,
} from '@erp/shared';
import { type AperturaParaInforme, AperturasRepositorio } from './aperturas.repositorio.js';
import {
  type MovimientoDeApertura,
  MovimientosCajaRepositorio,
} from './movimientos-caja.repositorio.js';
import { UbicacionesCaja } from './ubicaciones-caja.js';

interface FacturaInforme {
  ref: string;
  fecha_fmt: string | null;
  total_ttc: number;
  metodo: string;
}

/** Informe de cierre de una apertura (bloque `cierre` de cashcontrol/cierreCaja). */
export interface InformeCierreLegado {
  rowid: number;
  fk_user: number;
  usuario: string;
  almacen: string | null;
  turno: string | null;
  sucursal: string | null;
  estado: number;
  fecha_apertura: string;
  fecha_cierre: string | null;
  fmtFechaAp: string;
  fmtFechaCi: string;
  base: number;
  totalVentas: number;
  totalVentasCalculado: number;
  totalVentasBD: number;
  mEfectivo: number;
  mTransferencia: number;
  mEntradas: number;
  mSalidas: number;
  facturasPos: FacturaInforme[];
  facturasElec: FacturaInforme[];
  facturasBorrador: FacturaInforme[];
  devoluciones: FacturaInforme[];
  totalPos: number;
  totalElec: number;
  totalBorrador: number;
  totalDev: number;
  ventas_medios_bd: string | null;
  /** Nombre del método → valor, en el orden en que aparecen (objeto JSON; [] si está vacío). */
  metodosPago: Map<string, number>;
  monto_contado_cajero: number | null;
  datos: PhpJson;
  entradasSalidas: Array<{
    tipo: number;
    monto: number;
    fecha_fmt: string | null;
    descripcion: string;
    metodo_nombre: string;
  }>;
  device_ape: string;
  device_cierre: string;
  observacion: string;
}

/** `(int) $valor` de un valor decodificado de JSON. */
function enteroDeJson(valor: PhpJson | undefined): number {
  if (valor instanceof PhpDecimal) return Math.trunc(valor.valor);
  if (valor instanceof Map) return valor.size > 0 ? 1 : 0;
  return phpEntero(valor ?? 0);
}

/** `(string)` de un valor de JSON, para `implode()`. */
function textoDeJson(valor: PhpJson): string {
  if (valor === null || valor === false) return '';
  if (valor === true) return '1';
  if (valor instanceof PhpDecimal) return String(valor.valor);
  if (valor instanceof Map) return 'Array';
  return String(valor);
}

/** strtoupper() de PHP 8: solo letras ASCII. */
const mayusculasAscii = (t: string) => t.replace(/[a-z]+/g, (l) => l.toUpperCase());

/** 'Y-m-d…' → 'd/m/Y' (y ' H:i' si se pide). */
function fechaCorta(fecha: string | null, conHora = false): string | null {
  if (!fecha) return null;
  const [anio, mes, dia] = fecha.slice(0, 10).split('-');
  const base = `${dia}/${mes}/${anio}`;
  return conHora ? `${base} ${fecha.slice(11, 16) || '00:00'}` : base;
}

/** Tipo de documento (tipo_fac) de las facturas estándar, en el orden del informe. */
const GRUPOS = [
  { tipoFac: 2, lista: 'facturasPos', total: 'totalPos' },
  { tipoFac: 1, lista: 'facturasElec', total: 'totalElec' },
  { tipoFac: 3, lista: 'facturasBorrador', total: 'totalBorrador' },
] as const;

@Injectable()
export class InformeCierreService {
  constructor(
    private readonly aperturas: AperturasRepositorio,
    private readonly movimientos: MovimientosCajaRepositorio,
    private readonly ubicaciones: UbicacionesCaja,
    private readonly facturas: FacturasPosService,
    private readonly directorio: DirectorioUsuariosService,
  ) {}

  /** trim(firstname . ' ' . lastname), como full_name de DolibarrUser. */
  private async nombreDe(idUsuario: number): Promise<string> {
    const u = (await this.directorio.nombresPorIds([idUsuario])).get(idUsuario);
    return phpTrim(`${u?.nombre ?? ''} ${u?.apellido ?? ''}`);
  }

  /**
   * Réplica de `obtenerDatosCierreApertura()` de apipos (CierresApi): facturas
   * por tipo, devoluciones, medios de pago y entradas/salidas de la apertura.
   *
   * Corrige apipos (ADR 0008): sumas con decimal exacto; solo facturas
   * validadas o pagadas (apipos contaba borradores y abandonadas); un pago que
   * no es objeto se ignora (apipos: 500). El bloque de apipos que releía
   * `ventas_medios` "si estado == 0" no se ejecutaba nunca (los estados son 1, 2
   * y 3) y no se porta: los medios salen siempre de las facturas.
   */
  async informe(
    idApertura: number,
    opciones: { marcarEditados?: boolean } = {},
  ): Promise<InformeCierreLegado | null> {
    const apertura = await this.aperturas.paraInforme(idApertura);
    if (!apertura) return null;

    const [usuario, cuentas, facturas, movimientos, ubicacion] = await Promise.all([
      this.nombreDe(apertura.idUsuario),
      this.facturas.todasLasCuentas(),
      this.facturas.deApertura({ idApertura, estados: [1, 2] }),
      this.movimientos.deApertura(idApertura),
      this.ubicaciones.describir([apertura.idAlmacen]),
    ]);
    const nombres = new Map(cuentas.map((c) => [c.id, c.nombre]));

    const ventas = this.ventas(facturas, cuentas, nombres, opciones.marcarEditados === true);
    const caja = this.entradasSalidas(movimientos, nombres);
    const calculado = ventas.totalPos.sumar(ventas.totalElec).sumar(ventas.totalBorrador);
    const enBd = apertura.totalVentas ?? 0;

    return {
      rowid: apertura.id,
      fk_user: apertura.idUsuario,
      usuario,
      almacen: ubicacion(apertura.idAlmacen).almacen,
      turno: apertura.turno,
      sucursal: ubicacion(apertura.idAlmacen).sucursal,
      estado: apertura.estado,
      fecha_apertura: apertura.fechaApertura,
      fecha_cierre: apertura.fechaCierre,
      fmtFechaAp: apertura.fechaApertura.slice(0, 10),
      fmtFechaCi: apertura.fechaCierre ? apertura.fechaCierre.slice(0, 10) : '(en curso)',
      base: apertura.base,
      // Abierta: lo calculado; cerrada: lo que guardó el POS al cerrar.
      totalVentas: apertura.estado === 1 ? calculado.aNumero() : enBd,
      totalVentasCalculado: calculado.aNumero(),
      totalVentasBD: enBd,
      mEfectivo: ventas.efectivo.aNumero(),
      mTransferencia: ventas.transferencia.aNumero(),
      mEntradas: caja.entradas.aNumero(),
      mSalidas: caja.salidas.aNumero(),
      facturasPos: ventas.facturasPos,
      facturasElec: ventas.facturasElec,
      facturasBorrador: ventas.facturasBorrador,
      devoluciones: ventas.devoluciones,
      totalPos: ventas.totalPos.aNumero(),
      totalElec: ventas.totalElec.aNumero(),
      totalBorrador: ventas.totalBorrador.aNumero(),
      totalDev: ventas.totalDev.aNumero(),
      ventas_medios_bd: apertura.ventasMedios,
      metodosPago: new Map([...ventas.porMetodo].map(([k, v]) => [k, v.aNumero()])),
      monto_contado_cajero:
        apertura.montoContadoCajero === null
          ? null
          : Decimal.desdeTexto(apertura.montoContadoCajero).aNumero(),
      datos: this.datos(apertura),
      entradasSalidas: caja.lista,
      device_ape: phpVacio(apertura.dispositivoApertura)
        ? ''
        : (apertura.dispositivoApertura as string),
      device_cierre: phpVacio(apertura.dispositivoCierre)
        ? ''
        : (apertura.dispositivoCierre as string),
      observacion: apertura.observacion ?? '',
    };
  }

  /** `$datos ? (json_decode($datos, true) ?: null) : null` */
  private datos(apertura: AperturaParaInforme): PhpJson {
    if (phpVacio(apertura.datos)) return null;
    const valor = phpJsonDecode(apertura.datos as string);
    return phpJsonFalso(valor) ? null : valor;
  }

  /**
   * `marcarEditados`: como obtenerDatosCierreApertura de integros, « (editado)» tras el medio de
   * pago de las facturas con AC_MP_EDIT (apipos no lo ponía).
   */
  private ventas(
    facturas: FacturaPos[],
    cuentas: CuentaBancaria[],
    nombres: Map<number, string>,
    marcarEditados: boolean,
  ) {
    let efectivo = Decimal.CERO;
    let transferencia = Decimal.CERO;
    const porMetodo = new Map<string, Decimal>();

    const pagosDe = (json: string | null): Array<Map<number | string, PhpJson>> => {
      const pagos = phpJsonDecode(json ?? '');
      if (!(pagos instanceof Map)) return [];
      return [...pagos.values()].filter(
        (p): p is Map<number | string, PhpJson> => p instanceof Map,
      );
    };
    // resolverMetodo de apipos: los nombres de los métodos, " | " entre ellos.
    const metodo = (json: string | null) =>
      pagosDe(json)
        .map((p) => {
          const id = enteroDeJson(p.get('idMetodo'));
          return cuentas.find((c) => c.id === id)?.nombre ?? 'Método no encontrado';
        })
        .filter((n) => !phpVacio(n))
        .join(' | ');
    const acumular = (json: string | null) => {
      for (const pago of pagosDe(json)) {
        const id = enteroDeJson(pago.get('idMetodo'));
        const nombre = nombres.get(id) ?? `ID ${id}`;
        const valor = Decimal.desdeValorPhp(pago.get('valor') ?? 0);
        if (mayusculasAscii(nombre).includes('EFEC')) efectivo = efectivo.sumar(valor);
        else transferencia = transferencia.sumar(valor);
        porMetodo.set(nombre, (porMetodo.get(nombre) ?? Decimal.CERO).sumar(valor));
      }
    };
    const formatear = (f: FacturaPos): FacturaInforme => ({
      ref: f.ref,
      fecha_fmt: fechaCorta(f.fechaValidacion),
      total_ttc: Decimal.desdeTexto(f.total).aNumero(),
      metodo: metodo(f.metodoPago) + (marcarEditados && f.medioEditado ? ' (editado)' : ''),
    });

    const resultado = {
      facturasPos: [] as FacturaInforme[],
      facturasElec: [] as FacturaInforme[],
      facturasBorrador: [] as FacturaInforme[],
      devoluciones: [] as FacturaInforme[],
      totalPos: Decimal.CERO,
      totalElec: Decimal.CERO,
      totalBorrador: Decimal.CERO,
      totalDev: Decimal.CERO,
    };
    // Mismo orden que apipos (POS, electrónicas, borrador): define el orden de metodosPago.
    for (const grupo of GRUPOS) {
      for (const f of facturas) {
        if (f.tipo !== 0 || phpEntero(f.tipoFac ?? 0) !== grupo.tipoFac) continue;
        resultado[grupo.lista].push(formatear(f));
        resultado[grupo.total] = resultado[grupo.total].sumar(Decimal.desdeTexto(f.total));
        acumular(f.metodoPago);
      }
    }
    for (const f of facturas) {
      if (f.tipo !== 2) continue;
      resultado.devoluciones.push(formatear(f));
      const total = Decimal.desdeTexto(f.total);
      // abs()
      resultado.totalDev = resultado.totalDev.sumar(
        total.toString().startsWith('-') ? Decimal.CERO.restar(total) : total,
      );
    }
    return { ...resultado, efectivo, transferencia, porMetodo };
  }

  private entradasSalidas(movimientos: MovimientoDeApertura[], nombres: Map<number, string>) {
    let entradas = Decimal.CERO;
    let salidas = Decimal.CERO;
    const lista = movimientos.map((m) => {
      const monto = Decimal.desdeValorPhp(m.monto);
      if (m.tipo === 1) entradas = entradas.sumar(monto);
      if (m.tipo === 2) salidas = salidas.sumar(monto);
      return {
        tipo: m.tipo,
        monto: monto.aNumero(),
        fecha_fmt: fechaCorta(m.fecha, true),
        descripcion: m.descripcion ?? '',
        metodo_nombre: phpVacio(m.metodosPago)
          ? ''
          : this.metodoMovimiento(m.metodosPago as string, nombres),
      };
    });
    return { entradas, salidas, lista };
  }

  /** resolverMetodoES de apipos: un pago suelto o una lista; por id o por nombre. */
  private metodoMovimiento(json: string, nombres: Map<number, string>): string {
    let pagos = phpJsonDecode(json);
    if (!(pagos instanceof Map)) return '';
    const id = pagos.get('idMetodo');
    if (id !== undefined && id !== null) pagos = new Map([[0, pagos]]);

    const partes: string[] = [];
    for (const pago of pagos.values()) {
      if (!(pago instanceof Map)) continue;
      const idMetodo = pago.get('idMetodo');
      if (idMetodo !== undefined && !phpJsonFalso(idMetodo)) {
        const nombre = nombres.get(enteroDeJson(idMetodo)) ?? '';
        if (nombre !== '') {
          partes.push(nombre);
          continue;
        }
      }
      const alterno = ['nombre', 'metodo', 'tipo', 'name']
        .map((k) => pago.get(k))
        .find((v) => v !== undefined && v !== null);
      if (alterno !== undefined && alterno !== '') partes.push(textoDeJson(alterno));
    }
    return partes.join(' | ');
  }
}
