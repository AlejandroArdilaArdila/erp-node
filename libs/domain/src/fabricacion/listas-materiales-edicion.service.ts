import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { DocumentosService } from '@erp/domain/documentos';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type AccionEstado,
  ancestros,
  BORRADOR,
  cambiosLista,
  type CodigoEvento,
  type DatosFotoLista,
  esRefProvisional,
  eventoModificacion,
  movimientosAlCambiarPosicion,
  movimientosAlEliminar,
  posicionAlAgregar,
  PREFIJO_REF,
  siguienteRefLista,
  TITULOS_EVENTO,
  TRANSICIONES,
} from './lista-materiales-reglas.js';
import {
  type DatosCabecera,
  type LineaEdicion,
  type ListaBloqueada,
  ListasMaterialesEdicionRepositorio,
  type ProductoLista,
} from './listas-materiales-edicion.repositorio.js';
import { type FichaListaMateriales, ListasMaterialesService } from './listas-materiales.service.js';

/** Candado de la numeración (validar) y de la ref provisional '(PROV)' (crear y clonar). */
const CANDADO = 'listas-materiales';
const NUMERACION_ESTANDAR = 'mod_bom_standard';
/** Cantidad: hasta 15 enteros y 8 decimales, sin signo (DOUBLE(24,8) de la base). */
const CANTIDAD = /^\d{1,15}([.,]\d{1,8})?$/;

const decimalPositivo = (nombre: string) =>
  z.union([z.string(), z.number()]).transform((v, ctx) => {
    const s = String(v).trim();
    const d = CANTIDAD.test(s) ? Decimal.desdeTexto(s.replace(',', '.')) : null;
    // Corrige Dolibarr: el clásico guarda cantidades en 0 o negativas (price2num sin validar).
    if (!d || !d.mayorQue(Decimal.CERO)) {
      ctx.addIssue({ code: 'custom', message: `${nombre}: número mayor que 0, hasta 8 decimales` });
      return z.NEVER;
    }
    return d.toString();
  });

/**
 * Eficiencia de una línea: mayor que 0 y hasta 1 (0,8 = se pierde el 20 %). Corrige Dolibarr: el
 * clásico cambia en silencio por 1 un valor fuera de rango (y un 0 o vacío).
 */
const eficiencia = z.union([z.string(), z.number()]).transform((v, ctx) => {
  const s = String(v).trim();
  const d = CANTIDAD.test(s) ? Decimal.desdeTexto(s.replace(',', '.')) : null;
  if (!d || !d.mayorQue(Decimal.CERO) || d.mayorQue(Decimal.desdeTexto('1'))) {
    ctx.addIssue({ code: 'custom', message: 'Eficiencia: número mayor que 0 y hasta 1' });
    return z.NEVER;
  }
  return d.toString();
});

const idOpcional = z.number().int().positive('Id inválido').nullable().optional();

const esquemaCabecera = z
  .object({
    etiqueta: z
      .string()
      .trim()
      .min(1, 'La etiqueta es obligatoria')
      .max(255, 'Etiqueta: máximo 255 caracteres'),
    tipo: z
      .union([z.literal(0), z.literal(1)], { error: 'Tipo: 0 (fabricación) o 1 (desmontaje)' })
      .default(0),
    idProducto: z.number({ error: 'El producto es obligatorio' }).int().positive('Id inválido'),
    cantidad: decimalPositivo('Cantidad'),
    descripcion: z
      .string()
      .max(65_000, 'Descripción demasiado larga')
      .nullish()
      .transform((v) => (v?.trim() ? v.trim() : null)),
    duracion: z
      .number()
      .int('Duración: segundos enteros')
      .min(0, 'Duración: número mayor o igual a 0')
      .max(1_000_000_000, 'Duración demasiado larga')
      .nullish()
      .transform((v) => v ?? null),
    idBodega: idOpcional.transform((v) => v ?? null),
  })
  .strict();

