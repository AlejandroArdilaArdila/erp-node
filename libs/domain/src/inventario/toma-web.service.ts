import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { esClaveDuplicada, TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { BodegasRepositorio } from './bodegas.repositorio.js';
import { MovimientosStockService } from './movimientos-stock.service.js';
import {
  CAMPOS_CONTEO,
  CAMPOS_TOMA,
  type ClaveToma,
  FUENTES_PRECIO,
  type FuentePrecio,
  type LineaToma,
  type PreciosToma,
  type TomaFila,
  TomaWebRepositorio,
} from './toma-web.repositorio.js';

/** ¿Tiene el permiso? (`integros.tomafisica.<sub>`; lo arma el controlador con la sesión). */
export type TienePermisoToma = (permiso: string) => boolean;

const PERMISO = (sub: string) => `integros.tomafisica.${sub}`;
const CANTIDAD = /^\d{1,15}(\.\d{1,8})?$/;

const esquemaClave = z.object({
  idAlmacen: z.number({ error: 'Seleccione el almacén' }).int().positive(),
  numeroToma: z.union([z.literal(1), z.literal(2)], { error: 'El número de toma es 1 o 2' }),
  idConcepto: z.number({ error: 'Seleccione el concepto' }).int().positive(),
});
const categorias = z
  .array(z.number().int().positive())
  .max(500)
  .default([])
  .transform((l) => [...new Set(l)].sort((a, b) => a - b));

const esquemaLinea = esquemaClave
  .extend({
    idProducto: z.number().int().positive(),
    /** null o '' = borrar el conteo del producto. */
    cantidad: z
      .union([z.string(), z.number()])
      .nullish()
      .transform((v) => (v === null || v === undefined ? null : String(v).trim().replace(',', '.')))
      .transform((v) => (v === '' ? null : v))
      .refine(
        (v) => v === null || CANTIDAD.test(v),
        'La toma física debe ser un número mayor o igual a cero',
      ),
  })
  .strict();

const esquemaConsulta = z
  .object({
    clave: esquemaClave,
    grilla: z.unknown().optional(),
    categorias,
    existencia: z
      .enum(['no_cero', 'mayor', 'menor', 'cero'])
      .nullish()
      .transform((v) => v ?? null),
    conteo: z
      .enum(['con', 'sin', 'no_cero', 'mayor', 'cero'])
      .nullish()
      .transform((v) => v ?? null),
  })
  .strict();

const esquemaCerrar = esquemaClave
  .extend({
    categorias,
    observacion: z
      .string()
      .trim()
      .max(5000, 'Observación: máximo 5.000 caracteres')
      .nullish()
      .transform((v) => (v ? v : null)),
  })
  .strict();

function validar<T>(e: z.ZodType<T>, entrada: unknown): T {
  const r = e.safeParse(entrada);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
  }
  return r.data;
}

