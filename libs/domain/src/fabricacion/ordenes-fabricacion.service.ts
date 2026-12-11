import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyTx, TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { DocumentosService } from '@erp/domain/documentos';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { ListasMaterialesEdicionRepositorio } from './listas-materiales-edicion.repositorio.js';
import {
  type AccionEstadoOrden,
  BORRADOR,
  cambiosOrden,
  type CodigoEventoOrden,
  type DatosFotoOrden,
  EN_CURSO,
  ERROR_VOLVER_BORRADOR,
  ErrorGenerarLineas,
  escalarCantidades,
  esRefProvisional,
  estadoAlReabrir,
  eventoModificacionOrden,
  generarLineasOrden,
  type LineaNuevaOrden,
  type ListaParaOrden,
  PESTANAS,
  type PestanaOrden,
  PREFIJO_REF,
  type RolPlaneado,
  siguienteRefOrden,
  TITULOS_EVENTO,
  TRANSICIONES,
  VALIDADA,
} from './orden-fabricacion-reglas.js';
import { candadoOrden } from './orden-fabricacion-produccion-reglas.js';
import {
  CAMPOS_ORDEN_FABRICACION,
  type CabeceraOrden,
  type DatosCabeceraOrden,
  type LineaOrdenEdicion,
  type LineaOrdenLeida,
  type ListaElegible,
  type OrdenBloqueada,
  type OrdenFabricacionFila,
  OrdenesFabricacionRepositorio,
  type ProductoOrden,
} from './ordenes-fabricacion.repositorio.js';

/** Candado de la numeración (validar) y de la ref provisional '(PROV)' (crear y clonar). */
const CANDADO = 'ordenes-fabricacion';
const NUMERACION_ESTANDAR = 'mod_mo_standard';
/** Cantidad: hasta 15 enteros y 8 decimales, sin signo (DOUBLE de la base). */
const CANTIDAD = /^\d{1,15}([.,]\d{1,8})?$/;
/** Fecha y hora: 'AAAA-MM-DD', 'AAAA-MM-DD HH:MM[:SS]' o con 'T'. */
const FECHA = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

const decimalPositivo = z.union([z.string(), z.number()]).transform((v, ctx) => {
  const s = String(v).trim();
  const d = CANTIDAD.test(s) ? Decimal.desdeTexto(s.replace(',', '.')) : null;
  // Corrige Dolibarr: el clásico guarda cantidades en 0 o negativas (GETPOSTFLOAT sin validar).
  if (!d || !d.mayorQue(Decimal.CERO)) {
    ctx.addIssue({ code: 'custom', message: 'Cantidad: número mayor que 0, hasta 8 decimales' });
    return z.NEVER;
  }
  return d.toString();
});

const fecha = (nombre: string) =>
  z
    .string()
    .nullish()
    .transform((v, ctx) => {
      const s = v?.trim();
      if (!s) return null;
      const m = FECHA.exec(s);
      const [, a, me, d, h = '00', mi = '00', se = '00'] = m ?? [];
      const f = m ? new Date(Number(a), Number(me) - 1, Number(d), Number(h), Number(mi)) : null;
      if (
        !f ||
        f.getMonth() !== Number(me) - 1 ||
        f.getDate() !== Number(d) ||
        Number(h) > 23 ||
        Number(mi) > 59 ||
        Number(se) > 59
      ) {
        ctx.addIssue({ code: 'custom', message: `${nombre}: fecha inválida` });
        return z.NEVER;
      }
      return `${a}-${me}-${d} ${h}:${mi}:${se}`;
    });

const idOpcional = z.number().int().positive('Id inválido').nullable().optional();
const nota = z
  .string()
  .max(65_000, 'Nota demasiado larga')
  .nullish()
  .transform((v) => (v?.trim() ? v.trim() : null));

const esquemaCabecera = z
  .object({
    etiqueta: z
      .string()
      .max(255, 'Etiqueta: máximo 255 caracteres')
      .nullish()
      .transform((v) => (v?.trim() ? v.trim() : null)),
    tipo: z
      .union([z.literal(0), z.literal(1)], { error: 'Tipo: 0 (fabricación) o 1 (desmontaje)' })
      .default(0),
    /** Con lista se toma el de la lista (si llega, debe ser el mismo). */
    idProducto: idOpcional,
    idLista: idOpcional.transform((v) => v ?? null),
    cantidad: decimalPositivo,
    idBodega: idOpcional.transform((v) => v ?? null),
    idTercero: idOpcional.transform((v) => v ?? null),
    idProyecto: idOpcional.transform((v) => v ?? null),
    inicioPrevisto: fecha('Inicio previsto'),
    finPrevisto: fecha('Fin previsto'),
    notaPublica: nota,
    notaPrivada: nota,
  })
  .strict();

const ROL = z.enum(['toconsume', 'toproduce'], { error: 'Rol: toconsume o toproduce' });

const esquemaLineaNueva = z
  .object({
    rol: ROL,
    idProducto: z.number({ error: 'El producto es obligatorio' }).int().positive('Id inválido'),
    /** Omitida en un servicio con duración: la duración del servicio. */
    cantidad: decimalPositivo.optional(),
    /** Solo líneas a producir. */
    idBodega: idOpcional,
    /** Omitido en un servicio: su puesto por defecto. null: sin puesto. */
    idPuesto: idOpcional,
  })
  .strict();

/** Editar línea: lo omitido se conserva (confirm_editline de mo_production.php). */
const esquemaLineaEditar = z
  .object({
    cantidad: decimalPositivo.optional(),
    idBodega: idOpcional,
    idPuesto: idOpcional,
  })
  .strict();

