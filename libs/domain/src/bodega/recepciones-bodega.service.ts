import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { FacturasProveedorService } from '@erp/domain/compras';
import { ConsultaStockService } from '@erp/domain/inventario';
import { ProductosService } from '@erp/domain/productos';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { PERMISOS_LECTURA, permisoBodega, type TienePermisoBodega } from './bodega.service.js';
import {
  type RackDePosicion,
  RECEPCION_COMPLETA,
  TIPO_MOVIMIENTO,
  UbicacionesRepositorio,
} from './ubicaciones.repositorio.js';

const MSG_VER = 'No tiene permiso para ver la gestión de bodegas.';
const MSG_RECIBIR = 'No tiene permiso para recepcionar mercancía en la bodega.';
/** Asignaciones por guardar de una vez. */
const MAX_ASIGNACIONES = 500;

const ENTRADA_RECEPCION = z.object({
  asignaciones: z
    .array(
      z.object({
        idLinea: z.coerce.number().int().positive(),
        idRack: z.coerce.number().int().positive('Elija el rack.'),
        nivel: z.coerce.number().int().positive('Nivel inválido.'),
        estiba: z.coerce.number().int().positive('Estiba inválida.'),
        cantidad: z.coerce
          .number({ message: 'Cantidad: escriba un número.' })
          .int('Cantidad: escriba un número entero.')
          .positive('La cantidad debe ser mayor que cero.'),
      }),
    )
    .min(1, 'Asigne al menos un producto a una posición.')
    .max(MAX_ASIGNACIONES, `Guarde de a ${MAX_ASIGNACIONES} asignaciones como máximo.`),
});

export interface FacturaPorUbicar {
  id: number;
  ref: string;
  refProveedor: string;
  proveedor: string;
  lineas: number;
  unidades: number;
  fechaIngreso: string;
}

export interface LineaPorUbicar {
  id: number;
  idProducto: number;
  ref: string;
  etiqueta: string;
  idLote: number | null;
  lote: string;
  cantidad: number;
  almacenada: number;
  pendiente: number;
  completa: boolean;
  fechaIngreso: string;
}

export interface RecepcionFactura {
  factura: { id: number; ref: string; refProveedor: string; proveedor: string };
  lineas: LineaPorUbicar[];
  puedeRecibir: boolean;
}

/** Lo que hay en una posición del rack. */
export interface CeldaRack {
  nivel: number;
  estiba: number;
  unidades: number;
  productos: Array<{
    idProducto: number;
    ref: string;
    etiqueta: string;
    lote: string;
    cantidad: number;
  }>;
}

export interface RackConPosiciones {
  id: number;
  lado: 'izquierdo' | 'derecho';
  niveles: number;
  estibas: number;
  celdas: CeldaRack[];
}

export interface RecepcionGuardada {
  mensaje: string;
  unidades: number;
  lineasCompletas: number;
}

/**
 * Recepción de mercancía en la bodega de integrosewm (src/bodega/listado_recepciones.php y
 * setMercanciaRecibida): las líneas de las facturas de compra validadas (llx_ewm_bodega_inicial)
 * se ubican en una posición (rack, nivel, estiba) de un pasillo. Solo ubica: el stock del almacén
 * lo mueven las compras y las ventas (decisión del 2026-12-10).
 */
