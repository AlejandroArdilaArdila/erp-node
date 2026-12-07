import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DirectorioUsuariosService } from '@erp/domain/auth';
import { FacturasPosService } from '@erp/domain/facturacion';
import { Decimal, phpTrim, Reloj } from '@erp/shared';
import {
  agruparPorDia,
  type DiaCaja,
  type MovimientosSesion,
  movimientosVacios,
  type SesionCaja,
  sesionCaja,
  type SesionCajaBase,
  sumarMetodoPago,
} from './aperturas-web.reglas.js';
import { AperturasWebRepositorio } from './aperturas-web.repositorio.js';
import { type InformeCierreLegado, InformeCierreService } from './informe-cierre.service.js';
import { UbicacionesCaja } from './ubicaciones-caja.js';

export interface ListaAperturas {
  desde: string;
  hasta: string;
  dias: DiaCaja[];
  sesiones: SesionCaja[];
  /** Ventas de todas las cajas del rango (facturas validadas o pagadas). */
  totalVentas: string;
}

/** Informe de cierre para la web (sin el JSON del POS y con los medios como pares). */
export type InformeCajaWeb = Omit<InformeCierreLegado, 'metodosPago' | 'datos'> & {
  metodos: Array<[string, number]>;
};

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const valido = (f: string) => {
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
};
/** Más de un año de cajas no se pide de una vez. */
const MAX_DIAS = 366;

/**
 * Aperturas y cierres de caja del POS (cierres.php y getCierres de integrospos): cada cajero y
 * día con sus sesiones, ventas por medio de pago, entradas, salidas, notas crédito, total de la
 * caja y diferencia con lo que contó el cajero; y el informe de cierre de una sesión.
 *
 * Corrige integros (ver docs/pendientes-equipo.md): ventas, notas y entradas/salidas por la
 * apertura (fk_apertura) y no por usuario y hora (que mezclaba cajas del mismo cajero); notas
 * crédito iguales en el día y en la sesión; solo facturas validadas o pagadas, como el informe
 * de cierre; sin filas repetidas por un almacén en varias sucursales.
 */
@Injectable()
export class AperturasWebService {
  constructor(
    private readonly repositorio: AperturasWebRepositorio,
    private readonly facturas: FacturasPosService,
    private readonly directorio: DirectorioUsuariosService,
    private readonly ubicaciones: UbicacionesCaja,
    private readonly informes: InformeCierreService,
    private readonly reloj: Reloj,
  ) {}

  private rango(desde?: string, hasta?: string): { desde: string; hasta: string } {
    const hoy = this.reloj.ahora();
    const local = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const h = hasta || local(hoy);
    const d =
      desde || local(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 30, 12, 0, 0));
    if (!DIA.test(d) || !valido(d) || !DIA.test(h) || !valido(h)) {
      throw new BadRequestException({ error: 'Fechas inválidas.' });
    }
    if (h < d) throw new BadRequestException({ error: 'La fecha final es anterior a la inicial.' });
    const dias = (Date.parse(`${h}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000;
    if (dias >= MAX_DIAS) {
      throw new BadRequestException({ error: 'Elija un rango de hasta un año.' });
    }
    return { desde: d, hasta: h };
  }

  async lista(desde?: string, hasta?: string): Promise<ListaAperturas> {
    const r = this.rango(desde, hasta);
    const aperturas = await this.repositorio.aperturas(r.desde, r.hasta);
    const ids = aperturas.map((a) => a.id);
    const [facturas, movimientos, errores, cuentas, nombres, ubicacion] = await Promise.all([
      this.facturas.deAperturas(ids),
      this.repositorio.movimientos(ids),
      this.repositorio.erroresSincronizacion(r.desde, r.hasta),
      this.facturas.todasLasCuentas(),
      this.directorio.nombresPorIds([...new Set(aperturas.map((a) => a.idUsuario))]),
      this.ubicaciones.describir(aperturas.map((a) => a.idAlmacen)),
    ]);
    const nombreCuenta = new Map(cuentas.map((c) => [c.id, c.nombre]));

    const mov = new Map<number, MovimientosSesion>();
    const de = (id: number) => {
      let m = mov.get(id);
      if (!m) {
        m = movimientosVacios();
        mov.set(id, m);
      }
      return m;
    };
    let totalVentas = Decimal.CERO;
    for (const f of facturas) {
      const m = de(f.idApertura);
      const total = Decimal.desdeTexto(f.total);
      if (f.tipo === 2) {
        m.notasCredito = m.notasCredito.sumar(total.absoluto());
        continue;
      }
      m.ventas = m.ventas.sumar(total);
      totalVentas = totalVentas.sumar(total);
      if (f.medioEditado) m.mediosEditados += 1;
      sumarMetodoPago(m.medios, f.metodoPago, nombreCuenta);
    }
    for (const x of movimientos) {
      const m = de(x.idApertura);
      const total = Decimal.desdeTexto(x.total);
      if (x.tipo === 1) m.entradas = m.entradas.sumar(total);
      else m.salidas = m.salidas.sumar(total);
    }
    const sync = new Map(errores.map((e) => [`${e.idUsuario}_${e.fecha}`, e.cantidad]));

    const bases: Array<{ base: SesionCajaBase; mov: MovimientosSesion }> = aperturas.map((a) => {
      const u = nombres.get(a.idUsuario);
      const lugar = ubicacion(a.idAlmacen);
      return {
        base: {
          ...a,
          usuario: phpTrim(`${u?.nombre ?? ''} ${u?.apellido ?? ''}`) || `Usuario ${a.idUsuario}`,
          almacen: lugar.almacen,
          sucursal: lugar.sucursal,
        },
        mov: mov.get(a.id) ?? movimientosVacios(),
      };
    });
    return {
      ...r,
      dias: agruparPorDia(bases, (u, f) => sync.get(`${u}_${f}`) ?? 0),
      sesiones: bases.map((b) => sesionCaja(b.base, b.mov)),
      totalVentas: totalVentas.redondear(2).toString(),
    };
  }

  /** Informe de cierre de una sesión (obtenerDatosCierreApertura). */
  async informe(id: number): Promise<InformeCajaWeb> {
    const i = await this.informes.informe(id);
    if (!i) throw new NotFoundException({ error: 'Apertura de caja no encontrada.' });
    // El Map no se serializa en JSON: los medios van como pares en el mismo orden. «datos» (lo
    // que reportó el POS) no se usa en la pantalla.
    const { metodosPago, datos: _datos, ...resto } = i;
    return { ...resto, metodos: [...metodosPago.entries()] };
  }
}
