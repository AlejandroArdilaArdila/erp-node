import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { MovimientosStockService } from '@erp/domain/inventario';
import { Decimal, Reloj } from '@erp/shared';
import { z } from 'zod';
import { ListasMaterialesEdicionRepositorio } from './listas-materiales-edicion.repositorio.js';
import { ListasMaterialesService } from './listas-materiales.service.js';
import { CANCELADA, EN_CURSO, PRODUCIDA, VALIDADA } from './orden-fabricacion-reglas.js';
import {
  candadoOrden,
  codigoPorDefecto,
  costoSugerido,
  ERROR_BORRAR_LINEA_CON_REGISTROS,
  ERROR_BORRAR_LINEA_PRODUCIDA,
  ErrorProduccion,
  etiquetaPorDefecto,
  type LineaPlaneadaProduccion,
  type LineaRegistradaProduccion,
  type OpcionesProduccion,
  type OperacionProduccion,
  pendiente,
  planificarOperaciones,
  type ProductoProduccion,
  reversaDe,
  estadoTrasProducir,
} from './orden-fabricacion-produccion-reglas.js';
import {
  OrdenesFabricacionProduccionRepositorio,
  type ExistenciaBodega,
  type LineaProduccionLeida,
  type MovimientoLeido,
  type ProductoProduccionLeido,
} from './ordenes-fabricacion-produccion.repositorio.js';
import {
  type OrdenBloqueada,
  OrdenesFabricacionRepositorio,
} from './ordenes-fabricacion.repositorio.js';
import {
  type FichaOrdenFabricacion,
  OrdenesFabricacionService,
} from './ordenes-fabricacion.service.js';

const texto = z.union([z.string(), z.number()]).transform((v) => String(v).trim());
const idBodega = z
  .number()
  .int()
  .positive('Bodega inválida')
  .nullish()
  .transform((v) => v ?? null);
const esquemaItem = z
  .object({
    idLinea: z.number({ error: 'La línea es obligatoria' }).int().positive('Línea inválida'),
    cantidad: texto,
    idBodega,
    /** Solo producción: costo unitario. */
    precio: texto.nullish().transform((v) => v ?? null),
  })
  .strict();
