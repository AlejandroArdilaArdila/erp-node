import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { BodegasRepositorio } from './bodegas.repositorio.js';
import { MovimientosStockService } from './movimientos-stock.service.js';
import {
  CAMPOS_TRASLADO,
  type LineaTraslado,
  PREFIJO_TRASLADO,
  type TrasladoFila,
  TrasladosRepositorio,
} from './traslados.repositorio.js';

/** Un traslado a la vez: consecutivo TRAS- correlativo y sin cruces de existencias. */
const CANDADO = 'traslados-internos';
const MAX_LINEAS = 500;
/** Cantidad con hasta 8 decimales (como la columna DOUBLE(24,8) del detalle). */
const CANTIDAD = /^\d{1,15}(\.\d{1,8})?$/;

const esquema = z
  .object({
    origen: z.number({ error: 'Elija la bodega de origen' }).int().positive(),
    destino: z.number({ error: 'Elija la bodega de destino' }).int().positive(),
    nota: z
      .string()
      .trim()
      .max(250, 'Nota: máximo 250 caracteres')
      .nullish()
      .transform((v) => (v ? v : null)),
    lineas: z
      .array(
        z
          .object({
            idProducto: z.number().int().positive(),
            cantidad: z
              .union([z.string(), z.number()])
              .transform((v) => String(v).trim().replace(',', '.'))
              .refine(
                (v) => CANTIDAD.test(v) && Decimal.desdeTexto(v).mayorQue(Decimal.CERO),
                'Las cantidades a trasladar deben ser mayores que cero',
              ),
          })
          .strict(),
      )
      .min(1, 'No hay productos para trasladar')
      .max(MAX_LINEAS, `Máximo ${MAX_LINEAS} productos por traslado`),
  })
  .strict();

export interface TrasladoHecho {
  id: number;
  ref: string;
  productos: number;
  unidades: string;
}

/** Existencia (DOUBLE de la base) a decimal exacto, sin el ruido de coma flotante. */
const exacto = (x: number) => Decimal.desdeTexto(x.toFixed(8)).redondear(8);

/**
 * Traslados internos entre bodegas (reemplaza trasladoInterno.php y api_traslados de integros):
 * encabezado TRAS-0000001 con sus líneas y, por producto, una salida en el origen y una entrada en
 * el destino al costo promedio (PMP), con el mismo código de inventario, como integros.
 * Permisos: integros.traslados.generar / historial.
 *
 * Corrige integros (ver docs/pendientes-equipo.md):
 *  - las existencias del origen se revisan DENTRO de la transacción, con los productos bloqueados:
 *    antes se revisaban antes de empezar y dos traslados a la vez dejaban el origen en negativo
 *    aunque STOCK_DISALLOW_NEGATIVE_TRANSFER lo prohíbe;
 *  - los productos se bloquean ordenados por id (antes en el orden de la pantalla: dos traslados
 *    con los mismos productos podían bloquearse entre sí);
 *  - el consecutivo se toma con el candado de traslados (antes MAX+1 con reintentos al chocar);
 *  - cantidades en decimal exacto (antes float) y bodegas "solo movimientos internos" permitidas
 *    (integros solo aceptaba abiertas, que es justo el caso para el que existe ese estado).
 */