const esquemaLineaNueva = z
  .object({
    idProducto: z.number({ error: 'El producto es obligatorio' }).int().positive('Id inválido'),
    idSublista: idOpcional.transform((v) => v ?? null),
    cantidad: decimalPositivo('Cantidad'),
    cantidadCongelada: z.boolean().default(false),
    sinMovimientoStock: z.boolean().default(false),
    eficiencia: eficiencia.nullish(),
    /** Omitida: la unidad del producto (bom_card addline). null: sin unidad. */
    idUnidad: idOpcional,
    /** Omitido: el puesto por defecto del servicio. null: sin puesto. */
    idPuesto: idOpcional,
    posicion: z.number().int().nullish(),
  })
  .strict();

/** Editar línea: lo omitido se conserva. No cambia el producto ni la lista hija (Bom::updateLine). */
const esquemaLineaEditar = z
  .object({
    cantidad: decimalPositivo('Cantidad').optional(),
    cantidadCongelada: z.boolean().optional(),
    sinMovimientoStock: z.boolean().optional(),
    eficiencia: eficiencia.optional(),
    idUnidad: idOpcional,
    idPuesto: idOpcional,
    posicion: z.number().int().min(1, 'Posición: número mayor que 0').optional(),
  })
  .strict();

const esquemaBusqueda = z
  .object({
    texto: z.string().trim().min(1, 'Escriba qué buscar').max(100),
    /** 0 productos, 1 servicios; omitido: los dos. */
    tipo: z.union([z.literal(0), z.literal(1)]).nullish(),
    /** Solo productos que se pueden fabricar (producto de la cabecera). */
    fabricables: z.boolean().default(false),
    /** Lista que se edita: su producto no se ofrece para las líneas. */
    idLista: z.number().int().positive().nullish(),
  })
  .strict();

function validar<T extends z.ZodType>(esquema: T, entrada: unknown): z.output<T> {
  const r = esquema.safeParse(entrada ?? {});
  if (r.success) return r.data;
  const p = r.error.issues[0];
  const campo = p?.path.join('.') || 'cuerpo';
  const mensaje =
    !p ||
    (p.code === 'invalid_type' && p.message.startsWith('Invalid')) ||
    p.code === 'unrecognized_keys'
      ? `Dato inválido (${p?.code === 'unrecognized_keys' ? p.keys.join(', ') : campo})`
      : p.message;
  throw new BadRequestException({ error: `${mensaje}.` });
}

const noExiste = () => new NotFoundException({ error: 'La lista de materiales no existe.' });
const textoProducto = (p: ProductoLista) => (p.nombre ? `${p.ref} - ${p.nombre}` : p.ref);

/** Producto del selector, con las listas que lo fabrican (para elegir una lista hija). */
export interface ProductoElegible extends ProductoLista {
  listas: Array<{ id: number; ref: string; etiqueta: string | null }>;
}

/** Lo que necesita el formulario de la lista y de sus líneas. */
export interface OpcionesListaMateriales {
  bodegas: Array<{ id: number; nombre: string; abierta: boolean }>;
  unidades: Array<{ id: number; nombre: string; tipo: string | null }>;
  /** Puestos activos; vacío si el módulo de puestos de trabajo está apagado. */
  puestos: Array<{ id: number; nombre: string }>;
  puestosActivos: boolean;
  /** false: la numeración configurada no es la estándar y no se puede validar desde la web. */
  numeracionDisponible: boolean;
}

/** Permisos del usuario que decide quién puede eliminar (bom_card.php $permissiontodelete). */
export interface PermisosEliminar {
  escribir: boolean;
  eliminar: boolean;
}

interface Configuracion {
  agenda: boolean;
  eventos: Set<string>;
  puestos: boolean;
  numeracionEstandar: boolean;
}