/** Número legible como integrosStockTabsNum (1.234,5). */
export function numeroLegible(valor: string): string {
  const d = Decimal.desdeTexto(valor).redondear(6).toString();
  const negativo = d.startsWith('-');
  const [ent = '0', dec = ''] = (negativo ? d.slice(1) : d).split('.');
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}${miles}${dec ? `,${dec}` : ''}`;
}

const pesos = (valor: string) =>
  `$ ${numeroLegible(Decimal.desdeTexto(valor).redondear(2).toString())}`;

/**
 * Toma física con concepto (la pantalla web de integros, tomaFisica.php y api_tomafisica): conteo
 * por usuario con la llave almacén + número de toma (1 o 2) + concepto, totales, inicializar
 * (vacía o en cero), resumen y cierre TOMA-0000001 con su corrección de stock, historial y anular.
 * Precio según INTEGROS_TOMAFISICA_PRECIO (y _CON_IVA), con impuestos especiales.
 *
 * Es otra toma que la del POS (TomaFisicaService, contrato de apipos, sin concepto): no se mezclan
 * (decisión del 2026-12-01). Permisos integros.tomafisica.generar / inicializar / cerrar /
 * ver_otra / costo / historial / anular / pdf_export.
 *
 * Corrige integros (ver docs/pendientes-equipo.md):
 *  - guardar, inicializar y cerrar van bajo un candado por toma: dos usuarios ya no cuentan el
 *    mismo producto a la vez ni se cierra dos veces;
 *  - encabezado y asociación de líneas en una transacción; cada corrección de stock en la suya,
 *    con el producto bloqueado y su id devuelto (integros buscaba el movimiento con MAX(rowid) del
 *    producto y con otra venta en paralelo le ponía la causa a un movimiento ajeno);
 *  - anular bloquea la toma y hace todo en una transacción (dos anulaciones revertían dos veces);
 *  - cantidades y valores en decimal exacto.
 */
@Injectable()
export class TomaWebService {
  private readonly logger = new Logger(TomaWebService.name);

  constructor(
    private readonly repositorio: TomaWebRepositorio,
    private readonly bodegas: BodegasRepositorio,
    private readonly movimientos: MovimientosStockService,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  private exigir(tiene: TienePermisoToma, sub: string, mensaje: string): void {
    if (!tiene(PERMISO(sub))) throw new ForbiddenException({ error: mensaje });
  }

  private candado(k: ClaveToma) {
    return `tomaweb:${k.idAlmacen}:${k.numeroToma}:${k.idConcepto}`;
  }

  private async configuracion(): Promise<{
    fuente: FuentePrecio;
    conIva: boolean;
    contabilizarAuto: boolean;
  }> {
    const v = await this.constantes.valores([
      'INTEGROS_TOMAFISICA_PRECIO',
      'INTEGROS_TOMAFISICA_PRECIO_CON_IVA',
      'INTEGROS_STOCK_CONTABILIZAR_AUTO',
    ]);
    const f = v.get('INTEGROS_TOMAFISICA_PRECIO') ?? '';
    const si = (c: string) => !['', '0'].includes((v.get(c) ?? '').trim());
    return {
      fuente: (FUENTES_PRECIO as readonly string[]).includes(f)
        ? (f as FuentePrecio)
        : 'automatico',
      conIva: si('INTEGROS_TOMAFISICA_PRECIO_CON_IVA'),
      contabilizarAuto: si('INTEGROS_STOCK_CONTABILIZAR_AUTO'),
    };
  }

  private async precios(): Promise<PreciosToma> {
    const c = await this.configuracion();
    return this.repositorio.precios(c.fuente, c.conIva);
  }

  /** Almacén abierto de la entidad y concepto activo; si no, 400. */
  private async validarClave(actor: UsuarioAutenticado, k: ClaveToma) {
    const ej = this.repositorio.ejecutorLectura();
    const almacen = (await this.bodegas.todas(ej, actor.entity)).find((b) => b.id === k.idAlmacen);
    if (!almacen || almacen.estado === 0) {
      throw new BadRequestException({ error: 'El almacén no es válido.' });
    }
    const concepto = await this.repositorio.conceptoActivo(ej, k.idConcepto);
    if (!concepto)
      throw new BadRequestException({ error: 'El concepto seleccionado no es válido.' });
    return { almacen, concepto };
  }

  // ── Consulta ────────────────────────────────────────────────────────────────────────────

  async catalogos(actor: UsuarioAutenticado, tiene: TienePermisoToma) {
    this.exigir(tiene, 'generar', 'No tiene permiso para la toma física de inventario.');
    const ej = this.repositorio.ejecutorLectura();
    const [bodegas, conceptos, c] = await Promise.all([
      this.bodegas.todas(ej, actor.entity),
      this.repositorio.conceptos(),
      this.configuracion(),
    ]);
    return {
      bodegas: bodegas.filter((b) => b.estado !== 0),
      conceptos,
      fuentePrecio: c.fuente,
      precioConIva: c.conIva,
      /** Con contabilización automática el cierre sigue en Dolibarr (hace el asiento). */
      cerrarEnWeb: !c.contabilizarAuto,
    };
  }

  async pendientes(actor: UsuarioAutenticado, idAlmacen: number, tiene: TienePermisoToma) {
    this.exigir(tiene, 'generar', 'No tiene permiso para la toma física de inventario.');
    return this.repositorio.pendientes(actor.id, idAlmacen);
  }

  async productos(actor: UsuarioAutenticado, entrada: unknown, tiene: TienePermisoToma) {
    this.exigir(tiene, 'generar', 'No tiene permiso para la toma física de inventario.');
    const e = validar(esquemaConsulta, entrada);
    await this.validarClave(actor, e.clave);
    const precios = await this.precios();
    const r = await this.repositorio.productos(validarConsulta(CAMPOS_CONTEO, e.grilla ?? {}), {
      clave: e.clave,
      idUsuario: actor.id,
      entity: actor.entity,
      filtros: { categorias: e.categorias, existencia: e.existencia, conteo: e.conteo },
      precio: precios.valor,
    });
    const verOtra = tiene(PERMISO('ver_otra'));
    const verCosto = tiene(PERMISO('costo'));
    return {
      total: r.total,
      filas: r.filas.map((f) => ({
        ...f,
        otraToma: verOtra ? f.otraToma : null,
        precio: verCosto ? f.precio : null,
      })),
    };
  }

  async totales(actor: UsuarioAutenticado, entrada: unknown, tiene: TienePermisoToma) {
    this.exigir(tiene, 'generar', 'No tiene permiso para la toma física de inventario.');
    const e = validar(esquemaConsulta, entrada);
    await this.validarClave(actor, e.clave);
    const precios = await this.precios();
    const r = await this.repositorio.totales(
      e.clave,
      actor.id,
      actor.entity,
      e.categorias,
      precios.valor,
    );
    return tiene(PERMISO('costo')) ? r : { ...r, perdida: null, faltante: null, sobrante: null };
  }

  async resumen(actor: UsuarioAutenticado, entrada: unknown, tiene: TienePermisoToma) {
    this.exigir(tiene, 'cerrar', 'No tiene permiso para cerrar la toma física.');
    const k = validar(esquemaClave, entrada);
    await this.validarClave(actor, k);
    const [totales, mayores] = await Promise.all([
      this.repositorio.totalesCierre(this.repositorio.ejecutorLectura(), k, actor.id),
      this.repositorio.mayoresDiferencias(k, actor.id),
    ]);
    return { totales, mayores };
  }

  // ── Conteo ──────────────────────────────────────────────────────────────────────────────

  /** Guarda (o borra, sin cantidad) el conteo de un producto. */
  async guardarLinea(actor: UsuarioAutenticado, entrada: unknown, tiene: TienePermisoToma) {
    this.exigir(tiene, 'generar', 'No tiene permiso para generar toma física.');
    const { cantidad, idProducto, ...k } = validar(esquemaLinea, entrada);
    await this.validarClave(actor, k);
    const precios = await this.precios();
    const ahora = formatearFechaHora(this.reloj.ahora());
    const desde = formatearFechaHora(new Date(this.reloj.ahora().getTime() - 15 * 60_000));
    return this.transacciones.ejecutarConBloqueo(this.candado(k), async (tx) => {
      const p = await this.repositorio.existenciaYPrecio(tx, idProducto, k.idAlmacen, precios);
      if (!p) throw new BadRequestException({ error: 'Producto o almacén inválido.' });
      const antes = await this.repositorio.fotoLineas(tx, k.idAlmacen, actor.id, [idProducto]);
      let respuesta: Record<string, unknown>;
      if (cantidad === null) {
        await this.repositorio.borrarLinea(tx, k, idProducto, actor.id);
        respuesta = { borrado: true, existencia: p.existencia };
      } else {
        const pendiente = await this.repositorio.otraTomaPendiente(tx, k, actor.id);
        if (pendiente > 0) {
          throw new ConflictException({
            error: `Tienes la Toma ${pendiente} pendiente en este almacén. Ciérrala o inicialízala antes de contar en la Toma ${k.numeroToma}.`,
          });
        }
        const otro = await this.repositorio.contadoPorOtro(tx, k, idProducto, actor.id);
        if (otro) {
          throw new ConflictException({
            error: `Este producto ya fue contado en la Toma ${k.numeroToma} por ${otro}. Usa el otro número de toma.`,
          });
        }
        const diferencia = Decimal.desdeTexto(p.existencia).restar(Decimal.desdeTexto(cantidad));
        await this.repositorio.guardarLinea(tx, {
          clave: k,
          idProducto,
          idUsuario: actor.id,
          conteo: cantidad,
          existencia: p.existencia,
          diferencia: diferencia.toString(),
          compra: p.compra,
          valor: p.valor,
          ahora,
        });
        respuesta = {
          borrado: false,
          conteo: Decimal.desdeTexto(cantidad).toString(),
          existencia: Decimal.desdeTexto(p.existencia).toString(),
          diferencia: diferencia.toString(),
          fecha: ahora,
          usuario: actor.login,
        };
      }
      const despues = await this.repositorio.fotoLineas(tx, k.idAlmacen, actor.id, [idProducto]);
      await this.repositorio.auditarConteo(tx, {
        idAlmacen: k.idAlmacen,
        idUsuario: actor.id,
        ahora,
        desde,
        cambios: diferenciasFoto(antes, despues),
      });
      const otra = tiene(PERMISO('ver_otra'))
        ? await this.repositorio.tomaOtra(tx, k, idProducto, actor.id)
        : null;
      return { ...respuesta, otraToma: otra };
    });
  }

  /** Inicializar: borra el conteo en curso (vacío) o pone en cero todos los productos del filtro. */
  async inicializar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoToma,
  ): Promise<{ lineas: number; mensaje: string }> {
    this.exigir(tiene, 'inicializar', 'No tiene permiso para inicializar la toma física.');
    const e = validar(
      esquemaClave.extend({ categorias, enCero: z.boolean().default(false) }).strict(),
      entrada,
    );
    const { enCero, categorias: cats, ...k } = e;
    const { concepto } = await this.validarClave(actor, k);
    const precios = enCero ? await this.precios() : null;
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutarConBloqueo(this.candado(k), async (tx) => {
      const antes = await this.repositorio.totalesCierre(tx, k, actor.id);
      let lineas: number;
      let mensaje: string;
      if (enCero && precios) {
        const pendiente = await this.repositorio.otraTomaPendiente(tx, k, actor.id);
        if (pendiente > 0) {
          throw new ConflictException({
            error: `Tienes la Toma ${pendiente} pendiente en este almacén. Ciérrala o inicialízala antes.`,
          });
        }
        lineas = await this.repositorio.inicializarCero(tx, {
          clave: k,
          idUsuario: actor.id,
          entity: actor.entity,
          categorias: cats,
          precios,
          ahora,
        });
        mensaje = `Toma ${k.numeroToma}: ${lineas} producto(s) inicializados en cero.`;
      } else {
        lineas = await this.repositorio.inicializar(tx, k, actor.id);
        mensaje = `Toma #${k.numeroToma} inicializada: ${lineas} registro(s) de conteo eliminados.`;
      }
      const despues = await this.repositorio.totalesCierre(tx, k, actor.id);
      await this.auditarResumen(tx, actor, k, concepto.nombre, antes, despues, ahora);
      return { lineas, mensaje };
    });
  }

  // ── Cierre ──────────────────────────────────────────────────────────────────────────────

  async cerrar(actor: UsuarioAutenticado, entrada: unknown, tiene: TienePermisoToma) {
    this.exigir(tiene, 'cerrar', 'No tiene permiso para cerrar la toma física.');
    const { categorias: cats, observacion, ...k } = validar(esquemaCerrar, entrada);
    const { almacen, concepto } = await this.validarClave(actor, k);
    if ((await this.configuracion()).contabilizarAuto) {
      throw new ConflictException({
        error:
          'La contabilización automática del inventario está activa: cierre esta toma en el ERP clásico, que hace el asiento.',
      });
    }
    return this.transacciones.conBloqueo(this.candado(k), async () => {
      const ahora = formatearFechaHora(this.reloj.ahora());
      const cab = await this.encabezado(
        actor,
        k,
        cats,
        observacion,
        ahora,
        almacen.ref,
        concepto.nombre,
      );
      const etiqueta = `Correccion de Stock por toma física nro ${cab.ref}`;
      let movimientos = 0;
      const omitidosLote: string[] = [];
      const conError: string[] = [];
      for (const l of await this.repositorio.conDiferencia(
        this.repositorio.ejecutorLectura(),
        cab.id,
      )) {
        if (l.porLotes) {
          omitidosLote.push(l.ref);
          continue;
        }
        const dif = Decimal.desdeTexto(l.diferencia);
        try {
          // Cada corrección en su transacción, corta: una toma de miles de productos no deja
          // bloqueado el catálogo (las ventas del POS siguen).
          await this.transacciones.ejecutar(async (tx) => {
            await this.movimientos.bloquearProducto(tx, l.idProducto);
            // Faltante (existencia > contado) → salida; sobrante → entrada.
            await this.movimientos.registrar(tx, {
              idUsuario: actor.id,
              idAlmacen: k.idAlmacen,
              idProducto: l.idProducto,
              cantidad: -dif.aNumero(),
              precio: Number(l.precio),
              etiqueta,
              codigo: cab.ref,
              fecha: formatearFechaHora(this.reloj.ahora()),
              origen: { tipo: 'tomafisica', id: cab.id },
              causa: 'correccion',
            });
          });
          movimientos++;
        } catch (e) {
          this.logger.error(`Toma ${cab.ref}: no se pudo ajustar ${l.ref} (${(e as Error).name})`);
          conError.push(l.ref);
        }
      }
      let mensaje = `Toma ${cab.ref} cerrada con ${cab.lineas} producto(s). Movimientos de stock generados: ${movimientos}.`;
      if (omitidosLote.length) mensaje += ` Omitidos por requerir lote: ${omitidosLote.length}.`;
      if (conError.length) mensaje += ` Con error: ${conError.length}.`;
      return {
        id: cab.id,
        ref: cab.ref,
        lineas: cab.lineas,
        movimientos,
        omitidosLote: omitidosLote.slice(0, 30),
        conError: conError.slice(0, 30),
        mensaje,
      };
    });
  }

  /** Encabezado TOMA- y líneas asociadas, en una transacción (reintenta si choca el consecutivo). */
  private async encabezado(
    actor: UsuarioAutenticado,
    k: ClaveToma,
    cats: number[],
    observacion: string | null,
    ahora: string,
    almacen: string,
    concepto: string,
  ): Promise<{ id: number; ref: string; lineas: number }> {
    for (let intento = 0; intento < 3; intento++) {
      try {
        return await this.transacciones.ejecutar(async (tx) => {
          const antes = await this.repositorio.totalesCierre(tx, k, actor.id);
          await this.repositorio.borrarSinCantidad(tx, k, actor.id);
          const t = await this.repositorio.totalesCierre(tx, k, actor.id);
          if (t.contados <= 0) {
            throw new ConflictException({
              error: 'No hay productos contados en la toma en curso.',
            });
          }
          const etiquetas = (await this.repositorio.etiquetasCategorias(tx, cats)).join(', ');
          const ref = await this.repositorio.siguienteRef(tx);
          const id = await this.repositorio.crearEncabezado(tx, {
            ref,
            clave: k,
            idUsuario: actor.id,
            categoriasIds: cats.join(','),
            categorias: etiquetas,
            contados: t.contados,
            totalToma: t.totalToma,
            costoTotal: t.costoTotal,
            perdida: t.perdida,
            observacion,
            ahora,
          });
          const lineas = await this.repositorio.asociar(tx, k, actor.id, id);
          const conDif = await this.repositorio.conDiferencia(tx, id);
          const dif = conDif.reduce(
            (s, l) => s.sumar(Decimal.desdeTexto(l.diferencia)),
            Decimal.CERO,
          );
          await this.repositorio.registrarAuditoria(tx, {
            modulo: 'toma_fisica',
            elementtype: 'integros_tomafisica',
            idElemento: id,
            card: '/custom/integros/src/almacenes/tomaFisica.php',
            idAutor: actor.id,
            ahora,
            cambios: [
              ['ref', 'Referencia', ref],
              ['estado', 'Estado', 'Cerrada'],
              ['idalmacen', 'Almacén', almacen],
              ['numero_toma', 'Número de toma', String(k.numeroToma)],
              ['fk_concepto', 'Concepto', concepto],
              ['categorias', 'Categorías', etiquetas || 'Todas las categorías'],
              ['fecha', 'Fecha', ahora],
              ['fk_user', 'Cerrada por', actor.login],
              ['total_productos', 'Productos contados', numeroLegible(String(t.contados))],
              ['total_toma', 'Total contado', numeroLegible(t.totalToma)],
              ['costo_total', 'Costo total', pesos(t.costoTotal)],
              ['perdida', 'Pérdida (diferencia valorizada)', pesos(t.perdida)],
              [
                'con_diferencia',
                'Productos con diferencia',
                `${numeroLegible(String(conDif.length))} (diferencia total ${numeroLegible(dif.toString())})`,
              ],
            ].map(([campo, etiqueta, despues]) => ({
              campo: campo ?? '',
              etiqueta: etiqueta ?? '',
              antes: '',
              despues: despues ?? '',
            })),
          });
          await this.auditarResumen(
            tx,
            actor,
            k,
            concepto,
            antes,
            { ...antes, contados: 0, totalToma: '0' },
            ahora,
          );
          return { id, ref, lineas };
        });
      } catch (e) {
        if (!esClaveDuplicada(e)) throw e;
      }
    }
    throw new InternalServerErrorException({
      error: 'No se pudo generar el consecutivo de la toma.',
    });
  }

  /** Resumen de la toma en curso en la auditoría (inicializar y cerrar, como integros). */
  private async auditarResumen(
    tx: Parameters<TomaWebRepositorio['registrarAuditoria']>[0],
    actor: UsuarioAutenticado,
    k: ClaveToma,
    concepto: string,
    antes: { contados: number; totalToma: string },
    despues: { contados: number; totalToma: string },
    ahora: string,
  ) {
    const v = (x: { contados: number; totalToma: string }) =>
      x.contados > 0
        ? `${numeroLegible(String(x.contados))} producto(s), total contado ${numeroLegible(x.totalToma)}`
        : '';
    const a = v(antes);
    const d = v(despues);
    if (a === d) return;
    await this.repositorio.registrarAuditoria(tx, {
      modulo: 'toma_fisica_conteo',
      elementtype: 'integros_tomafisica_conteo',
      idElemento: k.idAlmacen,
      card: '/custom/integros/src/almacenes/tomaFisica.php#conteo',
      idAutor: actor.id,
      ahora,
      cambios: [
        {
          campo: `toma_${k.numeroToma}_${k.idConcepto}`,
          etiqueta: `Toma ${k.numeroToma} - ${concepto}`,
          antes: a,
          despues: d,
        },
      ],
    });
  }

  // ── Historial ───────────────────────────────────────────────────────────────────────────

  historial(actor: UsuarioAutenticado, entrada: unknown, tiene: TienePermisoToma) {
    this.exigir(tiene, 'historial', 'No tiene permiso para el historial de toma física.');
    return this.repositorio
      .historial(validarConsulta(CAMPOS_TOMA, entrada), actor.entity)
      .then((r) => (tiene(PERMISO('costo')) ? r : { ...r, filas: r.filas.map(sinCosto) }));
  }

  async detalle(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoToma,
  ): Promise<TomaFila & { lineas: LineaToma[] }> {
    this.exigir(tiene, 'historial', 'No tiene permiso para el historial de toma física.');
    const ej = this.repositorio.ejecutorLectura();
    const e = await this.repositorio.encabezado(ej, id);
    const bodegas = await this.bodegas.todas(ej, actor.entity);
    if (!e || !bodegas.some((b) => b.id === e.idAlmacen)) {
      throw new NotFoundException({ error: 'Toma física no encontrada.' });
    }
    const costo = tiene(PERMISO('costo'));
    return {
      ...(costo ? e : sinCosto(e)),
      lineas: await this.repositorio.lineas(id, costo ? 'valor' : null),
    };
  }

  /**
   * Anula una toma cerrada: revierte cada corrección de stock al mismo precio y la marca anulada,
   * todo en una transacción con la toma bloqueada. Si ya se contabilizó, se anula en Dolibarr (que
   * revierte el asiento).
   */
  async anular(actor: UsuarioAutenticado, id: number, tiene: TienePermisoToma) {
    this.exigir(tiene, 'anular', 'No tiene permiso para anular la toma física.');
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutarConBloqueo(`tomaweb-anular:${id}`, async (tx) => {
      const e = await this.repositorio.encabezado(tx, id);
      const bodegas = await this.bodegas.todas(tx, actor.entity);
      if (!e || !bodegas.some((b) => b.id === e.idAlmacen)) {
        throw new NotFoundException({ error: 'Toma física no encontrada.' });
      }
      if ((await this.repositorio.bloquearToma(tx, id)) !== 'cerrado') {
        throw new ConflictException({ error: 'Esta toma ya está anulada.' });
      }
      if (await this.repositorio.contabilizada(tx, id)) {
        throw new ConflictException({
          error: `La toma ${e.ref} ya está contabilizada: anúlela en el ERP clásico, que revierte el asiento.`,
        });
      }
      const etiqueta = `Anulacion de Toma física nro ${e.ref}`;
      let movimientos = 0;
      const omitidosLote: string[] = [];
      for (const l of await this.repositorio.conDiferencia(tx, id)) {
        if (l.porLotes) {
          omitidosLote.push(l.ref);
          continue;
        }
        await this.movimientos.bloquearProducto(tx, l.idProducto);
        // Al revés que el cierre: lo que salió vuelve a entrar y viceversa.
        await this.movimientos.registrar(tx, {
          idUsuario: actor.id,
          idAlmacen: e.idAlmacen,
          idProducto: l.idProducto,
          cantidad: Decimal.desdeTexto(l.diferencia).aNumero(),
          precio: Number(l.precio),
          etiqueta,
          codigo: e.ref,
          fecha: ahora,
          origen: { tipo: 'tomafisica', id },
          causa: 'correccion',
        });
        movimientos++;
      }
      await this.repositorio.marcarAnulada(tx, id, actor.id, ahora);
      await this.repositorio.registrarAuditoria(tx, {
        modulo: 'toma_fisica',
        elementtype: 'integros_tomafisica',
        idElemento: id,
        card: '/custom/integros/src/almacenes/tomaFisicaHistorial.php',
        idAutor: actor.id,
        ahora,
        cambios: [
          { campo: 'estado', etiqueta: 'Estado', antes: 'Cerrada', despues: 'Anulada' },
          { campo: 'fk_user_anula', etiqueta: 'Anulada por', antes: '', despues: actor.login },
          { campo: 'date_anula', etiqueta: 'Fecha de anulación', antes: '', despues: ahora },
        ],
      });
      let mensaje = `Toma ${e.ref} anulada. Movimientos de reversión generados: ${movimientos}.`;
      if (omitidosLote.length) mensaje += ` Omitidos por requerir lote: ${omitidosLote.length}.`;
      return { ref: e.ref, movimientos, omitidosLote, mensaje };
    });
  }
}

function sinCosto(t: TomaFila): TomaFila {
  return { ...t, costoTotal: '0', perdida: '0' };
}

/** Cambios entre dos fotos de líneas (integrosAuditoriaDiff). */
export function diferenciasFoto(
  antes: Map<string, { etiqueta: string; valor: string }>,
  despues: Map<string, { etiqueta: string; valor: string }>,
): Array<{ campo: string; etiqueta: string; antes: string; despues: string }> {
  const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [];
  for (const campo of new Set([...antes.keys(), ...despues.keys()])) {
    const a = antes.get(campo);
    const d = despues.get(campo);
    if ((a?.valor ?? '') !== (d?.valor ?? '')) {
      cambios.push({
        campo,
        etiqueta: (d ?? a)?.etiqueta ?? campo,
        antes: a?.valor ?? '',
        despues: d?.valor ?? '',
      });
    }
  }
  return cambios;
}