@Injectable()
export class TrasladosService {
  constructor(
    private readonly repositorio: TrasladosRepositorio,
    private readonly bodegas: BodegasRepositorio,
    private readonly movimientos: MovimientosStockService,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  historial(entity: number, entrada: unknown): Promise<{ filas: TrasladoFila[]; total: number }> {
    return this.repositorio.historial(validarConsulta(CAMPOS_TRASLADO, entrada), entity);
  }

  async detalle(
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<TrasladoFila & { lineas: LineaTraslado[] }> {
    const ej = this.repositorio.ejecutorLectura();
    const e = await this.repositorio.encabezado(ej, id);
    const bodegas = await this.bodegas.todas(ej, actor.entity);
    if (!e || !bodegas.some((b) => b.id === e.idOrigen)) {
      throw new NotFoundException({ error: 'El traslado no existe.' });
    }
    return { ...e, lineas: await this.repositorio.lineas(ej, id) };
  }

  async productos(actor: UsuarioAutenticado, origen: number, buscar: string | undefined) {
    const q = (buscar ?? '').trim().slice(0, 100);
    if (!Number.isInteger(origen) || origen <= 0 || q === '') return [];
    return this.repositorio.productosDeBodega(origen, q, actor.entity);
  }

  async trasladar(actor: UsuarioAutenticado, entrada: unknown): Promise<TrasladoHecho> {
    const r = esquema.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    const { origen, destino, nota } = r.data;
    if (origen === destino) {
      throw new BadRequestException({
        error: 'La bodega de origen y la de destino deben ser distintas.',
      });
    }
    // Una línea por producto (si llega repetido se suma), en orden de id: así se bloquean.
    const cantidades = new Map<number, Decimal>();
    for (const l of r.data.lineas) {
      const q = Decimal.desdeTexto(l.cantidad);
      cantidades.set(l.idProducto, (cantidades.get(l.idProducto) ?? Decimal.CERO).sumar(q));
    }
    const ids = [...cantidades.keys()].sort((a, b) => a - b);
    const unidades = ids.reduce(
      (s, id) => s.sumar(cantidades.get(id) ?? Decimal.CERO),
      Decimal.CERO,
    );
    const v = await this.constantes.valores(['STOCK_DISALLOW_NEGATIVE_TRANSFER']);
    const sinNegativos = !['', '0'].includes(
      (v.get('STOCK_DISALLOW_NEGATIVE_TRANSFER') ?? '').trim(),
    );
    const ahora = formatearFechaHora(this.reloj.ahora());

    return this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const bodegas = new Map((await this.bodegas.todas(tx, actor.entity)).map((b) => [b.id, b]));
      const bo = bodegas.get(origen);
      const bd = bodegas.get(destino);
      // 1 abierta, 2 solo movimientos internos (Entrepot::STATUS_OPEN_INTERNAL).
      if (!bo || !bd || bo.estado === 0 || bd.estado === 0) {
        throw new BadRequestException({
          error: 'Elija una bodega de origen y una de destino abiertas.',
        });
      }
      const productos = new Map(
        (await this.repositorio.productos(tx, ids, actor.entity)).map((p) => [p.id, p]),
      );
      const errores: string[] = [];
      const lineas: Array<{
        id: number;
        cantidad: Decimal;
        pmp: number;
        stockOrigen: Decimal;
        stockDestino: Decimal;
      }> = [];
      for (const id of ids) {
        const p = productos.get(id);
        const cantidad = cantidades.get(id) ?? Decimal.CERO;
        if (!p) {
          errores.push(`Producto #${id}: no existe.`);
          continue;
        }
        if (p.porLotes) {
          errores.push(`${p.ref}: maneja lote o serie, no se puede trasladar desde aquí.`);
          continue;
        }
        // Producto y luego sus existencias, bloqueados (en orden de id entre productos).
        const bloqueado = await this.movimientos.bloquearProducto(tx, id);
        const stockOrigen = exacto(await this.movimientos.existencia(tx, id, origen));
        const stockDestino = exacto(await this.movimientos.existencia(tx, id, destino));
        if (sinNegativos && cantidad.mayorQue(stockOrigen)) {
          errores.push(
            `${p.ref}: quiere trasladar ${cantidad.toString()} pero ${bo.ref} solo tiene ${stockOrigen.toString()}.`,
          );
          continue;
        }
        lineas.push({ id, cantidad, pmp: bloqueado?.pmp ?? 0, stockOrigen, stockDestino });
      }
      if (errores.length > 0) {
        throw new ConflictException({
          error: `No se hizo el traslado: ${errores.slice(0, 30).join(' ')}`,
          errores: errores.slice(0, 30),
        });
      }

      const ref = await this.repositorio.siguienteRef(tx, PREFIJO_TRASLADO);
      const idTraslado = await this.repositorio.crearEncabezado(tx, {
        ref,
        origen,
        destino,
        nota,
        productos: lineas.length,
        unidades: unidades.toString(),
        idUsuario: actor.id,
        ahora,
      });
      const etiqueta = `Traslado interno ${ref}${nota ? ` - ${nota.slice(0, 60)}` : ''}`;
      for (const l of lineas) {
        await this.repositorio.crearLinea(tx, {
          idTraslado,
          idProducto: l.id,
          cantidad: l.cantidad.toString(),
          stockOrigen: l.stockOrigen.toString(),
          stockDestino: l.stockDestino.toString(),
          pmp: String(l.pmp),
          idUsuario: actor.id,
          ahora,
        });
        // Salida del origen y entrada al destino al PMP, con el traslado como documento: así la
        // grilla de movimientos lo muestra como "con documento" (no pendiente de contabilizar).
        const comun = {
          idUsuario: actor.id,
          idProducto: l.id,
          precio: l.pmp,
          etiqueta,
          codigo: ref,
          fecha: ahora,
          origen: { tipo: 'trasladointerno', id: idTraslado },
          causa: null,
        };
        await this.movimientos.registrar(tx, {
          ...comun,
          idAlmacen: origen,
          cantidad: -l.cantidad.aNumero(),
        });
        await this.movimientos.registrar(tx, {
          ...comun,
          idAlmacen: destino,
          cantidad: l.cantidad.aNumero(),
        });
      }
      await this.repositorio.registrarCambios(tx, {
        idTraslado,
        idAutor: actor.id,
        ahora,
        cambios: [
          ['ref', 'Referencia', ref],
          ['estado', 'Estado', 'Realizado'],
          ['fk_almacen_origen', 'Almacén de origen', bo.ref],
          ['fk_almacen_destino', 'Almacén de destino', bd.ref],
          ['nota', 'Nota', nota ?? ''],
          ['total_productos', 'Total productos', String(lineas.length)],
          ['total_unidades', 'Total unidades', unidades.toString()],
          ...lineas.map((l): [string, string, string] => {
            const p = productos.get(l.id);
            return [
              `linea_${l.id}`,
              `Línea: ${[p?.ref, p?.nombre].filter(Boolean).join(' - ')}`,
              `Cantidad: ${l.cantidad.toString()}`,
            ];
          }),
        ]
          .filter(([, , despues]) => despues !== '')
          .map(([campo, etiqueta, despues]) => ({ campo, etiqueta, antes: '', despues })),
      });
      return { id: idTraslado, ref, productos: lineas.length, unidades: unidades.toString() };
    });
  }