/**
 * Edición de las listas de materiales desde la aplicación web (fase 2b; reemplaza las acciones de
 * bom/bom_card.php del ERP clásico, con su versión de integros): crear, editar la cabecera,
 * agregar / editar / eliminar líneas, validar, volver a borrador, desactivar, reabrir, clonar y
 * eliminar. Cada acción registra, como el clásico, el evento automático de la agenda (si la agenda
 * lo tiene activo) y la auditoría de integros (foto de la ficha antes y después).
 *
 * Corrige Dolibarr (docs/pendientes-equipo.md): cantidades mayores que 0 y eficiencia en (0, 1]
 * (el clásico guarda cualquier número o cambia la eficiencia por 1 sin avisar); producto, bodega,
 * unidad y puesto deben existir en la entidad; la lista hija no puede ser la misma lista; eliminar
 * una línea solo en borrador (Bom::deleteLine solo revisa status < 0); eliminar la lista no se puede
 * si otra lista la usa como hija o hay órdenes de fabricación hechas con ella; clonar no copia la
 * fecha ni el usuario de validación del original.
 */
@Injectable()
export class ListasMaterialesEdicionService {
  private readonly logger = new Logger(ListasMaterialesEdicionService.name);

  constructor(
    private readonly repositorio: ListasMaterialesEdicionRepositorio,
    private readonly listas: ListasMaterialesService,
    private readonly constantes: ConstantesService,
    private readonly documentos: DocumentosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  async opciones(entity: number): Promise<OpcionesListaMateriales> {
    const config = await this.configuracion();
    const [bodegas, unidades, puestos] = await Promise.all([
      this.repositorio.bodegas(entity),
      this.repositorio.unidades(),
      config.puestos ? this.repositorio.puestosActivos(entity) : Promise.resolve([]),
    ]);
    return {
      bodegas,
      unidades: unidades.map((u) => ({
        id: u.id,
        nombre: u.corta ?? u.etiqueta ?? `#${u.id}`,
        tipo: u.tipo,
      })),
      puestos,
      puestosActivos: config.puestos,
      numeracionDisponible: config.numeracionEstandar,
    };
  }

  async buscarProductos(entity: number, entrada: unknown): Promise<ProductoElegible[]> {
    const b = validar(esquemaBusqueda, entrada);
    let excepto: number | null = null;
    if (b.idLista) {
      excepto =
        (await this.repositorio.sublista(this.repositorio.ejecutorLectura(), b.idLista, entity))
          ?.idProducto ?? null;
    }
    const productos = await this.repositorio.buscarProductos(entity, b.texto, {
      tipo: b.tipo ?? null,
      fabricables: b.fabricables,
      excepto,
    });
    const listas = b.fabricables
      ? []
      : await this.repositorio.listasDeProductos(
          productos.filter((p) => p.tipo === 0).map((p) => p.id),
          entity,
        );
    return productos.map((p) => ({
      ...p,
      listas: listas
        .filter((l) => l.idProducto === p.id && l.id !== b.idLista)
        .map((l) => ({ id: l.id, ref: l.ref, etiqueta: l.etiqueta })),
    }));
  }

  // ── Cabecera ──────────────────────────────────────────────────────────────────────────────

  /** Bom::create desde la ficha: borrador con ref provisional '(PROV<id>)'. */
  async crear(actor: UsuarioAutenticado, entrada: unknown): Promise<FichaListaMateriales> {
    const datos = validar(esquemaCabecera, entrada);
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    const id = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      await this.exigirCabecera(tx, datos, actor.entity);
      const nuevo = await this.repositorio.crear(tx, {
        ...datos,
        entity: actor.entity,
        idUsuario: actor.id,
        ahora,
      });
      await this.registrar(tx, config, actor, nuevo, null, null, ahora);
      return nuevo;
    });
    return this.listas.ficha(actor.entity, id);
  }

  /** Bom::update (botón Modificar de la ficha, solo en borrador). */
  async editar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<FichaListaMateriales> {
    const datos = validar(esquemaCabecera, entrada);
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    await this.transacciones.ejecutar(async (tx) => {
      const lista = await this.bloquearBorrador(tx, id, actor.entity, 'modificar');
      await this.exigirCabecera(tx, datos, actor.entity);
      const antes = await this.repositorio.datosFoto(tx, id);
      // Bom::update: la eficiencia de la cabecera fuera de (0, 1] pasa a 1.
      const e = lista.eficiencia === null ? null : Decimal.desdeTexto(lista.eficiencia);
      const eficienciaCabecera =
        e && e.mayorQue(Decimal.CERO) && !e.mayorQue(Decimal.desdeTexto('1')) ? e.toString() : '1';
      await this.repositorio.actualizar(tx, id, {
        ...datos,
        eficiencia: eficienciaCabecera,
        idUsuario: actor.id,
      });
      await this.registrar(tx, config, actor, id, antes, null, ahora);
    });
    return this.listas.ficha(actor.entity, id);
  }

  // ── Líneas ────────────────────────────────────────────────────────────────────────────────

  /** bom_card.php addline + Bom::addLine (solo en borrador). */
  async agregarLinea(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<FichaListaMateriales> {
    const d = validar(esquemaLineaNueva, entrada);
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    await this.transacciones.ejecutar(async (tx) => {
      const lista = await this.bloquearBorrador(tx, id, actor.entity, 'agregar líneas a');
      const producto = await this.repositorio.producto(tx, d.idProducto, actor.entity);
      if (!producto) throw new BadRequestException({ error: 'El producto no existe.' });
      if (lista.idProducto === producto.id) {
        throw new BadRequestException({
          error: `El producto ${producto.ref} es el que fabrica la lista: no puede ser también una línea.`,
        });
      }
      if (d.idSublista !== null)
        await this.exigirSublista(tx, lista, d.idSublista, producto, actor.entity);
      const servicio = producto.tipo !== 0;
      // bom_card addline: el puesto solo en servicios y con el módulo de puestos activo; si no
      // se elige, el puesto por defecto del servicio.
      let idPuesto: number | null = null;
      if (d.idPuesto !== undefined && d.idPuesto !== null) {
        if (!servicio || !config.puestos) {
          throw new BadRequestException({
            error: config.puestos
              ? 'Solo las líneas de servicio llevan puesto de trabajo.'
              : 'El módulo de puestos de trabajo no está activo.',
          });
        }
        await this.exigirPuesto(tx, d.idPuesto, actor.entity, null);
        idPuesto = d.idPuesto;
      } else if (d.idPuesto === undefined && servicio && config.puestos && producto.idPuesto) {
        const p = await this.repositorio.puesto(tx, producto.idPuesto, actor.entity);
        idPuesto = p ? p.id : null;
      }
      // Sin unidad elegida: la del producto (bom_card addline).
      const idUnidad = d.idUnidad === undefined ? producto.idUnidad : d.idUnidad;
      if (idUnidad !== null && d.idUnidad !== undefined) await this.exigirUnidad(tx, idUnidad);
      const lineas = await this.repositorio.lineas(tx, id);
      const { posicion, movimientos } = posicionAlAgregar(lineas, d.posicion ?? null);
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.repositorio.moverLineas(tx, movimientos);
      await this.repositorio.insertarLinea(tx, id, {
        idProducto: producto.id,
        idSublista: d.idSublista,
        cantidad: d.cantidad,
        congelada: d.cantidadCongelada ? 1 : 0,
        sinStock: d.sinMovimientoStock ? 1 : 0,
        eficiencia: d.eficiencia ?? '1',
        idUnidad,
        idPuesto,
        posicion,
      });
      await this.registrar(tx, config, actor, id, antes, null, ahora);
    });
    return this.listas.ficha(actor.entity, id);
  }

  /** bom_card.php updateline + Bom::updateLine (solo en borrador). */
  async editarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
    entrada: unknown,
  ): Promise<FichaListaMateriales> {
    const d = validar(esquemaLineaEditar, entrada);
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    await this.transacciones.ejecutar(async (tx) => {
      await this.bloquearBorrador(tx, id, actor.entity, 'modificar líneas de');
      const lineas = await this.repositorio.lineas(tx, id);
      const linea = this.exigirLinea(lineas, idLinea);
      const servicio = linea.tipoProducto !== null && linea.tipoProducto !== 0;
      let idPuesto = linea.idPuesto;
      if (d.idPuesto !== undefined && d.idPuesto !== linea.idPuesto) {
        if (d.idPuesto !== null) {
          if (!servicio || !config.puestos) {
            throw new BadRequestException({
              error: config.puestos
                ? 'Solo las líneas de servicio llevan puesto de trabajo.'
                : 'El módulo de puestos de trabajo no está activo.',
            });
          }
          await this.exigirPuesto(tx, d.idPuesto, actor.entity, linea.idPuesto);
        }
        idPuesto = d.idPuesto;
      }
      let idUnidad = linea.idUnidad;
      if (d.idUnidad !== undefined && d.idUnidad !== linea.idUnidad) {
        if (d.idUnidad !== null) await this.exigirUnidad(tx, d.idUnidad);
        idUnidad = d.idUnidad;
      }
      const posicion = d.posicion ?? linea.posicion;
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.repositorio.moverLineas(
        tx,
        movimientosAlCambiarPosicion(lineas, idLinea, posicion),
      );
      await this.repositorio.actualizarLinea(tx, idLinea, {
        cantidad: d.cantidad ?? linea.cantidad,
        congelada:
          d.cantidadCongelada === undefined ? linea.congelada : d.cantidadCongelada ? 1 : 0,
        sinStock:
          d.sinMovimientoStock === undefined ? linea.sinStock : d.sinMovimientoStock ? 1 : 0,
        // BOMLine::update: una eficiencia guardada fuera de [0, 1] pasa a 1.
        eficiencia: d.eficiencia ?? normalizarEficiencia(linea.eficiencia),
        idUnidad,
        idPuesto,
        posicion,
      });
      await this.registrar(tx, config, actor, id, antes, null, ahora);
    });
    return this.listas.ficha(actor.entity, id);
  }

  /** Bom::deleteLine. Corrige Dolibarr: solo en borrador (el clásico solo revisa status < 0). */
  async eliminarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
  ): Promise<FichaListaMateriales> {
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    await this.transacciones.ejecutar(async (tx) => {
      await this.bloquearBorrador(tx, id, actor.entity, 'eliminar líneas de');
      const lineas = await this.repositorio.lineas(tx, id);
      this.exigirLinea(lineas, idLinea);
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.repositorio.eliminarLinea(tx, idLinea);
      await this.repositorio.moverLineas(tx, movimientosAlEliminar(lineas, idLinea));
      await this.registrar(tx, config, actor, id, antes, null, ahora);
    });
    return this.listas.ficha(actor.entity, id);
  }

  // ── Estados ───────────────────────────────────────────────────────────────────────────────

  /**
   * Validar (Bom::validate: ref definitiva de mod_bom_standard bajo candado si es provisional),
   * volver a borrador (setDraft), desactivar (cancel) y reabrir (reopen).
   */
  async cambiarEstado(
    actor: UsuarioAutenticado,
    id: number,
    accion: AccionEstado,
  ): Promise<FichaListaMateriales> {
    const regla = TRANSICIONES[accion];
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    let renombrar: { vieja: string; nueva: string } | null = null;
    const trabajo = async (tx: LegacyTx) => {
      const lista = await this.repositorio.bloquear(tx, id, actor.entity);
      if (!lista) throw noExiste();
      if (lista.estado !== regla.desde) throw new ConflictException({ error: regla.error });
      const antes = await this.repositorio.datosFoto(tx, id);
      if (accion === 'validar') {
        // Como la ficha del clásico: el botón Validar exige al menos una línea.
        if ((await this.repositorio.lineas(tx, id)).length === 0) {
          throw new ConflictException({ error: 'Agregue al menos una línea antes de validar.' });
        }
        // Bom::validate: fetch_product falla si el producto a fabricar no existe.
        if (
          !lista.idProducto ||
          !(await this.repositorio.producto(tx, lista.idProducto, actor.entity))
        ) {
          throw new ConflictException({
            error: 'El producto a fabricar de la lista no existe: elija otro antes de validar.',
          });
        }
        let ref = lista.ref;
        if (esRefProvisional(lista.ref)) {
          if (!config.numeracionEstandar) {
            throw new ConflictException({
              error:
                'La numeración de listas de materiales configurada en el ERP clásico no está disponible en la aplicación web: valide la lista desde el ERP clásico.',
            });
          }
          const max = await this.repositorio.maxNumeroRef(tx, PREFIJO_REF, actor.entity);
          ref = siguienteRefLista(max, lista.creado);
          if (await this.repositorio.refEnUso(tx, ref, actor.entity)) {
            throw new ConflictException({ error: `Ya existe una lista con la referencia ${ref}.` });
          }
          renombrar = { vieja: lista.ref, nueva: ref };
        }
        await this.repositorio.validar(tx, id, { ref, ahora, idUsuario: actor.id });
      } else {
        await this.repositorio.cambiarEstado(tx, id, regla.hasta);
      }
      await this.registrar(tx, config, actor, id, antes, regla.codigo, ahora);
    };
    if (accion === 'validar') await this.transacciones.ejecutarConBloqueo(CANDADO, trabajo);
    else await this.transacciones.ejecutar(trabajo);
    const r = renombrar as { vieja: string; nueva: string } | null;
    if (r) await this.renombrarDocumentos(id, r.vieja, r.nueva, actor.entity);
    return this.listas.ficha(actor.entity, id);
  }

  // ── Clonar y eliminar ─────────────────────────────────────────────────────────────────────

  /**
   * Bom::createFromClone: borrador nuevo con ref provisional, "Copia de <etiqueta>" y las mismas
   * líneas. Corrige Dolibarr: no copia la fecha ni el usuario de validación (ni de modificación)
   * del original.
   */
  async clonar(actor: UsuarioAutenticado, id: number): Promise<FichaListaMateriales> {
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    const nuevo = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const lista = await this.repositorio.bloquear(tx, id, actor.entity);
      if (!lista) throw noExiste();
      const etiqueta = `Copia de ${lista.etiqueta ?? ''}`.slice(0, 255);
      const idNuevo = await this.repositorio.clonar(tx, id, {
        etiqueta,
        entity: actor.entity,
        idUsuario: actor.id,
        ahora,
      });
      await this.registrar(tx, config, actor, idNuevo, null, null, ahora);
      return idNuevo;
    });
    return this.listas.ficha(actor.entity, nuevo);
  }

  /**
   * Bom::delete: con bom.delete en cualquier estado, o con bom.write si está en borrador
   * ($permissiontodelete de bom_card.php). Corrige Dolibarr: no si otra lista la usa como hija o
   * hay órdenes de fabricación hechas con ella (el clásico la borra y deja esas referencias rotas).
   */
  async eliminar(actor: UsuarioAutenticado, id: number, permisos: PermisosEliminar): Promise<void> {
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    const ref = await this.transacciones.ejecutar(async (tx) => {
      const lista = await this.repositorio.bloquear(tx, id, actor.entity);
      if (!lista) throw noExiste();
      if (!permisos.eliminar && !(permisos.escribir && lista.estado === BORRADOR)) {
        throw new ForbiddenException({
          error: permisos.escribir
            ? 'Solo puede eliminar listas en borrador (eliminar una validada exige el permiso de eliminar listas de materiales).'
            : 'No tiene permiso para esta acción.',
        });
      }
      const usos = await this.repositorio.usos(tx, id);
      if (usos.lineasPadre + usos.ordenes > 0) {
        const partes = [
          usos.lineasPadre > 0
            ? `${usos.lineasPadre} ${usos.lineasPadre === 1 ? 'línea de otra lista la usa' : 'líneas de otras listas la usan'} como lista hija`
            : null,
          usos.ordenes > 0
            ? `${usos.ordenes} ${usos.ordenes === 1 ? 'orden de fabricación se hizo' : 'órdenes de fabricación se hicieron'} con ella`
            : null,
        ].filter(Boolean);
        throw new ConflictException({
          error: `No se puede eliminar la lista ${lista.ref}: ${partes.join(' y ')}. Desactívela en su lugar.`,
          usos,
        });
      }
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.repositorio.eliminar(tx, id);
      await this.registrar(tx, config, actor, id, antes, 'BOM_DELETE', ahora, true);
      return lista.ref;
    });
    try {
      await this.documentos.eliminarCarpeta(
        { modulo: 'bom', id, subcarpeta: ref, tipoObjeto: 'bom' },
        actor.entity,
      );
    } catch (e) {
      this.logger.warn(`No se borró la carpeta de documentos bom/${ref}: ${(e as Error).message}`);
    }
  }

  // ── Apoyo ─────────────────────────────────────────────────────────────────────────────────

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  private async configuracion(): Promise<Configuracion> {
    const codigos = [...Object.keys(TITULOS_EVENTO), 'BOM_MODIFY'].map(
      (c) => `MAIN_AGENDA_ACTIONAUTO_${c}`,
    );
    const v = await this.constantes.valores([
      ...codigos,
      'MAIN_MODULE_AGENDA',
      'MAIN_MODULE_WORKSTATION',
      'BOM_ADDON',
    ]);
    const activa = (n: string) => {
      const x = (v.get(n) ?? '').trim();
      return x !== '' && x !== '0';
    };
    const addon = (v.get('BOM_ADDON') ?? '').trim();
    return {
      agenda: activa('MAIN_MODULE_AGENDA'),
      eventos: new Set(codigos.filter(activa).map((c) => c.replace('MAIN_AGENDA_ACTIONAUTO_', ''))),
      puestos: activa('MAIN_MODULE_WORKSTATION'),
      // Bom::getNextNumRef sin BOM_ADDON no numera (error); solo se replica mod_bom_standard.
      numeracionEstandar: addon === NUMERACION_ESTANDAR,
    };
  }

  /**
   * El evento automático de la acción (si la agenda lo registra) y la auditoría de integros:
   * la foto de la ficha antes (`antes`, null = lista nueva) y después (`borrada`: vacía). Sin
   * evento propio de la acción, la auditoría usa uno "modificada" si la agenda registra
   * BOM_MODIFY (integrosAuditoriaTabsEvento), o queda sin evento.
   */
  private async registrar(
    tx: LegacyTx,
    config: Configuracion,
    actor: UsuarioAutenticado,
    id: number,
    antes: DatosFotoLista | null,
    codigo: CodigoEvento | null,
    ahora: string,
    borrada = false,
  ): Promise<void> {
    let idEvento = 0;
    if (codigo && config.agenda && config.eventos.has(codigo)) {
      idEvento = await this.repositorio.registrarEvento(tx, {
        codigo: `AC_${codigo}`,
        titulo: TITULOS_EVENTO[codigo],
        nota: TITULOS_EVENTO[codigo],
        idLista: id,
        idUsuario: actor.id,
        entity: actor.entity,
        ahora,
      });
    }
    const despues = borrada ? null : await this.repositorio.datosFoto(tx, id);
    const cambios = cambiosLista(antes, despues);
    if (cambios.length === 0) return;
    if (!idEvento && config.agenda && config.eventos.has('BOM_MODIFY')) {
      const doc = despues ?? antes;
      const e = eventoModificacion(
        { ref: doc?.ref ?? '', etiqueta: doc?.etiqueta ?? null },
        antes === null,
        cambios,
      );
      idEvento = await this.repositorio.registrarEvento(tx, {
        codigo: 'AC_BOM_MODIFY',
        titulo: e.titulo,
        nota: e.nota,
        idLista: id,
        idUsuario: actor.id,
        entity: actor.entity,
        ahora,
      });
    }
    await this.repositorio.registrarAuditoria(tx, {
      idLista: id,
      idEvento,
      idUsuario: actor.id,
      ahora,
      cambios: JSON.stringify(cambios),
    });
  }

  private async bloquearBorrador(
    tx: LegacyTx,
    id: number,
    entity: number,
    accion: string,
  ): Promise<ListaBloqueada> {
    const lista = await this.repositorio.bloquear(tx, id, entity);
    if (!lista) throw noExiste();
    if (lista.estado !== BORRADOR) {
      throw new ConflictException({
        error: `Solo se pueden ${accion} listas en borrador: vuelva la lista a borrador primero.`,
      });
    }
    return lista;
  }

  /** Producto a fabricar (existe y se puede fabricar) y bodega (existe) de la cabecera. */
  private async exigirCabecera(tx: LegacyTx, d: DatosCabecera, entity: number): Promise<void> {
    const producto = await this.repositorio.producto(tx, d.idProducto, entity);
    if (!producto) throw new BadRequestException({ error: 'El producto a fabricar no existe.' });
    // Filtro del campo Producto de Bom::$fields: finished vacío o distinto de 0.
    if (producto.fabricado === 0) {
      throw new BadRequestException({
        error: `${textoProducto(producto)} es materia prima (no manufacturado): no se puede fabricar.`,
      });
    }
    if (d.idBodega !== null && !(await this.repositorio.bodegaExiste(tx, d.idBodega, entity))) {
      throw new BadRequestException({ error: 'La bodega no existe.' });
    }
  }

  /**
   * Lista hija de una línea (bom_card addline con bom_id): fabrica el producto de la línea, existe
   * y no es la misma lista ni una que ya la usa (getParentBomTreeRecursive).
   */
  private async exigirSublista(
    tx: LegacyTx,
    lista: ListaBloqueada,
    idSublista: number,
    producto: ProductoLista,
    entity: number,
  ): Promise<void> {
    const sub = await this.repositorio.sublista(tx, idSublista, entity);
    if (!sub) throw new BadRequestException({ error: 'La lista hija no existe.' });
    if (sub.idProducto !== producto.id) {
      throw new BadRequestException({
        error: `La lista hija ${sub.ref} no fabrica ${textoProducto(producto)}.`,
      });
    }
    // Corrige Dolibarr: el clásico no revisa que la hija sea la misma lista.
    const padres = await ancestros(lista.id, (ids) => this.repositorio.padres(tx, ids));
    if (idSublista === lista.id || padres.has(idSublista)) {
      throw new BadRequestException({
        error: `No se puede usar la lista ${sub.ref} como hija: ya contiene a ${lista.ref} (ciclo).`,
      });
    }
  }

  private exigirLinea(lineas: LineaEdicion[], idLinea: number): LineaEdicion {
    const l = lineas.find((x) => x.id === idLinea);
    if (!l) throw new NotFoundException({ error: 'La línea no existe en esta lista.' });
    return l;
  }

  private async exigirUnidad(tx: LegacyTx, idUnidad: number): Promise<void> {
    if (!(await this.repositorio.unidadExiste(tx, idUnidad))) {
      throw new BadRequestException({ error: 'La unidad no existe.' });
    }
  }

  /** El puesto existe en la entidad y, si es uno nuevo para la línea, está activo. */
  private async exigirPuesto(
    tx: LegacyTx,
    idPuesto: number,
    entity: number,
    actual: number | null,
  ): Promise<void> {
    const p = await this.repositorio.puesto(tx, idPuesto, entity);
    if (!p) throw new BadRequestException({ error: 'El puesto de trabajo no existe.' });
    if (!p.activo && idPuesto !== actual) {
      throw new BadRequestException({ error: 'El puesto de trabajo está inactivo.' });
    }
  }

  /** Bom::validate renombra la carpeta de documentos de la ref provisional (después del commit). */
  private async renombrarDocumentos(id: number, vieja: string, nueva: string, entity: number) {
    try {
      await this.documentos.renombrarCarpeta(
        { modulo: 'bom', id, subcarpeta: vieja, tipoObjeto: 'bom' },
        nueva,
        entity,
      );
    } catch (e) {
      this.logger.warn(
        `No se renombró la carpeta de documentos bom/${vieja} → ${nueva}: ${(e as Error).message}`,
      );
    }
  }
}

/** BOMLine::update: una eficiencia guardada menor que 0 o mayor que 1 se guarda como 1. */
function normalizarEficiencia(guardada: string): string {
  const d = Decimal.desdeTexto(guardada);
  return Decimal.CERO.mayorQue(d) || d.mayorQue(Decimal.desdeTexto('1')) ? '1' : d.toString();
}