const esquemaBusqueda = z
  .object({
    texto: z.string().trim().min(1, 'Escriba qué buscar').max(100),
    /** 0 productos, 1 servicios; omitido: los dos. */
    tipo: z.union([z.literal(0), z.literal(1)]).nullish(),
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

const noExiste = () => new NotFoundException({ error: 'La orden de fabricación no existe.' });
const textoProducto = (p: { ref: string; nombre: string | null }) =>
  p.nombre ? `${p.ref} - ${p.nombre}` : p.ref;
const limpio = (v: string) => Decimal.desdeTexto(v).toString();
const ROLES: Record<string, string> = { toconsume: 'a consumir', toproduce: 'a producir' };

/** Línea planeada de la ficha (a consumir o a producir). Cantidades: texto decimal. */
export interface LineaOrden {
  id: number;
  posicion: number;
  idProducto: number;
  refProducto: string | null;
  nombreProducto: string | null;
  existeProducto: boolean;
  servicio: boolean;
  cantidad: string;
  /** Lo ya consumido o producido en esta línea (suma de sus movimientos). */
  hecho: string;
  cantidadCongelada: boolean;
  sinMovimientoStock: boolean;
  idBodega: number | null;
  bodega: string | null;
  idUnidad: number | null;
  unidad: string | null;
  idPuesto: number | null;
  puesto: string | null;
  /** 'lista': sale de la lista de materiales; 'libre': agregada a mano; 'principal'. */
  origen: 'lista' | 'libre' | 'principal';
}

/** Consumo o producción registrado (movió stock; solo lectura en la fase 4a). */
export interface MovimientoOrden {
  id: number;
  rol: 'consumed' | 'produced';
  idLineaPlaneada: number | null;
  idProducto: number;
  refProducto: string | null;
  nombreProducto: string | null;
  cantidad: string;
  bodega: string | null;
  lote: string | null;
  idMovimiento: number | null;
  fecha: string | null;
  usuario: string | null;
}

export interface FichaOrdenFabricacion extends Omit<CabeceraOrden, 'cantidad'> {
  existeProducto: boolean;
  cantidad: string;
  aConsumir: LineaOrden[];
  aProducir: LineaOrden[];
  movimientos: MovimientoOrden[];
  /** Tiene consumos o producción registrados (no vuelve a borrador ni se elimina). */
  tieneMovimientos: boolean;
}

/** Lo que necesita el formulario de la orden y de sus líneas. */
export interface OpcionesOrdenFabricacion {
  bodegas: Array<{ id: number; nombre: string; abierta: boolean }>;
  /** Listas de materiales validadas. */
  listas: ListaElegible[];
  /** Proyectos abiertos; vacío si el módulo de proyectos está apagado. */
  proyectos: Array<{ id: number; nombre: string }>;
  proyectosActivos: boolean;
  /** Puestos activos; vacío si el módulo de puestos de trabajo está apagado. */
  puestos: Array<{ id: number; nombre: string }>;
  puestosActivos: boolean;
  /** false: la numeración configurada no es la estándar y no se puede validar desde la web. */
  numeracionDisponible: boolean;
}

/** Permisos del usuario que deciden quién puede eliminar (mo_card.php $permissiontodelete). */
export interface PermisosEliminarOrden {
  escribir: boolean;
  eliminar: boolean;
}

export interface Configuracion {
  agenda: boolean;
  eventos: Set<string>;
  puestos: boolean;
  proyectos: boolean;
  numeracionEstandar: boolean;
  decimalesStock: number;
  /** PRODUIT_SOUSPRODUITS sin ALLOW_USE_KITS_INTO_BOM_AND_MO: un kit no se puede fabricar. */
  sinKits: boolean;
  /** PRODUCT_USE_UNITS: las líneas libres de producto llevan la unidad del producto. */
  unidades: boolean;
}

type CabeceraValidada = z.output<typeof esquemaCabecera>;

/**
 * Órdenes de fabricación desde la aplicación web, fase 4a (reemplaza mrp/mo_list.php, mo_card.php
 * y la parte sin stock de mo_production.php): listado y ficha (con lo ya consumido y producido,
 * solo lectura), crear desde una lista de materiales (líneas como Mo::createProduction), editar la
 * cabecera y las líneas en borrador, regenerar las líneas desde la lista, validar, volver a
 * borrador, cancelar, reabrir, clonar y eliminar. Sin movimientos de stock: consumir y producir es
 * la fase 4b. Cada acción registra, como el clásico, el evento automático de la agenda (si la
 * agenda lo tiene activo) y la auditoría de integros (foto de la orden antes y después).
 */
@Injectable()
export class OrdenesFabricacionService {
  private readonly logger = new Logger(OrdenesFabricacionService.name);

  constructor(
    private readonly repositorio: OrdenesFabricacionRepositorio,
    private readonly listas: ListasMaterialesEdicionRepositorio,
    private readonly constantes: ConstantesService,
    private readonly documentos: DocumentosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  consultar(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: OrdenFabricacionFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_ORDEN_FABRICACION, entrada), entity);
  }

  /** Ficha: cabecera, líneas a consumir / a producir con lo hecho, y los movimientos. */
  async ficha(entity: number, id: number): Promise<FichaOrdenFabricacion> {
    const cabecera = await this.repositorio.cabecera(id, entity);
    if (!cabecera) throw noExiste();
    const lineas = await this.repositorio.lineasFicha(id);
    const hechas = lineas.filter((l) => l.rol === 'consumed' || l.rol === 'produced');
    const hecho = new Map<number, Decimal>();
    for (const h of hechas) {
      if (h.idLineaPlaneada === null) continue;
      const previo = hecho.get(h.idLineaPlaneada) ?? Decimal.CERO;
      hecho.set(h.idLineaPlaneada, previo.sumar(Decimal.desdeTexto(h.cantidad)));
    }
    const planeada = (l: LineaOrdenLeida): LineaOrden => ({
      id: l.id,
      posicion: l.posicion,
      idProducto: l.idProducto,
      refProducto: l.refProducto,
      nombreProducto: l.nombreProducto,
      existeProducto: l.tipoProducto !== null,
      servicio: l.tipoProducto !== null && l.tipoProducto !== 0,
      cantidad: limpio(l.cantidad),
      hecho: (hecho.get(l.id) ?? Decimal.CERO).toString(),
      cantidadCongelada: l.congelada,
      sinMovimientoStock: l.sinStock,
      idBodega: l.idBodega,
      bodega: l.bodega,
      idUnidad: l.idUnidad,
      unidad: l.unidad,
      idPuesto: l.idPuesto,
      puesto: l.puesto,
      origen: l.origen === 'bomline' ? 'lista' : l.origen === 'free' ? 'libre' : 'principal',
    });
    return {
      ...cabecera,
      existeProducto: cabecera.idProducto !== null && cabecera.refProducto !== null,
      cantidad: limpio(cabecera.cantidad),
      aConsumir: lineas.filter((l) => l.rol === 'toconsume').map(planeada),
      aProducir: lineas.filter((l) => l.rol === 'toproduce').map(planeada),
      movimientos: hechas.map((h) => ({
        id: h.id,
        rol: h.rol as 'consumed' | 'produced',
        idLineaPlaneada: h.idLineaPlaneada,
        idProducto: h.idProducto,
        refProducto: h.refProducto,
        nombreProducto: h.nombreProducto,
        cantidad: limpio(h.cantidad),
        bodega: h.bodega,
        lote: h.lote,
        idMovimiento: h.idMovimiento,
        fecha: h.creado,
        usuario: h.creadoPor,
      })),
      tieneMovimientos: hechas.length > 0,
    };
  }

  async opciones(entity: number): Promise<OpcionesOrdenFabricacion> {
    const config = await this.configuracion();
    const [bodegas, listas, proyectos, puestos] = await Promise.all([
      this.listas.bodegas(entity),
      this.repositorio.listasValidadas(entity),
      config.proyectos ? this.repositorio.proyectosAbiertos(entity) : Promise.resolve([]),
      config.puestos ? this.listas.puestosActivos(entity) : Promise.resolve([]),
    ]);
    return {
      bodegas,
      listas,
      proyectos,
      proyectosActivos: config.proyectos,
      puestos,
      puestosActivos: config.puestos,
      numeracionDisponible: config.numeracionEstandar,
    };
  }

  async buscarProductos(entity: number, entrada: unknown) {
    const b = validar(esquemaBusqueda, entrada);
    return this.listas.buscarProductos(entity, b.texto, {
      tipo: b.tipo ?? null,
      fabricables: false,
      excepto: null,
    });
  }

  buscarTerceros(entity: number, entrada: unknown) {
    const b = validar(esquemaBusqueda.omit({ tipo: true }), entrada);
    return this.repositorio.buscarTerceros(entity, b.texto);
  }

  // ── Cabecera ──────────────────────────────────────────────────────────────────────────────

  /**
   * Mo::create desde la ficha: borrador con ref provisional '(PROV<id>)', el tipo de la lista y las
   * líneas generadas desde ella (createProduction).
   */
  async crear(actor: UsuarioAutenticado, entrada: unknown): Promise<FichaOrdenFabricacion> {
    const datos = validar(esquemaCabecera, entrada);
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    const id = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const cab = await this.resolverCabecera(tx, config, datos, actor.entity, null);
      const lineas = await this.generar(tx, config, cab, actor.entity);
      const nuevo = await this.repositorio.crear(tx, {
        ...cab.datos,
        entity: actor.entity,
        idUsuario: actor.id,
        ahora,
      });
      await this.repositorio.insertarLineas(tx, nuevo, lineas, { idUsuario: actor.id, ahora });
      await this.registrar(tx, config, actor, nuevo, cab.datos, null, 'MO_CREATE', 'ficha', ahora);
      return nuevo;
    });
    return this.ficha(actor.entity, id);
  }

  /**
   * Mo::update (botón Modificar, solo en borrador). Si cambia la cantidad, las líneas se escalan
   * (updateProduction) y la principal queda igual a la cantidad (setqty). Corrige Dolibarr: si
   * cambia la lista, el producto o el tipo, las líneas se generan de nuevo (el clásico deja las de
   * la lista anterior hasta que se pulse "Reinicializar").
   */
  async editar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<FichaOrdenFabricacion> {
    const datos = validar(esquemaCabecera, entrada);
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    await this.transacciones.ejecutar(async (tx) => {
      const orden = await this.bloquearBorrador(tx, id, actor.entity, 'modificar');
      const cab = await this.resolverCabecera(tx, config, datos, actor.entity, orden);
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.repositorio.actualizar(tx, id, { ...cab.datos, idUsuario: actor.id });
      const regenerar =
        cab.datos.idLista !== orden.idLista ||
        cab.datos.idProducto !== orden.idProducto ||
        cab.datos.tipo !== orden.tipo;
      if (regenerar) {
        await this.exigirSinMovimientos(tx, id);
        const lineas = await this.generar(tx, config, cab, actor.entity);
        await this.repositorio.borrarLineas(tx, id);
        await this.repositorio.insertarLineas(tx, id, lineas, { idUsuario: actor.id, ahora });
      } else {
        const lineas = await this.repositorio.lineas(tx, id);
        const cambios = escalarCantidades(
          lineas,
          orden.cantidad,
          cab.datos.cantidad,
          cab.datos.idProducto,
          config.decimalesStock,
        );
        await this.repositorio.actualizarCantidades(tx, cambios, actor.id);
      }
      await this.registrar(tx, config, actor, id, cab.datos, antes, null, 'ficha', ahora);
    });
    return this.ficha(actor.entity, id);
  }

  /**
   * Reinicializar de mo_card.php (createProduction): borra las líneas y las genera de nuevo desde
   * la lista. Solo en borrador, con lista y sin consumos ni producción.
   */
  async regenerar(actor: UsuarioAutenticado, id: number): Promise<FichaOrdenFabricacion> {
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    await this.transacciones.ejecutar(async (tx) => {
      const orden = await this.bloquearBorrador(tx, id, actor.entity, 'regenerar las líneas de');
      if (!orden.idLista) {
        throw new ConflictException({ error: 'La orden no tiene lista de materiales.' });
      }
      await this.exigirSinMovimientos(tx, id);
      const lista = await this.repositorio.lista(tx, orden.idLista, actor.entity);
      if (!lista) throw new ConflictException({ error: 'La lista de materiales ya no existe.' });
      const producto = await this.repositorio.producto(tx, orden.idProducto, actor.entity);
      const datos = this.datosDe(orden);
      const lineas = await this.generar(
        tx,
        config,
        { datos, lista, idUnidadProducto: producto?.idUnidad ?? null },
        actor.entity,
      );
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.repositorio.borrarLineas(tx, id);
      await this.repositorio.insertarLineas(tx, id, lineas, { idUsuario: actor.id, ahora });
      await this.registrar(tx, config, actor, id, datos, antes, null, 'ficha', ahora);
    });
    return this.ficha(actor.entity, id);
  }

  // ── Líneas (pestaña Producción, en borrador) ──────────────────────────────────────────────

  /**
   * confirm_addconsumeline / confirm_addproduceline de mo_production.php: línea libre (origen
   * 'free', posición 0). Un servicio no mueve stock, lleva su puesto por defecto y, si tiene
   * duración, esa cantidad y su unidad de tiempo; un producto mueve stock y lleva su unidad si
   * PRODUCT_USE_UNITS. Integros: no se repite un producto con el mismo rol.
   */
  async agregarLinea(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    /** Fase 4b: la pestaña Producción también agrega líneas a una orden validada o en curso. */
    enProduccion = false,
  ): Promise<FichaOrdenFabricacion> {
    const d = validar(esquemaLineaNueva, entrada);
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    const trabajo = async (tx: LegacyTx) => {
      const orden = enProduccion
        ? await this.bloquearEnCurso(tx, id, actor.entity, 'agregar líneas a')
        : await this.bloquearBorrador(tx, id, actor.entity, 'agregar líneas a');
      const producto = await this.repositorio.producto(tx, d.idProducto, actor.entity);
      if (!producto) throw new BadRequestException({ error: 'El producto no existe.' });
      const lineas = await this.repositorio.lineas(tx, id);
      if (lineas.some((l) => l.rol === d.rol && l.idProducto === producto.id)) {
        // IntegrosMoErrorProductoRepetido.
        throw new ConflictException({
          error: enProduccion
            ? `El producto ${producto.ref} ya está en la orden como línea ${ROLES[d.rol]}; agregarlo otra vez lo consumiría o produciría doble. Si falta cantidad, regístrela en la línea existente. Si la cantidad estaba errada, anule su consumo con la papelera (devuelve el stock), elimine la línea y agréguela de nuevo.`
            : `El producto ${producto.ref} ya está en la orden como línea ${ROLES[d.rol]}; agregarlo otra vez lo consumiría o produciría doble. Si falta cantidad, modifique la línea existente.`,
        });
      }
      const servicio = producto.tipo === 1;
      let cantidad = d.cantidad ?? null;
      let idUnidad: number | null = null;
      let idPuesto: number | null = null;
      if (servicio) {
        const duracion = duracionServicio(producto);
        if (duracion) {
          // Corrige Dolibarr: el clásico reemplaza la cantidad escrita por la duración.
          cantidad ??= duracion.valor;
          idUnidad = await this.repositorio.unidadTiempo(tx, duracion.unidad);
        }
        if (d.idPuesto !== undefined && d.idPuesto !== null) {
          await this.exigirPuesto(tx, config, d.idPuesto, actor.entity, null);
          idPuesto = d.idPuesto;
        } else if (d.idPuesto === undefined) {
          idPuesto = producto.idPuesto;
        }
      } else {
        if (d.idPuesto !== undefined && d.idPuesto !== null) {
          throw new BadRequestException({
            error: 'Solo las líneas de servicio llevan puesto de trabajo.',
          });
        }
        idUnidad = config.unidades ? producto.idUnidad : null;
      }
      if (cantidad === null) {
        throw new BadRequestException({
          error: 'Cantidad: número mayor que 0, hasta 8 decimales.',
        });
      }
      const idBodega = d.idBodega ?? null;
      if (idBodega !== null) await this.exigirBodegaLinea(tx, d.rol, idBodega, actor.entity);
      const antes = await this.repositorio.datosFoto(tx, id);
      const linea: LineaNuevaOrden & { origen: 'free' } = {
        rol: d.rol,
        idProducto: producto.id,
        cantidad,
        idBodega,
        posicion: 0,
        congelada: 0,
        sinStock: servicio ? 1 : 0,
        idPuesto,
        idUnidad,
        idLineaLista: null,
        origen: 'free',
      };
      await this.repositorio.insertarLineas(tx, id, [linea], { idUsuario: actor.id, ahora });
      await this.registrar(
        tx,
        config,
        actor,
        id,
        this.datosDe(orden),
        antes,
        null,
        'produccion',
        ahora,
      );
    };
    // Desde la producción, con el candado de la orden como consumir y producir.
    if (enProduccion) await this.transacciones.ejecutarConBloqueo(candadoOrden(id), trabajo);
    else await this.transacciones.ejecutar(trabajo);
    return this.ficha(actor.entity, id);
  }

  /** confirm_editline de mo_production.php: cantidad, bodega (a producir) y puesto (servicios). */
  async editarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
    entrada: unknown,
  ): Promise<FichaOrdenFabricacion> {
    const d = validar(esquemaLineaEditar, entrada);
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    await this.transacciones.ejecutar(async (tx) => {
      const orden = await this.bloquearBorrador(tx, id, actor.entity, 'modificar líneas de');
      const linea = this.exigirPlaneada(await this.repositorio.lineas(tx, id), idLinea, 'editar');
      let idBodega = linea.idBodega;
      if (d.idBodega !== undefined && d.idBodega !== linea.idBodega) {
        if (d.idBodega !== null) {
          await this.exigirBodegaLinea(tx, linea.rol as RolPlaneado, d.idBodega, actor.entity);
        }
        idBodega = d.idBodega;
      }
      let idPuesto = linea.idPuesto;
      if (d.idPuesto !== undefined && d.idPuesto !== linea.idPuesto) {
        if (d.idPuesto !== null) {
          if (linea.tipoProducto !== 1) {
            throw new BadRequestException({
              error: 'Solo las líneas de servicio llevan puesto de trabajo.',
            });
          }
          await this.exigirPuesto(tx, config, d.idPuesto, actor.entity, linea.idPuesto);
        }
        idPuesto = d.idPuesto;
      }
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.repositorio.actualizarLinea(tx, idLinea, {
        cantidad: d.cantidad ?? linea.cantidad,
        idBodega,
        idPuesto,
        idUsuario: actor.id,
      });
      await this.registrar(
        tx,
        config,
        actor,
        id,
        this.datosDe(orden),
        antes,
        null,
        'produccion',
        ahora,
      );
    });
    return this.ficha(actor.entity, id);
  }

  /**
   * Mo::deleteLine de una línea planeada sin consumos ni producción (integros: no se borra una
   * línea a producir con producción; anular consumos es la fase 4b).
   */
  async eliminarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
  ): Promise<FichaOrdenFabricacion> {
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    await this.transacciones.ejecutar(async (tx) => {
      const orden = await this.bloquearBorrador(tx, id, actor.entity, 'eliminar líneas de');
      const lineas = await this.repositorio.lineas(tx, id);
      this.exigirPlaneada(lineas, idLinea, 'eliminar');
      if (lineas.some((l) => l.idLineaPlaneada === idLinea)) {
        throw new ConflictException({
          error:
            'No se puede eliminar una línea que ya tiene consumos o producción: anúlelos primero (devuelven el stock).',
        });
      }
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.repositorio.eliminarLinea(tx, idLinea);
      await this.registrar(
        tx,
        config,
        actor,
        id,
        this.datosDe(orden),
        antes,
        null,
        'produccion',
        ahora,
      );
    });
    return this.ficha(actor.entity, id);
  }

  // ── Estados ───────────────────────────────────────────────────────────────────────────────

  /**
   * Validar (Mo::validate: ref definitiva de mod_mo_standard bajo candado si es provisional),
   * volver a borrador (setDraft, sin consumos ni producción: Mo::hasConsumedOrProducedLines e
   * integros), cancelar (cancel, sin anular consumos) y reabrir (reopen).
   */
  async cambiarEstado(
    actor: UsuarioAutenticado,
    id: number,
    accion: AccionEstadoOrden,
  ): Promise<FichaOrdenFabricacion> {
    const regla = TRANSICIONES[accion];
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    let renombrar: { vieja: string; nueva: string } | null = null;
    const trabajo = async (tx: LegacyTx) => {
      const orden = await this.repositorio.bloquear(tx, id, actor.entity);
      if (!orden) throw noExiste();
      if (!regla.desde.includes(orden.estado)) throw new ConflictException({ error: regla.error });
      const antes = await this.repositorio.datosFoto(tx, id);
      if (accion === 'validar') {
        // Como la ficha del clásico: el botón Validar exige al menos una línea.
        if ((await this.repositorio.lineas(tx, id)).length === 0) {
          throw new ConflictException({ error: 'Agregue al menos una línea antes de validar.' });
        }
        let ref = orden.ref;
        if (esRefProvisional(orden.ref)) {
          if (!config.numeracionEstandar) {
            throw new ConflictException({
              error:
                'La numeración de órdenes de fabricación configurada en el ERP clásico no está disponible en la aplicación web: valide la orden desde el ERP clásico.',
            });
          }
          const max = await this.repositorio.maxNumeroRef(tx, PREFIJO_REF, actor.entity);
          ref = siguienteRefOrden(max, orden.creado);
          if (await this.repositorio.refEnUso(tx, ref, actor.entity)) {
            throw new ConflictException({ error: `Ya existe una orden con la referencia ${ref}.` });
          }
          renombrar = { vieja: orden.ref, nueva: ref };
        }
        await this.repositorio.validar(tx, id, { ref, ahora, idUsuario: actor.id });
      } else if (accion === 'borrador') {
        await this.exigirSinMovimientos(tx, id, ERROR_VOLVER_BORRADOR);
        await this.repositorio.cambiarEstado(tx, id, BORRADOR, actor.id);
      } else if (accion === 'reabrir') {
        const movimientos = await this.repositorio.contarMovimientos(tx, id);
        await this.repositorio.cambiarEstado(tx, id, estadoAlReabrir(movimientos), actor.id);
      } else {
        await this.repositorio.cambiarEstado(tx, id, regla.hasta, actor.id);
      }
      await this.registrar(
        tx,
        config,
        actor,
        id,
        this.datosDe(orden),
        antes,
        regla.codigo,
        'ficha',
        ahora,
      );
    };
    if (accion === 'validar') await this.transacciones.ejecutarConBloqueo(CANDADO, trabajo);
    else await this.transacciones.ejecutar(trabajo);
    const r = renombrar as { vieja: string; nueva: string } | null;
    if (r) await this.renombrarDocumentos(id, r.vieja, r.nueva, actor.entity);
    return this.ficha(actor.entity, id);
  }

  // ── Clonar y eliminar ─────────────────────────────────────────────────────────────────────

  /**
   * Mo::createFromClone: borrador nuevo con ref provisional, "Copia de <etiqueta>" y las líneas a
   * consumir / a producir (no lo consumido ni producido). Corrige Dolibarr: la copia toma la fecha
   * de creación de hoy (el clásico conserva la del original, que decide el aamm de la ref) y no
   * copia la fecha de validación ni el usuario que modificó.
   */
  async clonar(actor: UsuarioAutenticado, id: number): Promise<FichaOrdenFabricacion> {
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    const nuevo = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const orden = await this.repositorio.bloquear(tx, id, actor.entity);
      if (!orden) throw noExiste();
      const etiqueta = `Copia de ${orden.etiqueta ?? ''}`.slice(0, 255);
      const idNuevo = await this.repositorio.clonar(tx, id, {
        etiqueta,
        entity: actor.entity,
        idUsuario: actor.id,
        ahora,
      });
      await this.registrar(
        tx,
        config,
        actor,
        idNuevo,
        this.datosDe(orden),
        null,
        'MO_CREATE',
        'ficha',
        ahora,
      );
      return idNuevo;
    });
    return this.ficha(actor.entity, nuevo);
  }

  /**
   * Mo::delete: con mrp.delete en cualquier estado, o con mrp.write si está en borrador
   * ($permissiontodelete de mo_card.php). Corrige Dolibarr: no si tiene consumos o producción (el
   * clásico la borra y deja el stock movido sin su orden, salvo que se marque anularlos) ni si
   * tiene órdenes hijas (quedarían apuntando a líneas borradas); sin llx_categorie_mo (mercavil)
   * el clásico no puede eliminar ninguna orden.
   */
  async eliminar(
    actor: UsuarioAutenticado,
    id: number,
    permisos: PermisosEliminarOrden,
  ): Promise<void> {
    const [config, ahora] = [await this.configuracion(), this.ahora()];
    const ref = await this.transacciones.ejecutar(async (tx) => {
      const orden = await this.repositorio.bloquear(tx, id, actor.entity);
      if (!orden) throw noExiste();
      if (!permisos.eliminar && !(permisos.escribir && orden.estado === BORRADOR)) {
        throw new ForbiddenException({
          error: permisos.escribir
            ? 'Solo puede eliminar órdenes en borrador (eliminar una validada exige el permiso de eliminar órdenes de fabricación).'
            : 'No tiene permiso para esta acción.',
        });
      }
      await this.exigirSinMovimientos(
        tx,
        id,
        `No se puede eliminar la orden ${orden.ref}: tiene consumos o producción que movieron el stock. Cancélela en su lugar.`,
      );
      const hijas = await this.repositorio.contarHijas(tx, id);
      if (hijas > 0) {
        throw new ConflictException({
          error: `No se puede eliminar la orden ${orden.ref}: tiene ${hijas} ${hijas === 1 ? 'orden hija' : 'órdenes hijas'}. Elimínelas primero.`,
        });
      }
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.repositorio.eliminar(tx, id, await this.repositorio.hayCategorias(tx));
      await this.registrar(
        tx,
        config,
        actor,
        id,
        this.datosDe(orden),
        antes,
        'MO_DELETE',
        'ficha',
        ahora,
        true,
      );
      return orden.ref;
    });
    try {
      await this.documentos.eliminarCarpeta(
        { modulo: 'mrp', id, subcarpeta: ref, tipoObjeto: 'mrp_mo' },
        actor.entity,
      );
    } catch (e) {
      this.logger.warn(`No se borró la carpeta de documentos mrp/${ref}: ${(e as Error).message}`);
    }
  }

  // ── Apoyo ─────────────────────────────────────────────────────────────────────────────────

  ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  async configuracion(): Promise<Configuracion> {
    const codigos = [...Object.keys(TITULOS_EVENTO), 'MRP_MO_MODIFY'].map(
      (c) => `MAIN_AGENDA_ACTIONAUTO_${c}`,
    );
    const v = await this.constantes.valores([
      ...codigos,
      'MAIN_MODULE_AGENDA',
      'MAIN_MODULE_WORKSTATION',
      'MAIN_MODULE_PROJET',
      'MRP_MO_ADDON',
      'MAIN_MAX_DECIMALS_STOCK',
      'PRODUIT_SOUSPRODUITS',
      'ALLOW_USE_KITS_INTO_BOM_AND_MO',
      'PRODUCT_USE_UNITS',
    ]);
    const activa = (n: string) => {
      const x = (v.get(n) ?? '').trim();
      return x !== '' && x !== '0';
    };
    const dec = v.get('MAIN_MAX_DECIMALS_STOCK');
    const n = dec === undefined ? 5 : Number.parseInt(dec.trim(), 10);
    return {
      agenda: activa('MAIN_MODULE_AGENDA'),
      eventos: new Set(codigos.filter(activa).map((c) => c.replace('MAIN_AGENDA_ACTIONAUTO_', ''))),
      puestos: activa('MAIN_MODULE_WORKSTATION'),
      proyectos: activa('MAIN_MODULE_PROJET'),
      // Mo::getNextNumRef sin MRP_MO_ADDON no numera; solo se replica mod_mo_standard.
      numeracionEstandar: (v.get('MRP_MO_ADDON') ?? '').trim() === NUMERACION_ESTANDAR,
      decimalesStock: Number.isFinite(n) ? Math.min(Math.max(n, 0), 8) : 0,
      sinKits: activa('PRODUIT_SOUSPRODUITS') && !activa('ALLOW_USE_KITS_INTO_BOM_AND_MO'),
      unidades: activa('PRODUCT_USE_UNITS'),
    };
  }

  /** Datos de la cabecera bloqueada (para el evento: tercero y proyecto). */
  datosDe(o: OrdenBloqueada): DatosCabeceraOrden {
    return {
      etiqueta: o.etiqueta,
      tipo: o.tipo === 1 ? 1 : 0,
      idProducto: o.idProducto,
      idLista: o.idLista,
      cantidad: o.cantidad,
      idBodega: o.idBodega,
      idTercero: o.idTercero,
      idProyecto: o.idProyecto,
      inicioPrevisto: null,
      finPrevisto: null,
      notaPublica: null,
      notaPrivada: null,
    };
  }

  /**
   * Cabecera validada contra la base. Con lista: debe existir y, si es nueva para la orden, estar
   * validada (el selector de mo_card.php filtra status = 1); el producto y el tipo son los de la
   * lista (Mo::create fuerza mrptype = bomtype). Sin lista, el producto es obligatorio.
   * Corrige Dolibarr: producto, bodega, tercero y proyecto (abierto) deben existir en la entidad,
   * y el fin previsto no puede ser antes del inicio.
   */
  private async resolverCabecera(
    tx: LegacyTx,
    config: Configuracion,
    d: CabeceraValidada,
    entity: number,
    actual: OrdenBloqueada | null,
  ): Promise<{
    datos: DatosCabeceraOrden;
    lista: ListaElegible | null;
    idUnidadProducto: number | null;
  }> {
    let lista: ListaElegible | null = null;
    let idProducto = d.idProducto ?? null;
    let tipo: 0 | 1 = d.tipo;
    if (d.idLista !== null) {
      lista = await this.repositorio.lista(tx, d.idLista, entity);
      if (!lista) throw new BadRequestException({ error: 'La lista de materiales no existe.' });
      if (lista.estado !== 1 && d.idLista !== actual?.idLista) {
        throw new BadRequestException({
          error: `La lista de materiales ${lista.ref} no está validada.`,
        });
      }
      if (!lista.idProducto) {
        throw new BadRequestException({
          error: `La lista de materiales ${lista.ref} no tiene producto a fabricar.`,
        });
      }
      if (idProducto !== null && idProducto !== lista.idProducto) {
        throw new BadRequestException({
          error: `El producto no es el que fabrica la lista ${lista.ref}.`,
        });
      }
      idProducto = lista.idProducto;
      tipo = lista.tipo === 1 ? 1 : 0;
    }
    if (idProducto === null) {
      throw new BadRequestException({ error: 'El producto es obligatorio.' });
    }
    const producto = await this.repositorio.producto(tx, idProducto, entity);
    if (!producto) throw new BadRequestException({ error: 'El producto a fabricar no existe.' });
    if (config.sinKits && (await this.repositorio.esKit(tx, producto.id))) {
      throw new BadRequestException({
        error: `${textoProducto(producto)} es un kit (producto virtual): no se puede usar en una orden de fabricación.`,
      });
    }
    if (d.idBodega !== null && !(await this.listas.bodegaExiste(tx, d.idBodega, entity))) {
      throw new BadRequestException({ error: 'La bodega no existe.' });
    }
    if (d.idTercero !== null && !(await this.repositorio.terceroExiste(tx, d.idTercero, entity))) {
      throw new BadRequestException({ error: 'El tercero no existe.' });
    }
    if (d.idProyecto !== null) {
      const p = await this.repositorio.proyecto(tx, d.idProyecto, entity);
      if (!p) throw new BadRequestException({ error: 'El proyecto no existe.' });
      if (!p.abierto && d.idProyecto !== actual?.idProyecto) {
        throw new BadRequestException({ error: 'El proyecto no está abierto.' });
      }
    }
    if (d.inicioPrevisto && d.finPrevisto && d.finPrevisto < d.inicioPrevisto) {
      throw new BadRequestException({ error: 'El fin previsto no puede ser antes del inicio.' });
    }
    return {
      datos: {
        etiqueta: d.etiqueta,
        tipo,
        idProducto,
        idLista: d.idLista,
        cantidad: d.cantidad,
        idBodega: d.idBodega,
        idTercero: d.idTercero,
        idProyecto: d.idProyecto,
        inicioPrevisto: d.inicioPrevisto,
        finPrevisto: d.finPrevisto,
        notaPublica: d.notaPublica,
        notaPrivada: d.notaPrivada,
      },
      lista,
      idUnidadProducto: producto.idUnidad,
    };
  }

  /** Líneas de la orden (Mo::createProduction) con las listas leídas de la base. */
  private async generar(
    tx: LegacyTx,
    config: Configuracion,
    c: { datos: DatosCabeceraOrden; lista: ListaElegible | null; idUnidadProducto: number | null },
    entity: number,
  ): Promise<LineaNuevaOrden[]> {
    const listas = c.lista
      ? await this.repositorio.listasParaOrden(tx, c.lista.id, entity)
      : new Map<number, ListaParaOrden>();
    try {
      return generarLineasOrden({
        cantidad: c.datos.cantidad,
        idProducto: c.datos.idProducto,
        idUnidadProducto: c.idUnidadProducto,
        idBodega: c.datos.idBodega,
        tipo: c.datos.tipo,
        lista: c.lista ? (listas.get(c.lista.id) ?? null) : null,
        sublistas: listas,
        decimalesStock: config.decimalesStock,
      });
    } catch (e) {
      if (e instanceof ErrorGenerarLineas) throw new BadRequestException({ error: e.message });
      throw e;
    }
  }

  /**
   * El evento automático de la acción (si la agenda lo registra) y la auditoría de integros: la
   * foto de la orden antes (`antes`, null = orden nueva) y después (`borrada`: vacía). Sin evento
   * propio de la acción, la auditoría usa uno "modificada" si la agenda registra MRP_MO_MODIFY
   * (integrosAuditoriaTabsEvento), o queda sin evento.
   */
  /** Evento de la agenda y auditoría de integros de una acción (también la usa la fase 4b). */
  async registrar(
    tx: LegacyTx,
    config: Configuracion,
    actor: UsuarioAutenticado,
    id: number,
    datos: DatosCabeceraOrden,
    antes: DatosFotoOrden | null,
    codigo: CodigoEventoOrden | null,
    pestana: PestanaOrden,
    ahora: string,
    borrada = false,
  ): Promise<void> {
    const evento = { idOrden: id, idTercero: datos.idTercero, idProyecto: datos.idProyecto };
    let idEvento = 0;
    if (codigo && config.agenda && config.eventos.has(codigo)) {
      idEvento = await this.repositorio.registrarEvento(tx, {
        ...evento,
        codigo: `AC_${codigo}`,
        titulo: TITULOS_EVENTO[codigo],
        nota: TITULOS_EVENTO[codigo],
        idUsuario: actor.id,
        entity: actor.entity,
        ahora,
      });
    }
    const despues = borrada ? null : await this.repositorio.datosFoto(tx, id);
    const cambios = cambiosOrden(antes, despues);
    if (cambios.length === 0) return;
    if (!idEvento && config.agenda && config.eventos.has('MRP_MO_MODIFY')) {
      const doc = despues ?? antes;
      const e = eventoModificacionOrden(
        { ref: doc?.ref ?? '', etiqueta: doc?.etiqueta ?? null },
        antes === null,
        pestana,
        cambios,
      );
      idEvento = await this.repositorio.registrarEvento(tx, {
        ...evento,
        codigo: 'AC_MRP_MO_MODIFY',
        titulo: e.titulo,
        nota: e.nota,
        idUsuario: actor.id,
        entity: actor.entity,
        ahora,
      });
    }
    await this.repositorio.registrarAuditoria(tx, {
      idOrden: id,
      idEvento,
      idUsuario: actor.id,
      ahora,
      card: PESTANAS[pestana].card,
      cambios: JSON.stringify(cambios),
    });
  }

  private async bloquearBorrador(
    tx: LegacyTx,
    id: number,
    entity: number,
    accion: string,
  ): Promise<OrdenBloqueada> {
    const orden = await this.repositorio.bloquear(tx, id, entity);
    if (!orden) throw noExiste();
    if (orden.estado !== BORRADOR) {
      throw new ConflictException({
        error: `Solo se pueden ${accion} órdenes en borrador: vuelva la orden a borrador primero.`,
      });
    }
    return orden;
  }

  /** Orden validada o en curso (la pestaña Producción del clásico no agrega líneas a otra). */
  private async bloquearEnCurso(
    tx: LegacyTx,
    id: number,
    entity: number,
    accion: string,
  ): Promise<OrdenBloqueada> {
    const orden = await this.repositorio.bloquear(tx, id, entity);
    if (!orden) throw noExiste();
    if (orden.estado !== VALIDADA && orden.estado !== EN_CURSO) {
      throw new ConflictException({
        error: `Solo se pueden ${accion} órdenes validadas o en curso desde la producción: en borrador use la ficha.`,
      });
    }
    return orden;
  }

  /** Mo::hasConsumedOrProducedLines / IntegrosMrpProteccion::contarMovimientos. */
  private async exigirSinMovimientos(
    tx: LegacyTx,
    id: number,
    mensaje = 'La orden ya tiene consumos o producción: sus líneas no se pueden generar de nuevo.',
  ): Promise<void> {
    if ((await this.repositorio.contarMovimientos(tx, id)) > 0) {
      throw new ConflictException({ error: mensaje });
    }
  }

  /** Línea a consumir / a producir de la orden (integros: lo consumido no se edita sin ajustar stock). */
  private exigirPlaneada(
    lineas: LineaOrdenEdicion[],
    idLinea: number,
    accion: string,
  ): LineaOrdenEdicion {
    const l = lineas.find((x) => x.id === idLinea);
    if (!l) throw new NotFoundException({ error: 'La línea no existe en esta orden.' });
    if (l.rol !== 'toconsume' && l.rol !== 'toproduce') {
      throw new ConflictException({
        error: `No se puede ${accion} un consumo o producción ya registrado porque no ajusta el stock.`,
      });
    }
    return l;
  }

  /** Bodega de una línea: solo a producir (las a consumir van sin bodega) y debe existir. */
  private async exigirBodegaLinea(
    tx: LegacyTx,
    rol: RolPlaneado,
    idBodega: number,
    entity: number,
  ): Promise<void> {
    if (rol !== 'toproduce') {
      throw new BadRequestException({ error: 'Solo las líneas a producir llevan bodega.' });
    }
    if (!(await this.listas.bodegaExiste(tx, idBodega, entity))) {
      throw new BadRequestException({ error: 'La bodega no existe.' });
    }
  }

  /** El puesto existe en la entidad y, si es uno nuevo para la línea, está activo. */
  private async exigirPuesto(
    tx: LegacyTx,
    config: Configuracion,
    idPuesto: number,
    entity: number,
    actual: number | null,
  ): Promise<void> {
    if (!config.puestos) {
      throw new BadRequestException({ error: 'El módulo de puestos de trabajo no está activo.' });
    }
    const p = await this.listas.puesto(tx, idPuesto, entity);
    if (!p) throw new BadRequestException({ error: 'El puesto de trabajo no existe.' });
    if (!p.activo && idPuesto !== actual) {
      throw new BadRequestException({ error: 'El puesto de trabajo está inactivo.' });
    }
  }

  /** Mo::validate renombra la carpeta de documentos de la ref provisional (después del commit). */
  private async renombrarDocumentos(id: number, vieja: string, nueva: string, entity: number) {
    try {
      await this.documentos.renombrarCarpeta(
        { modulo: 'mrp', id, subcarpeta: vieja, tipoObjeto: 'mrp_mo' },
        nueva,
        entity,
      );
    } catch (e) {
      this.logger.warn(
        `No se renombró la carpeta de documentos mrp/${vieja} → ${nueva}: ${(e as Error).message}`,
      );
    }
  }
}

/**
 * Product::fetch: duración '8h' → valor 8 y unidad 'h' (preg_match('/([\d.]+)(\w+)/')). null si no
 * tiene o el valor no es mayor que 0.
 */
export function duracionServicio(p: Pick<ProductoOrden, 'duracion'>): {
  valor: string;
  unidad: string;
} | null {
  const m = /([\d.]+)(\w+)/.exec(p.duracion ?? '');
  if (!m?.[1] || !m[2] || !/^\d+(\.\d+)?$/.test(m[1]) || m[1].length > 20) return null;
  const valor = Decimal.desdeTexto(m[1]);
  return valor.mayorQue(Decimal.CERO)
    ? { valor: valor.redondear(8).toString(), unidad: m[2] }
    : null;
}