@Injectable()
export class RecepcionesBodegaService {
  constructor(
    private readonly repositorio: UbicacionesRepositorio,
    private readonly facturas: FacturasProveedorService,
    private readonly productos: ProductosService,
    private readonly stock: ConsultaStockService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private puede(actor: UsuarioAutenticado, tiene: TienePermisoBodega, clave: string) {
    return actor.admin || tiene(permisoBodega(clave));
  }

  private exigirLectura(actor: UsuarioAutenticado, tiene: TienePermisoBodega) {
    if (!PERMISOS_LECTURA.some((c) => this.puede(actor, tiene, c))) {
      throw new ForbiddenException({ error: MSG_VER });
    }
  }

  private exigirRecibir(actor: UsuarioAutenticado, tiene: TienePermisoBodega) {
    if (!this.puede(actor, tiene, 'recepciones')) {
      throw new ForbiddenException({ error: MSG_RECIBIR });
    }
  }

  /** Facturas con mercancía por ubicar (getFacturasProveedor sin el límite de 4). */
  async facturasPendientes(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
  ): Promise<FacturaPorUbicar[]> {
    this.exigirRecibir(actor, tiene);
    const pendientes = await this.repositorio.facturasPendientes();
    const refs = await this.facturas.refsPorIds(
      pendientes.map((p) => p.idFactura),
      actor.entity,
    );
    // Corrige integros: las de otra entidad no se listan.
    return pendientes
      .filter((p) => refs.has(p.idFactura))
      .map((p) => {
        const r = refs.get(p.idFactura)!;
        return {
          id: p.idFactura,
          ref: r.ref,
          refProveedor: r.refProveedor,
          proveedor: r.proveedor,
          lineas: p.lineas,
          unidades: p.unidades,
          fechaIngreso: p.fechaIngreso,
        };
      });
  }

  /** Las líneas de la factura con lo pendiente de ubicar (listMercanciaRecibida). */
  async recepcion(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    idFactura: number,
  ): Promise<RecepcionFactura> {
    this.exigirRecibir(actor, tiene);
    const refs = await this.facturas.refsPorIds([idFactura], actor.entity);
    const factura = refs.get(idFactura);
    const lineas = factura ? await this.repositorio.lineasFactura(idFactura) : [];
    if (!factura || lineas.length === 0) {
      throw new NotFoundException({ error: 'La factura no tiene mercancía para la bodega.' });
    }
    const [basicos, lotes] = await Promise.all([
      this.productos.basicosPorIds(lineas.map((l) => l.idProducto)),
      this.stock.lotesPorIds(lineas.flatMap((l) => (l.idLote ? [l.idLote] : []))),
    ]);
    return {
      factura: { id: idFactura, ...factura },
      puedeRecibir: true,
      lineas: lineas.map((l) => {
        const pendiente = Math.max(0, l.cantidad - l.almacenada);
        return {
          id: l.id,
          idProducto: l.idProducto,
          ref: basicos.get(l.idProducto)?.ref ?? '',
          etiqueta: basicos.get(l.idProducto)?.etiqueta ?? '',
          idLote: l.idLote,
          lote: l.idLote ? (lotes.get(l.idLote) ?? '') : '',
          cantidad: l.cantidad,
          almacenada: l.almacenada,
          pendiente,
          completa: l.estado === RECEPCION_COMPLETA || pendiente === 0,
          fechaIngreso: l.fechaIngreso,
        };
      }),
    };
  }

  /** Los racks del pasillo con lo que hay en cada posición (para elegir dónde ubicar). */
  async posiciones(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    idPasillo: number,
  ): Promise<RackConPosiciones[]> {
    this.exigirLectura(actor, tiene);
    const racks = await this.repositorio.racksDelPasillo(idPasillo);
    const ubicado = await this.repositorio.ubicadoEnRacks(racks.map((r) => r.id));
    const [basicos, lotes] = await Promise.all([
      this.productos.basicosPorIds(ubicado.map((u) => u.idProducto)),
      this.stock.lotesPorIds(ubicado.flatMap((u) => (u.idLote ? [u.idLote] : []))),
    ]);
    return racks.map((r) => {
      const celdas = new Map<string, CeldaRack>();
      for (const u of ubicado.filter((x) => x.idRack === r.id)) {
        const clave = `${u.nivel}-${u.estiba}`;
        const celda = celdas.get(clave) ?? {
          nivel: u.nivel,
          estiba: u.estiba,
          unidades: 0,
          productos: [],
        };
        celda.unidades += u.cantidad;
        celda.productos.push({
          idProducto: u.idProducto,
          ref: basicos.get(u.idProducto)?.ref ?? '',
          etiqueta: basicos.get(u.idProducto)?.etiqueta ?? '',
          lote: u.idLote ? (lotes.get(u.idLote) ?? '') : '',
          cantidad: u.cantidad,
        });
        celdas.set(clave, celda);
      }
      return {
        id: r.id,
        lado: r.orientacion === 2 ? 'derecho' : 'izquierdo',
        niveles: r.niveles,
        estibas: r.estibas,
        celdas: [...celdas.values()],
      };
    });
  }

  /**
   * Ubica la mercancía de la factura (setMercanciaRecibida). Cada asignación suma a la fila de ese
   * producto y lote en la posición (o la crea) y deja el movimiento de recepción; la línea queda
   * completa cuando se ubica toda su cantidad. Todo o nada.
   */
  async recibir(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    idFactura: number,
    cuerpo: unknown,
  ): Promise<RecepcionGuardada> {
    this.exigirRecibir(actor, tiene);
    const leido = ENTRADA_RECEPCION.safeParse(cuerpo ?? {});
    if (!leido.success) {
      throw new BadRequestException({
        error: leido.error.issues[0]?.message ?? 'Datos inválidos.',
      });
    }
    const { asignaciones } = leido.data;
    const refs = await this.facturas.refsPorIds([idFactura], actor.entity);
    if (!refs.has(idFactura)) {
      throw new NotFoundException({ error: 'La factura no tiene mercancía para la bodega.' });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());

    return this.transacciones.ejecutar(async (tx) => {
      const lineas = new Map(
        (await this.repositorio.lineasFactura(idFactura, tx)).map((l) => [l.id, l]),
      );
      const racks = new Map(
        (
          await this.repositorio.racksDePosicion(
            [...new Set(asignaciones.map((a) => a.idRack))].sort((a, b) => a - b),
            tx,
          )
        ).map((r) => [r.id, r]),
      );
      // Corrige integros: la cantidad se valida en el servidor contra lo pendiente de cada línea
      // (antes solo el navegador lo revisaba y nunca se guardaba lo ya ubicado).
      const porLinea = new Map<number, number>();
      for (const a of asignaciones) {
        const linea = lineas.get(a.idLinea);
        if (!linea) {
          throw new BadRequestException({ error: 'Una de las líneas no es de esta factura.' });
        }
        porLinea.set(a.idLinea, (porLinea.get(a.idLinea) ?? 0) + a.cantidad);
        this.validarPosicion(racks.get(a.idRack), a.nivel, a.estiba);
      }
      for (const [id, suma] of porLinea) {
        const l = lineas.get(id)!;
        const pendiente =
          l.estado === RECEPCION_COMPLETA ? 0 : Math.max(0, l.cantidad - l.almacenada);
        if (suma > pendiente) {
          throw new ConflictException({
            error:
              pendiente === 0
                ? 'Una de las líneas ya está ubicada por completo. Actualice la pantalla.'
                : `Una línea tiene ${pendiente} unidades por ubicar y se asignaron ${suma}.`,
          });
        }
      }
      // Posiciones en orden (rack, nivel, estiba, línea) para bloquear siempre igual.
      const ordenadas = [...asignaciones].sort(
        (a, b) =>
          a.idRack - b.idRack || a.nivel - b.nivel || a.estiba - b.estiba || a.idLinea - b.idLinea,
      );
      for (const a of ordenadas) {
        const l = lineas.get(a.idLinea)!;
        const rack = racks.get(a.idRack)!;
        // Corrige integros: se suma a la fila del mismo producto y lote en la posición en vez de
        // crear una fila nueva por cada recepción.
        const existente = await this.repositorio.ubicacionExistente(
          tx,
          a.idRack,
          a.nivel,
          a.estiba,
          l.idProducto,
          l.idLote,
        );
        let idUbicacion = existente;
        if (idUbicacion !== null)
          await this.repositorio.sumarUbicacion(tx, idUbicacion, a.cantidad);
        else {
          idUbicacion = await this.repositorio.crearUbicacion(tx, {
            idProducto: l.idProducto,
            idRack: a.idRack,
            idPasillo: rack.idPasillo,
            nivel: a.nivel,
            estiba: a.estiba,
            cantidad: a.cantidad,
            idLote: l.idLote,
            ahora,
          });
        }
        await this.repositorio.registrarMovimiento(tx, {
          idUbicacion,
          tipo: TIPO_MOVIMIENTO.recepcion,
          cantidad: a.cantidad,
          idRackOrigen: null,
          idRackDestino: a.idRack,
          ahora,
          idUsuario: actor.id,
        });
      }
      let completas = 0;
      for (const [id, suma] of [...porLinea].sort((a, b) => a[0] - b[0])) {
        const l = lineas.get(id)!;
        const completa = l.almacenada + suma >= l.cantidad;
        if (completa) completas++;
        await this.repositorio.sumarAlmacenada(tx, id, suma, completa);
      }
      const unidades = asignaciones.reduce((s, a) => s + a.cantidad, 0);
      return {
        unidades,
        lineasCompletas: completas,
        mensaje: `${unidades} ${unidades === 1 ? 'unidad ubicada' : 'unidades ubicadas'} en la bodega.`,
      };
    });
  }

  private validarPosicion(rack: RackDePosicion | undefined, nivel: number, estiba: number) {
    if (!rack) throw new BadRequestException({ error: 'El rack elegido no existe.' });
    if (nivel > rack.niveles || estiba > rack.estibas) {
      throw new BadRequestException({
        error: `El rack del pasillo ${rack.codigoPasillo} tiene ${rack.niveles} niveles y ${rack.estibas} estibas.`,
      });
    }
  }
}