const esquemaProducir = z
  .object({
    consumos: z.array(esquemaItem).max(500).default([]),
    producciones: z.array(esquemaItem).max(500).default([]),
    /** Etiqueta del movimiento; omitida: "Producción de <ref>". */
    etiqueta: z.string().max(255, 'Etiqueta: máximo 255 caracteres').nullish(),
    /** inventorycode; omitido: fecha y hora (AAAAMMDD-HHMMSS); '' sin código. */
    codigo: z.string().max(128, 'Código: máximo 128 caracteres').nullish(),
    /** "Cerrar automáticamente la orden si se alcanzan las cantidades". */
    cerrarAutomaticamente: z.boolean().default(true),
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

/** Traduce el error de las reglas a la respuesta HTTP (400 datos, 409 conflicto). */
function http(e: unknown): never {
  if (e instanceof ErrorProduccion) {
    if (e.tipo === 'datos') throw new BadRequestException({ error: e.message });
    throw new ConflictException({ error: e.message });
  }
  throw e;
}

export interface LineaPanelProduccion {
  idLinea: number;
  idProducto: number;
  refProducto: string | null;
  nombreProducto: string | null;
  servicio: boolean;
  /** La línea no mueve stock (servicio o "sin movimiento de stock"): sin bodega. */
  sinStock: boolean;
  cantidad: string;
  hecho: string;
  /** max(0, cantidad − hecho): lo que propone el formulario. */
  pendiente: string;
  /** Bodega propuesta (predeterminada del producto, la de la orden o la única que hay). */
  idBodegaSugerida: number | null;
  /** Stock por bodega (solo productos que mueven stock). */
  existencias: Array<{ idBodega: number; bodega: string; cantidad: string }>;
  /** Solo a producir: costo unitario propuesto (texto decimal); null si no se puede fijar costo. */
  costoSugerido: string | null;
}

export interface PanelProduccion {
  id: number;
  ref: string;
  estado: number;
  /** La orden está validada o en curso: se puede consumir y producir. */
  puedeProducir: boolean;
  etiquetaSugerida: string;
  codigoSugerido: string;
  bodegas: Array<{ id: number; nombre: string }>;
  aConsumir: LineaPanelProduccion[];
  aProducir: LineaPanelProduccion[];
}

interface ConfiguracionProduccion {
  opciones: Omit<OpcionesProduccion, 'puedeFijarCosto'>;
  /** STOCK_CONSUMPTION_FROM_MANUFACTURING_WAREHOUSE: consumir de la bodega de la orden. */
  consumirDeBodegaOrden: boolean;
  /** STOCK_DISALLOW_NEGATIVE_TRANSFER: no se saca más de lo que hay en la bodega. */
  sinNegativos: boolean;
}

/**
 * Consumir y producir en una orden de fabricación desde la web, fase 4b (reemplaza la pestaña
 * Producción de mrp/mo_production.php). Mueve stock SOLO con MovimientosStockService.registrar.
 *
 * Concurrencia (docs/product-manager.md, "Fase 4b: decisiones"): candado con nombre por orden
 * (GET_LOCK) antes de la transacción; dentro, la fila de la orden FOR UPDATE; luego las
 * existencias (product_stock) y después los productos de todas las líneas, ambos en orden
 * ascendente de id (el mismo orden en que sp_pos_crear_ticket_v1 toma sus bloqueos); y solo
 * entonces se escribe. Todo lo de una acción va en una sola transacción: si algo falla, no queda
 * ningún movimiento ni fila a medias.
 */
@Injectable()
export class OrdenesFabricacionProduccionService {
  constructor(
    private readonly repositorio: OrdenesFabricacionRepositorio,
    private readonly produccion: OrdenesFabricacionProduccionRepositorio,
    private readonly ordenes: OrdenesFabricacionService,
    private readonly listas: ListasMaterialesEdicionRepositorio,
    private readonly listasMateriales: ListasMaterialesService,
    private readonly movimientos: MovimientosStockService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  // ── Panel ─────────────────────────────────────────────────────────────────────────────────

  /** Datos del panel "Consumir y producir": pendiente, bodega y costo propuestos por línea. */
  async panel(entity: number, id: number, puedeVerCosto: boolean): Promise<PanelProduccion> {
    const ficha = await this.ordenes.ficha(entity, id);
    const config = await this.configuracion();
    const bodegas = await this.listas.bodegas(entity);
    const todas = [...ficha.aConsumir, ...ficha.aProducir];
    const ids = [...new Set(todas.map((l) => l.idProducto))];
    const ej = this.produccion.ejecutorLectura();
    const [productos, existencias] = await Promise.all([
      this.produccion.productos(ej, ids, entity),
      this.produccion.existencias(ej, ids),
    ]);
    const producto = new Map(productos.map((p) => [p.id, p]));
    const abiertas = bodegas.filter((b) => b.abierta);
    const bodegaUnica = abiertas.length === 1 ? abiertas[0].id : null;
    const decimales = config.opciones.decimalesUnitario;

    let costoLista: string | null = null;
    if (puedeVerCosto && ficha.idLista) {
      try {
        costoLista = (await this.listasMateriales.ficha(entity, ficha.idLista)).costo.unitario;
      } catch {
        costoLista = null;
      }
    }
    const aConsumir = ficha.aConsumir.map((l) => {
      const p = producto.get(l.idProducto);
      // cost_price si no está vacío (ni en 0), si no el PMP, como mo_production.php.
      const conCosto = p?.costo && Decimal.desdeTexto(p.costo).mayorQue(Decimal.CERO);
      return { cantidad: l.cantidad, costo: p ? (conCosto ? p.costo : p.pmp) : null };
    });
    // mo_production.php: el costo de lo consumido y el de la lista son de la orden; el cost_price y
    // el PMP de respaldo son los del producto de cada línea a producir.
    const sugerido = (idProducto: number) =>
      costoSugerido({
        desmontaje: ficha.tipo === 1,
        cantidadOrden: ficha.cantidad,
        aConsumir,
        costoLista,
        costoProducto: producto.get(idProducto)?.costo ?? null,
        pmpProducto: producto.get(idProducto)?.pmp ?? null,
        decimalesUnitario: decimales,
      }).toString();

    const linea = (
      l: FichaOrdenFabricacion['aConsumir'][number],
      aProducir: boolean,
    ): LineaPanelProduccion => {
      const p = producto.get(l.idProducto);
      const sinStock = l.servicio || l.sinMovimientoStock;
      const delProducto = existencias.filter(
        (e: ExistenciaBodega) => e.idProducto === l.idProducto,
      );
      const predeterminada = aProducir
        ? ficha.idBodega
        : config.consumirDeBodegaOrden && ficha.idBodega
          ? ficha.idBodega
          : (p?.idBodegaPredeterminada ?? null);
      return {
        idLinea: l.id,
        idProducto: l.idProducto,
        refProducto: l.refProducto,
        nombreProducto: l.nombreProducto,
        servicio: l.servicio,
        sinStock,
        cantidad: l.cantidad,
        hecho: l.hecho,
        pendiente: pendiente(l.cantidad, Decimal.desdeTexto(l.hecho)).toString(),
        idBodegaSugerida: sinStock
          ? null
          : predeterminada && abiertas.some((b) => b.id === predeterminada)
            ? predeterminada
            : bodegaUnica,
        existencias: sinStock
          ? []
          : delProducto.map((e) => ({
              idBodega: e.idBodega,
              bodega: e.bodega,
              cantidad: Decimal.desdeTexto(e.cantidad).toString(),
            })),
        costoSugerido: aProducir && puedeVerCosto && !sinStock ? sugerido(l.idProducto) : null,
      };
    };
    return {
      id: ficha.id,
      ref: ficha.ref,
      estado: ficha.estado,
      puedeProducir: ficha.estado === VALIDADA || ficha.estado === EN_CURSO,
      etiquetaSugerida: etiquetaPorDefecto(ficha.ref),
      codigoSugerido: codigoPorDefecto(this.ordenes.ahora()),
      // Como el selector del clásico: solo bodegas abiertas.
      bodegas: abiertas.map((b) => ({ id: b.id, nombre: b.nombre })),
      aConsumir: ficha.aConsumir.map((l) => linea(l, false)),
      aProducir: ficha.aProducir.map((l) => linea(l, true)),
    };
  }

  // ── Consumir y producir ───────────────────────────────────────────────────────────────────

  /**
   * confirm_consumeorproduce / confirm_consumeandproduceall: por cada cantidad un movimiento de
   * stock (consumo: salida tipo 2, o entrada tipo 3 si la cantidad es negativa; producción:
   * entrada tipo 3 con el costo) y la fila 'consumed' / 'produced' ligada a la línea planeada.
   * Después la orden queda en curso, o producida si se pidió cerrar y todo alcanzó su cantidad.
   * "Consumir y producir todo" es esta misma acción con las cantidades pendientes de cada línea.
   */
  async consumirYProducir(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    puedeFijarCosto: boolean,
  ): Promise<FichaOrdenFabricacion> {
    const e = validar(esquemaProducir, entrada);
    const [config, cfg, ahora] = [
      await this.ordenes.configuracion(),
      await this.configuracion(),
      this.ordenes.ahora(),
    ];
    const opciones: OpcionesProduccion = { ...cfg.opciones, puedeFijarCosto };
    await this.transacciones.ejecutarConBloqueo(candadoOrden(id), async (tx) => {
      const orden = await this.bloquear(tx, id, actor.entity);
      // Mo: solo se consume y produce con la orden validada o en curso.
      if (orden.estado !== VALIDADA && orden.estado !== EN_CURSO) {
        throw new ConflictException({
          error: `La orden ${orden.ref} no está validada ni en curso: no se puede consumir ni producir.`,
        });
      }
      const filas = await this.produccion.lineas(tx, id);
      const { planeadas, registradas } = separar(filas);
      const productos = await this.productosDe(tx, filas, actor.entity);
      let operaciones: OperacionProduccion[];
      try {
        operaciones = planificarOperaciones(
          { consumos: e.consumos, producciones: e.producciones },
          planeadas,
          registradas,
          productos,
          opciones,
        );
      } catch (err) {
        return http(err);
      }
      if (operaciones.length === 0) {
        // Corrige Dolibarr: el clásico con todo en 0 solo cambia el estado a "en curso".
        throw new BadRequestException({ error: 'Indique al menos una cantidad distinta de 0.' });
      }
      const bodegas = [...new Set(operaciones.flatMap((o) => (o.idBodega ? [o.idBodega] : [])))];
      const existentes = await this.produccion.bodegasExistentes(tx, bodegas, actor.entity);
      if (bodegas.some((b) => !existentes.includes(b))) {
        throw new BadRequestException({ error: 'Una de las bodegas no existe.' });
      }
      const antes = await this.repositorio.datosFoto(tx, id);
      const mueven = operaciones.filter((o) => o.moverStock);
      await this.bloquearStock(
        tx,
        mueven.map((o) => o.idProducto),
      );
      const etiqueta = e.etiqueta?.trim() || etiquetaPorDefecto(orden.ref);
      const codigo =
        e.codigo === undefined || e.codigo === null ? codigoPorDefecto(ahora) : e.codigo;
      const posiciones = { consumed: 0, produced: 0 };
      for (const o of operaciones) {
        let idMovimiento: number | null = null;
        if (o.moverStock && o.idBodega !== null) {
          const consumo = o.rol === 'consumed';
          // livraison (consumo, tipo 2) o reception (tipo 3): value = -cantidad / +cantidad.
          const cantidad = consumo ? Decimal.CERO.restar(o.cantidad) : o.cantidad;
          if (cfg.sinNegativos && Decimal.CERO.mayorQue(cantidad)) {
            await this.exigirExistencia(tx, o.idProducto, o.idBodega, cantidad, o.refProducto);
          }
          idMovimiento = await this.movimientos.registrar(tx, {
            idUsuario: actor.id,
            idAlmacen: o.idBodega,
            idProducto: o.idProducto,
            // registrar recibe number: es la única firma que escribe stock; el valor sale de un Decimal de hasta 8 decimales.
            cantidad: Number(cantidad.toString()),
            precio: Number(o.precio.toString()),
            etiqueta,
            codigo: codigo === '' ? null : codigo,
            fecha: ahora,
            origen: { tipo: 'mo', id },
            // Origen 'mo': la causa se deduce del documento (como los 25 movimientos del clásico).
            causa: null,
            tipo: cantidad.mayorQue(Decimal.CERO) ? 3 : 2,
            decimalesPmp: cfg.opciones.decimalesUnitario,
          });
        }
        await this.produccion.insertarRegistrada(tx, {
          idOrden: id,
          rol: o.rol,
          posicion: posiciones[o.rol]++,
          idProducto: o.idProducto,
          idBodega: o.idBodega,
          cantidad: o.cantidad.toString(),
          idLineaPlaneada: o.idLinea,
          idMovimiento,
          idUsuario: actor.id,
          ahora,
        });
      }
      const despuesFilas = await this.produccion.lineas(tx, id);
      const nuevo = separar(despuesFilas);
      const estado = estadoTrasProducir(
        nuevo.planeadas,
        nuevo.registradas,
        e.cerrarAutomaticamente,
        new Set([...productos.values()].filter((p) => !p.inventariable).map((p) => p.id)),
      );
      await this.repositorio.cambiarEstado(tx, id, estado, actor.id);
      // El clásico dispara MRP_MO_PRODUCED también cuando la orden queda en curso.
      await this.ordenes.registrar(
        tx,
        config,
        actor,
        id,
        this.ordenes.datosDe(orden),
        antes,
        'MRP_MO_PRODUCED',
        'produccion',
        ahora,
      );
    });
    return this.ordenes.ficha(actor.entity, id);
  }

  // ── Anular un consumo o producción ────────────────────────────────────────────────────────

  /**
   * Papelera de un consumo o producción registrado (confirm_deleteline con fk_movement + Mo::deleteLine
   * + IntegrosMrpProteccion::revertirProduccion): devuelve el stock con un movimiento contrario
   * (consumo: entrada; producción: SALIDA) a precio 0 (el PMP no cambia) y borra la fila. Sin
   * movimiento (servicios): solo borra la fila. El estado de la orden no cambia (como el clásico).
   */
  async anular(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
  ): Promise<FichaOrdenFabricacion> {
    const [config, cfg, ahora] = [
      await this.ordenes.configuracion(),
      await this.configuracion(),
      this.ordenes.ahora(),
    ];
    await this.transacciones.ejecutarConBloqueo(candadoOrden(id), async (tx) => {
      const orden = await this.bloquear(tx, id, actor.entity);
      const filas = await this.produccion.lineas(tx, id);
      const l = filas.find((f) => f.id === idLinea);
      if (!l) throw new NotFoundException({ error: 'La línea no existe en esta orden.' });
      if (l.rol !== 'consumed' && l.rol !== 'produced') {
        throw new ConflictException({
          error: 'Solo se anula un consumo o una producción ya registrados.',
        });
      }
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.revertir(tx, actor, id, [l], cfg, ahora);
      await this.ordenes.registrar(
        tx,
        config,
        actor,
        id,
        this.ordenes.datosDe(orden),
        antes,
        null,
        'produccion',
        ahora,
      );
    });
    return this.ordenes.ficha(actor.entity, id);
  }

  /**
   * Cancelar la orden devolviendo el stock (Mo::cancel con "anular consumos y producción" del
   * ERP clásico, cancelConsumedAndProducedLines): revierte cada consumo y producción como la
   * papelera, borra esas filas y deja la orden cancelada, todo en una transacción. La cancelación
   * sin devolver el stock sigue en `POST :id/cancelar` (fase 4a).
   */
  async cancelarDevolviendo(actor: UsuarioAutenticado, id: number): Promise<FichaOrdenFabricacion> {
    const [config, cfg, ahora] = [
      await this.ordenes.configuracion(),
      await this.configuracion(),
      this.ordenes.ahora(),
    ];
    await this.transacciones.ejecutarConBloqueo(candadoOrden(id), async (tx) => {
      const orden = await this.bloquear(tx, id, actor.entity);
      if (orden.estado !== VALIDADA && orden.estado !== EN_CURSO) {
        throw new ConflictException({ error: 'Solo se cancela una orden validada o en curso.' });
      }
      const filas = await this.produccion.lineas(tx, id);
      const registradas = filas.filter((f) => f.rol === 'consumed' || f.rol === 'produced');
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.revertir(tx, actor, id, registradas, cfg, ahora);
      await this.repositorio.cambiarEstado(tx, id, CANCELADA, actor.id);
      await this.ordenes.registrar(
        tx,
        config,
        actor,
        id,
        this.ordenes.datosDe(orden),
        antes,
        'MRP_MO_CANCEL',
        'ficha',
        ahora,
      );
    });
    return this.ordenes.ficha(actor.entity, id);
  }

  /**
   * Revierte consumos o producciones registrados y borra sus filas. Primero lee los movimientos,
   * luego bloquea existencias y productos de todos (orden ascendente de id) y solo entonces escribe.
   * La cantidad a revertir es la que movió el movimiento (value, ya redondeada por los triggers de
   * integros), no la de la fila.
   */
  private async revertir(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    id: number,
    filas: LineaProduccionLeida[],
    cfg: ConfiguracionProduccion,
    ahora: string,
  ): Promise<void> {
    const conMovimiento: Array<{ fila: LineaProduccionLeida; movimiento: MovimientoLeido }> = [];
    for (const f of filas) {
      const movimiento = f.idMovimiento
        ? await this.produccion.movimiento(tx, f.idMovimiento)
        : null;
      if (movimiento) conMovimiento.push({ fila: f, movimiento });
    }
    const ids = [...new Set(conMovimiento.map((c) => c.movimiento.idProducto))];
    const productos = new Map(
      (await this.produccion.productos(tx, ids, actor.entity)).map((p) => [p.id, p]),
    );
    for (const { movimiento } of conMovimiento) {
      const p = productos.get(movimiento.idProducto);
      if ((movimiento.lote ?? '') !== '' || (cfg.opciones.moduloLotes && p?.porLotes)) {
        throw new ConflictException({
          error: `${p?.ref ?? movimiento.idProducto} se maneja por lotes o series y la aplicación web aún no los soporta. Anúlelo en el ERP clásico.`,
        });
      }
    }
    await this.bloquearStock(tx, ids);
    for (const { fila, movimiento } of conMovimiento) {
      const ref = productos.get(movimiento.idProducto)?.ref ?? String(movimiento.idProducto);
      const rol = fila.rol === 'consumed' ? 'consumed' : 'produced';
      // Lo que realmente movió el movimiento (value): el consumo salió con signo −, la producción con +.
      const movido = Decimal.desdeTexto(movimiento.cantidad);
      const registrada = rol === 'consumed' ? Decimal.CERO.restar(movido) : movido;
      const reversa = reversaDe(rol, registrada, ref);
      if (!reversa.cantidad.mayorQue(Decimal.CERO) && !Decimal.CERO.mayorQue(reversa.cantidad)) {
        continue;
      }
      if (cfg.sinNegativos && Decimal.CERO.mayorQue(reversa.cantidad)) {
        await this.exigirExistencia(
          tx,
          movimiento.idProducto,
          movimiento.idBodega,
          reversa.cantidad,
          ref,
        );
      }
      await this.movimientos.registrar(tx, {
        idUsuario: actor.id,
        idAlmacen: movimiento.idBodega,
        idProducto: movimiento.idProducto,
        // registrar recibe number (firma sin cambiar); el valor sale de un DECIMAL(24,8) de la base.
        cantidad: Number(reversa.cantidad.toString()),
        precio: 0,
        etiqueta: reversa.etiqueta,
        codigo: reversa.codigo,
        fecha: ahora,
        origen: { tipo: 'mo', id },
        causa: null,
        tipo: reversa.tipo,
        decimalesPmp: cfg.opciones.decimalesUnitario,
      });
    }
    for (const f of filas) await this.produccion.borrarLinea(tx, f.id);
  }

  /**
   * Eliminar una línea planeada de una orden validada o en curso (deleteLine de Mo +
   * IntegrosMrpProteccion 3a): se rechaza si ya tiene consumos o producción (a producir: mensaje de
   * integros; a consumir: el de Mo).
   */
  async eliminarLineaPlaneada(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
  ): Promise<FichaOrdenFabricacion> {
    const [config, ahora] = [await this.ordenes.configuracion(), this.ordenes.ahora()];
    await this.transacciones.ejecutarConBloqueo(candadoOrden(id), async (tx) => {
      const orden = await this.bloquear(tx, id, actor.entity);
      if (orden.estado !== VALIDADA && orden.estado !== EN_CURSO) {
        throw new ConflictException({
          error: 'Solo se eliminan líneas desde la producción en órdenes validadas o en curso.',
        });
      }
      const filas = await this.produccion.lineas(tx, id);
      const l = filas.find((f) => f.id === idLinea);
      if (!l) throw new NotFoundException({ error: 'La línea no existe en esta orden.' });
      if (l.rol !== 'toconsume' && l.rol !== 'toproduce') {
        throw new ConflictException({
          error:
            'No se puede eliminar un consumo o producción registrado: anúlelo con la papelera (devuelve el stock).',
        });
      }
      if (filas.some((f) => f.idLineaPlaneada === idLinea)) {
        throw new ConflictException({
          error:
            l.rol === 'toproduce' ? ERROR_BORRAR_LINEA_PRODUCIDA : ERROR_BORRAR_LINEA_CON_REGISTROS,
        });
      }
      // mo_production.php solo ofrece borrar una línea a producir agregada a mano (origin_type 'free').
      if (l.rol === 'toproduce' && l.origen !== 'free') {
        throw new ConflictException({
          error:
            'La línea a producir que viene de la lista de materiales no se elimina: solo las agregadas a mano.',
        });
      }
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.produccion.borrarLinea(tx, idLinea);
      await this.ordenes.registrar(
        tx,
        config,
        actor,
        id,
        this.ordenes.datosDe(orden),
        antes,
        null,
        'produccion',
        ahora,
      );
    });
    return this.ordenes.ficha(actor.entity, id);
  }

  /**
   * Cerrar (confirm_produced): la orden pasa a producida si ya produjo algo. Evento
   * MRP_MO_PRODUCED como el clásico.
   */
  async cerrar(actor: UsuarioAutenticado, id: number): Promise<FichaOrdenFabricacion> {
    const [config, ahora] = [await this.ordenes.configuracion(), this.ordenes.ahora()];
    await this.transacciones.ejecutarConBloqueo(candadoOrden(id), async (tx) => {
      const orden = await this.bloquear(tx, id, actor.entity);
      if (orden.estado !== VALIDADA && orden.estado !== EN_CURSO) {
        throw new ConflictException({ error: 'Solo se cierra una orden validada o en curso.' });
      }
      const filas = await this.produccion.lineas(tx, id);
      const producido = filas
        .filter((f) => f.rol === 'produced')
        .reduce((s, f) => s.sumar(Decimal.desdeTexto(f.cantidad)), Decimal.CERO);
      if (!producido.mayorQue(Decimal.CERO)) {
        throw new ConflictException({
          error: 'Registre primero la producción: una orden sin producir no se cierra.',
        });
      }
      const antes = await this.repositorio.datosFoto(tx, id);
      await this.repositorio.cambiarEstado(tx, id, PRODUCIDA, actor.id);
      await this.ordenes.registrar(
        tx,
        config,
        actor,
        id,
        this.ordenes.datosDe(orden),
        antes,
        'MRP_MO_PRODUCED',
        'ficha',
        ahora,
      );
    });
    return this.ordenes.ficha(actor.entity, id);
  }

  // ── Auxiliares ────────────────────────────────────────────────────────────────────────────

  /** Fila de la orden bloqueada (FOR UPDATE): todo lo que mueve stock de la orden pasa por aquí. */
  private async bloquear(tx: LegacyTx, id: number, entity: number): Promise<OrdenBloqueada> {
    const orden = await this.repositorio.bloquear(tx, id, entity);
    if (!orden) throw noExiste();
    return orden;
  }

  /**
   * Bloquea el stock de los productos en el orden que usa sp_pos_crear_ticket_v1: primero las
   * existencias (product_stock) de cada producto en orden ascendente de id y después las filas de
   * producto (también ascendentes). `registrar` vuelve a pedir producto y existencias de cada uno,
   * ya bloqueados por esta transacción: no espera ni cambia el orden.
   */
  private async bloquearStock(tx: LegacyTx, idsProductos: number[]): Promise<void> {
    const ids = [...new Set(idsProductos)].sort((a, b) => a - b);
    for (const p of ids) await this.movimientos.existencia(tx, p, 0);
    for (const p of ids) await this.movimientos.bloquearProducto(tx, p);
  }

  /** _create con STOCK_DISALLOW_NEGATIVE_TRANSFER: no se saca más de lo que hay en la bodega. */
  private async exigirExistencia(
    tx: LegacyTx,
    idProducto: number,
    idBodega: number,
    salida: Decimal,
    ref: string,
  ): Promise<void> {
    const hay = Decimal.desdeValorPhp(await this.movimientos.existencia(tx, idProducto, idBodega));
    if (salida.absoluto().mayorQue(hay)) {
      throw new ConflictException({
        error: `En la bodega solo hay ${hay.toString()} de ${ref}: no alcanza para ${salida.absoluto().toString()}.`,
      });
    }
  }

  private async productosDe(
    tx: LegacyTx,
    filas: LineaProduccionLeida[],
    entity: number,
  ): Promise<Map<number, ProductoProduccion>> {
    const leidos = await this.produccion.productos(
      tx,
      [...new Set(filas.map((f) => f.idProducto))],
      entity,
    );
    return new Map(leidos.map((p: ProductoProduccionLeido) => [p.id, p]));
  }

  private async configuracion(): Promise<ConfiguracionProduccion> {
    const v = await this.constantes.valores([
      'MAIN_MODULE_PRODUCTBATCH',
      'PRODUIT_SOUSPRODUITS',
      'STOCK_SUPPORTS_SERVICES',
      'MRP_NEVER_CONSUME_MORE_THAN_EXPECTED',
      'STOCK_CONSUMPTION_FROM_MANUFACTURING_WAREHOUSE',
      'STOCK_DISALLOW_NEGATIVE_TRANSFER',
      'MAIN_MAX_DECIMALS_UNIT',
    ]);
    const activa = (n: string) => {
      const x = (v.get(n) ?? '').trim();
      return x !== '' && x !== '0';
    };
    const dec = v.get('MAIN_MAX_DECIMALS_UNIT');
    const n = dec === undefined ? 5 : Number.parseInt(dec.trim(), 10);
    return {
      opciones: {
        moduloLotes: activa('MAIN_MODULE_PRODUCTBATCH'),
        kitsMueven: activa('PRODUIT_SOUSPRODUITS'),
        serviciosConStock: activa('STOCK_SUPPORTS_SERVICES'),
        nuncaMasDeLoPrevisto: activa('MRP_NEVER_CONSUME_MORE_THAN_EXPECTED'),
        decimalesUnitario: Number.isFinite(n) ? Math.min(Math.max(n, 0), 8) : 0,
      },
      consumirDeBodegaOrden: activa('STOCK_CONSUMPTION_FROM_MANUFACTURING_WAREHOUSE'),
      sinNegativos: activa('STOCK_DISALLOW_NEGATIVE_TRANSFER'),
    };
  }
}

/** Separa las filas de la orden en líneas planeadas y consumos / producciones registrados. */
function separar(filas: LineaProduccionLeida[]): {
  planeadas: LineaPlaneadaProduccion[];
  registradas: LineaRegistradaProduccion[];
} {
  const planeadas: LineaPlaneadaProduccion[] = [];
  const registradas: LineaRegistradaProduccion[] = [];
  for (const f of filas) {
    if (f.rol === 'toconsume' || f.rol === 'toproduce') {
      planeadas.push({
        id: f.id,
        rol: f.rol,
        idProducto: f.idProducto,
        cantidad: f.cantidad,
        sinStock: f.sinStock,
      });
    } else if (f.rol === 'consumed' || f.rol === 'produced') {
      registradas.push({
        id: f.id,
        rol: f.rol,
        idProducto: f.idProducto,
        cantidad: f.cantidad,
        idLineaPlaneada: f.idLineaPlaneada,
        idBodega: f.idBodega,
        idMovimiento: f.idMovimiento,
      });
    }
  }
  return { planeadas, registradas };
}