  /**
   * Anula un traslado (anularTraslado de integros): devuelve cada producto del destino al origen al
   * mismo costo con que se trasladó y lo marca anulado. No se anula si tiene correcciones (TRASC-)
   * vigentes. Corrige integros: las existencias del destino se revisan dentro de la transacción,
   * con los productos bloqueados por id (antes se revisaban antes de empezar).
   */
  async anular(actor: UsuarioAutenticado, id: number): Promise<{ ref: string; productos: number }> {
    const v = await this.constantes.valores(['STOCK_DISALLOW_NEGATIVE_TRANSFER']);
    const sinNegativos = !['', '0'].includes(
      (v.get('STOCK_DISALLOW_NEGATIVE_TRANSFER') ?? '').trim(),
    );
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const e = await this.repositorio.encabezado(tx, id);
      const bodegas = await this.bodegas.todas(tx, actor.entity);
      if (!e || !bodegas.some((b) => b.id === e.idOrigen)) {
        throw new NotFoundException({ error: 'El traslado no existe.' });
      }
      if ((await this.repositorio.bloquearEncabezado(tx, id)) === 'anulado') {
        throw new ConflictException({ error: `El traslado ${e.ref} ya está anulado.` });
      }
      const correcciones = await this.repositorio.correccionesVigentes(tx, id, e.ref);
      if (correcciones.length > 0) {
        throw new ConflictException({
          error: `El traslado ${e.ref} tiene correcciones (${correcciones.join(', ')}): anúlelas primero en el ERP clásico.`,
        });
      }
      const lineas = [...(await this.repositorio.lineas(tx, id))].sort(
        (a, b) => a.idProducto - b.idProducto,
      );
      const errores: string[] = [];
      for (const l of lineas) {
        await this.movimientos.bloquearProducto(tx, l.idProducto);
        const enDestino = exacto(await this.movimientos.existencia(tx, l.idProducto, e.idDestino));
        if (sinNegativos && Decimal.desdeTexto(l.cantidad).mayorQue(enDestino)) {
          errores.push(
            `${l.ref ?? `#${l.idProducto}`}: ${e.destino ?? 'el destino'} ya no tiene ${Decimal.desdeTexto(l.cantidad).toString()} para devolver (tiene ${enDestino.toString()}).`,
          );
        }
      }
      if (errores.length > 0) {
        throw new ConflictException({
          error: `No se puede anular: ${errores.slice(0, 30).join(' ')}`,
          errores: errores.slice(0, 30),
        });
      }
      const etiqueta = `Anulación traslado interno ${e.ref}`;
      for (const l of lineas) {
        const comun = {
          idUsuario: actor.id,
          idProducto: l.idProducto,
          precio: Number(l.pmp),
          etiqueta,
          codigo: e.ref,
          fecha: ahora,
          origen: { tipo: 'trasladointerno', id },
          causa: null,
        };
        const q = Decimal.desdeTexto(l.cantidad).aNumero();
        await this.movimientos.registrar(tx, { ...comun, idAlmacen: e.idDestino, cantidad: -q });
        await this.movimientos.registrar(tx, { ...comun, idAlmacen: e.idOrigen, cantidad: q });
      }
      await this.repositorio.marcarAnulado(tx, id, actor.id, ahora);
      await this.repositorio.registrarCambios(tx, {
        idTraslado: id,
        idAutor: actor.id,
        ahora,
        card: '/custom/integros/src/almacenes/trasladoInternoHistorial.php',
        cambios: [
          { campo: 'estado', etiqueta: 'Estado', antes: 'Realizado', despues: 'Anulado' },
          { campo: 'fk_user_anula', etiqueta: 'Anulado por', antes: '', despues: actor.login },
          { campo: 'date_anula', etiqueta: 'Fecha de anulación', antes: '', despues: ahora },
        ],
      });
      return { ref: e.ref, productos: lineas.length };
    });
  }
}
