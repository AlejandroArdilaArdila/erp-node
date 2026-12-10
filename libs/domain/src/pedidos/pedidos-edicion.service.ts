import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, type LegacyTx } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { DocumentosService } from '@erp/domain/documentos';
import { diferenciasAuditoria, type FotoAuditoria } from '@erp/dolibarr';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { fotoPedido, textoEventoPedido } from './pedido-auditoria.js';
import { PedidoDesdePresupuestoRepositorio } from './pedido-desde-presupuesto.repositorio.js';
import {
  type CabeceraPedidoFacturar,
  type LineaPedidoFacturar,
  type PedidoBloqueado,
  PedidosEdicionRepositorio,
} from './pedidos-edicion.repositorio.js';
import { type PedidoDetalle, PedidosWebRepositorio } from './pedidos-web.repositorio.js';
import type { TienePermisoPedido } from './pedidos-web.service.js';

/** Un número a la vez: el consecutivo de marbre sale de MAX(ref). */
const CANDADO_NUMERACION = 'pedidos-numeracion';

const activa = (v: string | undefined) => !!v && v.trim() !== '' && v.trim() !== '0';

const ESTADOS: Record<number, string> = {
  [-1]: 'anulado',
  0: 'en borrador',
  1: 'validado',
  2: 'en proceso',
  3: 'entregado',
};
const NOMBRE_ESTADO: Record<number, ResultadoPedido['estado']> = {
  [-1]: 'anulado',
  0: 'borrador',
  1: 'validado',
  2: 'enProceso',
  3: 'entregado',
};

export interface ResultadoPedido {
  id: number;
  ref: string;
  estado: 'anulado' | 'borrador' | 'validado' | 'enProceso' | 'entregado';
  facturado: boolean;
}

/** El pedido listo para facturar (bloqueado en la transacción de quien llama). */
export interface PedidoParaFacturar extends CabeceraPedidoFacturar {
  id: number;
  ref: string;
  refCliente: string | null;
  idTercero: number;
  contacto: number | null;
  lineas: LineaPedidoFacturar[];
  /** Foto de auditoría de antes (pestaña «Facturar pedidos»). */
  antes: FotoAuditoria;
}

/** Acciones que la ficha ofrece al usuario según el estado del pedido y sus permisos. */
export interface AccionesPedido {
  validar: boolean;
  aBorrador: boolean;
  cerrar: boolean;
  anular: boolean;
  reabrir: boolean;
  facturado: boolean;
  noFacturado: boolean;
  eliminar: boolean;
  /** «Crear factura» (card.php validarCrearFactura → confirmProducts.php). */
  facturar: boolean;
  /** Los lápices de la cabecera y las notas (commande.creer). */
  editar: boolean;
  /** Agregar, cambiar y quitar productos: borrador sin facturas (commande.creer). */
  lineas: boolean;
}

/**
 * Cambios de estado del pedido de venta como la ficha de integros (custom/integros/src/commande/
 * card.php con CommandeIntegros): validar, volver a borrador, clasificar entregado, anular,
 * reabrir, clasificar facturado / no facturado y eliminar. Cada acción deja el evento de la agenda
 * (ActionsAuto) y la auditoría de integros (pedidos_venta) ligada a él.
 *
 * Sin movimientos de stock: si la empresa descuenta stock al validar el pedido
 * (INTEGROS_STOCK_DECREASE_ON_ORDER / _BOTH) o con STOCK_CALCULATE_ON_VALIDATE_ORDER, estas
 * acciones siguen en Dolibarr y aquí se rechazan.
 */
@Injectable()
export class PedidosEdicionService {
  private readonly logger = new Logger(PedidosEdicionService.name);

  constructor(
    private readonly repositorio: PedidosEdicionRepositorio,
    private readonly fotos: PedidoDesdePresupuestoRepositorio,
    private readonly consulta: PedidosWebRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly documentos: DocumentosService,
    private readonly reloj: Reloj,
  ) {}

  /** Las acciones de la ficha de consulta (PedidoDetalle). */
  async accionesDeFicha(
    actor: UsuarioAutenticado,
    f: PedidoDetalle,
    tiene: TienePermisoPedido,
  ): Promise<AccionesPedido> {
    const estado = { anulado: -1, borrador: 0, validado: 1, en_proceso: 2, entregado: 3 }[f.estado];
    const a = await this.acciones(
      actor,
      { estado, facturado: f.facturado, totalConIva: f.total, lineas: f.lineas.length },
      tiene,
    );
    // Con facturas vinculadas no se elimina ni vuelve a borrador (ver borrar y aBorrador).
    const sinFacturas = f.facturas.length === 0;
    return {
      ...a,
      eliminar: a.eliminar && sinFacturas,
      aBorrador: a.aBorrador && sinFacturas,
      lineas: a.lineas && sinFacturas,
    };
  }

  /** Lo que la ficha puede ofrecer (los botones de la ficha de integros). */
  async acciones(
    actor: UsuarioAutenticado,
    p: { estado: number; facturado: boolean; totalConIva: string; lineas: number },
    tiene: TienePermisoPedido,
  ): Promise<AccionesPedido> {
    const cfg = await this.constantes.valores([
      'MAIN_USE_ADVANCED_PERMS',
      'ORDER_DONT_REOPEN_BILLED',
      'ORDER_DISABLE_CLASSIFY_BILLED_FROM_ORDER',
      'WORKFLOW_BILL_ON_SHIPMENT',
      'MAIN_MODULE_FACTURE',
      'WORKFLOW_DISABLE_CREATE_INVOICE_FROM_ORDER',
    ]);
    const crear = actor.admin || tiene('commande.creer');
    const avanzado = (accion: string) =>
      activa(cfg.get('MAIN_USE_ADVANCED_PERMS'))
        ? actor.admin || tiene(`commande.order_advance.${accion}`)
        : crear;
    const clasificar =
      crear &&
      p.estado >= 1 &&
      !activa(cfg.get('ORDER_DISABLE_CLASSIFY_BILLED_FROM_ORDER')) &&
      !activa(cfg.get('WORKFLOW_BILL_ON_SHIPMENT'));
    return {
      editar: crear,
      lineas: crear && p.estado === 0,
      validar: p.estado === 0 && p.lineas > 0 && avanzado('validate'),
      aBorrador: p.estado === 1 && crear,
      cerrar: (p.estado === 1 || p.estado === 2) && avanzado('close'),
      anular: p.estado === 1 && avanzado('annuler'),
      reabrir:
        (p.estado === 3 || p.estado === -1) &&
        crear &&
        (!p.facturado || !activa(cfg.get('ORDER_DONT_REOPEN_BILLED'))),
      facturado: clasificar && !p.facturado && !p.totalConIva.startsWith('-'),
      noFacturado: clasificar && p.facturado,
      eliminar: actor.admin || tiene('commande.supprimer'),
      facturar:
        p.estado > 0 &&
        !p.facturado &&
        !p.totalConIva.startsWith('-') &&
        activa(cfg.get('MAIN_MODULE_FACTURE')) &&
        (actor.admin || tiene('facture.creer')) &&
        !activa(cfg.get('WORKFLOW_DISABLE_CREATE_INVOICE_FROM_ORDER')),
    };
  }

  /**
   * CommandeIntegros::valid: ref definitiva (marbre), validado, el tercero queda como cliente y la
   * carpeta de documentos (PROV…) toma la ref nueva.
   */
  async validar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoPedido,
  ): Promise<ResultadoPedido> {
    await this.exigirAvanzado(actor, tiene, 'validate', 'validar pedidos');
    const cfg = await this.constantes.valores([
      'COMMANDE_ADDON',
      'MAIN_VERSION_LAST_INSTALL',
      'MAIN_INFO_SOCIETE_COUNTRY',
      'SOCIETE_DISABLE_PROSPECTSCUSTOMERS',
    ]);
    if ((cfg.get('COMMANDE_ADDON') ?? 'mod_commande_marbre') !== 'mod_commande_marbre') {
      throw new ConflictException({
        error:
          'La numeración de pedidos configurada no está disponible aquí: valide el pedido en el ERP clásico.',
      });
    }
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    let refVieja = '';
    const r = await this.transacciones.ejecutarConBloqueo(CANDADO_NUMERACION, async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      if (p.estado !== 0) {
        throw new ConflictException({
          error: `El pedido ${p.ref} ya no está en borrador (${ESTADOS[p.estado] ?? p.estado}).`,
        });
      }
      if ((await this.repositorio.numeroLineas(tx, id)) === 0) {
        throw new ConflictException({
          error: 'El pedido no tiene líneas: agregue al menos una antes de validarlo.',
        });
      }
      await this.sinStockEnPedido(tx, id);
      const antes = await this.foto(tx, id, actor.entity);
      refVieja = p.ref;
      let ref = p.ref;
      if (/^\(?PROV/i.test(p.ref) || !p.ref) {
        const aamm = ahora.slice(2, 4) + ahora.slice(5, 7);
        ref = await this.repositorio.siguienteRef(tx, prefijoMarbre(cfg), aamm, actor.entity);
        if (await this.repositorio.refExiste(tx, ref, actor.entity)) {
          throw new ConflictException({
            error: `La numeración dio ${ref}, que ya existe: revise los pedidos.`,
          });
        }
      }
      await this.repositorio.marcarCliente(
        tx,
        p.idTercero,
        !activa(cfg.get('SOCIETE_DISABLE_PROSPECTSCUSTOMERS')),
      );
      if (!(await this.repositorio.validar(tx, id, ref, actor.id, ahora))) {
        throw new ConflictException({ error: `El pedido ${p.ref} ya no está en borrador.` });
      }
      const idEvento = await this.eventoAgenda(tx, actor, 'ORDER_VALIDATE', {
        etiqueta: `Pedido ${ref} validado`,
        p,
        ahora,
      });
      await this.auditar(tx, actor, { ...p, ref }, antes, ahora, idEvento);
      return this.resultado({ ...p, ref, estado: 1 });
    });
    if (refVieja !== r.ref) await this.renombrarDocumentos(id, refVieja, r.ref, actor.entity);
    return r;
  }

  /**
   * CommandeIntegros::setDraft («Modificar» en la ficha): conserva la ref. No vuelve a borrador
   * un pedido del que ya salieron facturas.
   */
  async aBorrador(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoPedido,
  ): Promise<ResultadoPedido> {
    this.exigir(actor, tiene, 'commande.creer', 'modificar pedidos');
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      if (p.estado !== 1) {
        throw new ConflictException({
          error: `Solo vuelve a borrador un pedido validado; ${p.ref} está ${ESTADOS[p.estado] ?? p.estado}.`,
        });
      }
      const facturas = await this.repositorio.facturasDelPedido(tx, id);
      if (facturas > 0) {
        throw new ConflictException({
          error: `Del pedido ${p.ref} ya salieron ${facturas === 1 ? 'una factura' : `${facturas} facturas`}: no puede volver a borrador.`,
        });
      }
      await this.sinStockEnPedido(tx, id);
      const antes = await this.foto(tx, id, actor.entity);
      if (!(await this.repositorio.aBorrador(tx, id, actor.id))) {
        throw new ConflictException({ error: `El pedido ${p.ref} cambió de estado: recárguelo.` });
      }
      await this.auditar(tx, actor, p, antes, ahora, 0);
      return this.resultado({ ...p, estado: 0 });
    });
  }

  /** Commande::cloture: validado o en proceso → entregado. */
  async cerrar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoPedido,
  ): Promise<ResultadoPedido> {
    await this.exigirAvanzado(actor, tiene, 'close', 'cerrar pedidos');
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      if (p.estado !== 1 && p.estado !== 2) {
        throw new ConflictException({
          error: `Solo se clasifica como entregado un pedido validado o en proceso; ${p.ref} está ${ESTADOS[p.estado] ?? p.estado}.`,
        });
      }
      const antes = await this.foto(tx, id, actor.entity);
      if (!(await this.repositorio.cerrar(tx, id, actor.id, ahora))) {
        throw new ConflictException({ error: `El pedido ${p.ref} cambió de estado: recárguelo.` });
      }
      const idEvento = await this.eventoAgenda(tx, actor, 'ORDER_CLOSE', {
        etiqueta: `Pedido ${p.ref} clasificado entregado`,
        p,
        ahora,
      });
      await this.auditar(tx, actor, p, antes, ahora, idEvento);
      return this.resultado({ ...p, estado: 3 });
    });
  }

  /** Commande::cancel: solo un pedido validado. */
  async anular(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoPedido,
  ): Promise<ResultadoPedido> {
    await this.exigirAvanzado(actor, tiene, 'annuler', 'anular pedidos');
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      if (p.estado !== 1) {
        throw new ConflictException({
          error: `Solo se anula un pedido validado; ${p.ref} está ${ESTADOS[p.estado] ?? p.estado}.`,
        });
      }
      await this.sinStockEnPedido(tx, id);
      const antes = await this.foto(tx, id, actor.entity);
      if (!(await this.repositorio.anular(tx, id, actor.id))) {
        throw new ConflictException({ error: `El pedido ${p.ref} cambió de estado: recárguelo.` });
      }
      const idEvento = await this.eventoAgenda(tx, actor, 'ORDER_CANCEL', {
        etiqueta: `Pedido ${p.ref} cancelado`,
        p,
        ahora,
      });
      await this.auditar(tx, actor, p, antes, ahora, idEvento);
      return this.resultado({ ...p, estado: -1 });
    });
  }

  /** Commande::set_reopen: entregado o anulado → validado (y deja de estar facturado). */
  async reabrir(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoPedido,
  ): Promise<ResultadoPedido> {
    this.exigir(actor, tiene, 'commande.creer', 'reabrir pedidos');
    const cfg = await this.constantes.valores([
      'ORDER_DONT_REOPEN_BILLED',
      'ORDER_REOPEN_TO_DRAFT',
    ]);
    if (activa(cfg.get('ORDER_REOPEN_TO_DRAFT'))) {
      throw new ConflictException({
        error: 'La empresa reabre los pedidos a borrador: reábralo en el ERP clásico.',
      });
    }
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      if (p.estado !== 3 && p.estado !== -1) {
        throw new ConflictException({
          error: `Solo se reabre un pedido entregado o anulado; ${p.ref} está ${ESTADOS[p.estado] ?? p.estado}.`,
        });
      }
      if (p.facturado && activa(cfg.get('ORDER_DONT_REOPEN_BILLED'))) {
        throw new ConflictException({
          error: `El pedido ${p.ref} está facturado y la empresa no reabre pedidos facturados.`,
        });
      }
      const antes = await this.foto(tx, id, actor.entity);
      if (!(await this.repositorio.reabrir(tx, id, actor.id))) {
        throw new ConflictException({ error: `El pedido ${p.ref} cambió de estado: recárguelo.` });
      }
      await this.auditar(tx, actor, p, antes, ahora, 0);
      return this.resultado({ ...p, estado: 1, facturado: false });
    });
  }

  /** Commande::classifyBilled / classifyUnBilled. */
  async clasificarFacturado(
    actor: UsuarioAutenticado,
    id: number,
    facturado: boolean,
    tiene: TienePermisoPedido,
  ): Promise<ResultadoPedido> {
    this.exigir(actor, tiene, 'commande.creer', 'clasificar pedidos');
    const cfg = await this.constantes.valores([
      'ORDER_DISABLE_CLASSIFY_BILLED_FROM_ORDER',
      'WORKFLOW_BILL_ON_SHIPMENT',
    ]);
    if (
      activa(cfg.get('ORDER_DISABLE_CLASSIFY_BILLED_FROM_ORDER')) ||
      activa(cfg.get('WORKFLOW_BILL_ON_SHIPMENT'))
    ) {
      throw new ConflictException({
        error: 'La empresa no clasifica la facturación desde el pedido.',
      });
    }
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      if (p.estado < 1) {
        throw new ConflictException({
          error: `El pedido ${p.ref} está ${ESTADOS[p.estado] ?? p.estado}: no se clasifica su facturación.`,
        });
      }
      if (p.facturado === facturado) {
        throw new ConflictException({
          error: `El pedido ${p.ref} ya está clasificado como ${facturado ? 'facturado' : 'no facturado'}.`,
        });
      }
      const antes = await this.foto(tx, id, actor.entity);
      if (!(await this.repositorio.facturado(tx, id, facturado))) {
        throw new ConflictException({ error: `El pedido ${p.ref} cambió de estado: recárguelo.` });
      }
      const idEvento = facturado
        ? await this.eventoAgenda(tx, actor, 'ORDER_CLASSIFY_BILLED', {
            etiqueta: `Orden ${p.ref} clasificado facturado`,
            p,
            ahora,
          })
        : 0;
      await this.auditar(tx, actor, p, antes, ahora, idEvento);
      return this.resultado({ ...p, facturado });
    });
  }

  /**
   * CommandeIntegros::delete (permiso «Eliminar»). Corrige integros: no elimina un pedido con
   * facturas vinculadas (borraba el vínculo y la factura quedaba sin su pedido); como Dolibarr, no
   * elimina uno con despachos.
   */
  async borrar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoPedido,
  ): Promise<{ ok: true; ref: string }> {
    this.exigir(actor, tiene, 'commande.supprimer', 'eliminar pedidos');
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const ref = await this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      if ((await this.repositorio.facturasVinculadas(tx, id)) > 0) {
        throw new ConflictException({
          error: `El pedido ${p.ref} tiene facturas vinculadas: no se puede eliminar.`,
        });
      }
      if ((await this.repositorio.despachos(tx, id)) > 0) {
        throw new ConflictException({
          error: `El pedido ${p.ref} tiene despachos: no se puede eliminar.`,
        });
      }
      await this.sinStockEnPedido(tx, id);
      const antes = await this.foto(tx, id, actor.entity);
      const idEvento = await this.eventoAgenda(tx, actor, 'ORDER_DELETE', {
        etiqueta: `Registro ${p.ref} eliminado`,
        p,
        ahora,
      });
      if (!(await this.repositorio.borrar(tx, id))) {
        throw new NotFoundException({ error: 'El pedido no existe.' });
      }
      await this.auditar(tx, actor, p, antes, ahora, idEvento, new Map());
      return p.ref;
    });
    try {
      await this.documentos.eliminarCarpeta(
        { modulo: 'commande', id, subcarpeta: ref, tipoObjeto: 'commande' },
        actor.entity,
      );
    } catch (e) {
      this.logger.warn(`No se borró la carpeta de documentos de ${ref}: ${(e as Error).message}`);
    }
    return { ok: true, ref };
  }

  /**
   * card.php validarCrearFactura: el pedido validado, en proceso o entregado, sin clasificar
   * facturado y con total no negativo; condición y modo de pago del pedido o del cliente. Bloquea
   * el pedido en la transacción de quien llama y toma la foto de auditoría de antes.
   */
  async paraFacturar(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<PedidoParaFacturar> {
    const p = await this.bloquear(tx, id, actor.entity);
    if (p.estado <= 0 || p.facturado || Number(p.totalConIva) < 0) {
      throw new ConflictException({
        error: 'Solo se factura un pedido validado que no esté clasificado como facturado.',
      });
    }
    const cfg = await this.constantes.valores([
      'MAIN_MONNAIE',
      'WORKFLOW_DISABLE_CREATE_INVOICE_FROM_ORDER',
      'INTEGROS_VALIDACION_PRECIOS_ORDENES',
    ]);
    if (activa(cfg.get('WORKFLOW_DISABLE_CREATE_INVOICE_FROM_ORDER'))) {
      throw new ConflictException({ error: 'La empresa no crea facturas desde los pedidos.' });
    }
    // Con validación de precios, confirmProducts.php vuelve a tomar los precios del producto o del
    // cliente: eso sigue en Dolibarr.
    if (activa(cfg.get('INTEGROS_VALIDACION_PRECIOS_ORDENES'))) {
      throw new ConflictException({
        error: 'Con validación de precios de las órdenes, facture el pedido desde el ERP clásico.',
      });
    }
    const c = await this.repositorio.cabeceraFacturar(tx, id);
    const monedaEmpresa = (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP';
    if (c.moneda && c.moneda !== monedaEmpresa) {
      throw new ConflictException({
        error: 'El pedido está en otra moneda: factúrelo desde el ERP clásico.',
      });
    }
    const faltan: string[] = [];
    if (c.condicionPago === null) faltan.push("El campo 'Términos de pago' es obligatorio");
    if (c.modoPago === null) faltan.push("El campo 'Método de pago' es obligatorio");
    if (faltan.length > 0) throw new ConflictException({ error: faltan.join(' ') });
    return {
      ...c,
      id: p.id,
      ref: p.ref,
      refCliente: p.refCliente,
      idTercero: p.idTercero,
      contacto: await this.repositorio.contactoCliente(tx, id),
      lineas: await this.repositorio.lineasFacturar(tx, id),
      antes: await this.foto(tx, id, actor.entity),
    };
  }

  /**
   * confirmProducts.php después de crear la factura: el vínculo pedido → factura, las líneas
   * facturadas (status 1 y la factura) y la auditoría del pedido (pestaña «Facturar pedidos»).
   */
  async registrarFactura(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    pedido: PedidoParaFacturar,
    idFactura: number,
    lineas: number[],
    ahora: string,
  ): Promise<void> {
    await this.repositorio.vincularFactura(tx, pedido.id, idFactura);
    await this.repositorio.marcarLineasFacturadas(tx, lineas, idFactura);
    await this.auditar(tx, actor, pedido, pedido.antes, ahora, 0, undefined, {
      nombre: 'Facturar pedidos',
      pagina: '/custom/integros/src/ordenes/venta/confirmProducts.php',
    });
  }

  /** Bloquea el pedido en la transacción de quien llama (404 si no existe). */
  async bloquearEnTx(tx: LegacyTx, id: number, entidad: number): Promise<PedidoBloqueado> {
    return this.bloquear(tx, id, entidad);
  }

  /** Facturas vinculadas al pedido en cualquier sentido. */
  async facturasVinculadasEnTx(tx: LegacyTx, id: number): Promise<number> {
    return this.repositorio.facturasVinculadas(tx, id);
  }

  /** Foto de auditoría del pedido (integrosVentasTabsFoto('pedido')). */
  async fotoEnTx(tx: LegacyTx, id: number, entidad: number): Promise<FotoAuditoria> {
    return this.foto(tx, id, entidad);
  }

  /**
   * Guarda la auditoría de un cambio hecho por otro servicio del dominio (crear o cambiar la
   * cabecera): evento AC_ORDER_MODIFY con el texto de integros y la fila de auditoría.
   */
  async auditarEnTx(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    p: Pick<PedidoBloqueado, 'id' | 'ref' | 'refCliente'>,
    antes: FotoAuditoria,
    ahora: string,
    o: {
      pestana?: { nombre: string; pagina: string };
      nuevo?: boolean;
      idEvento?: number;
      /**
       * Fuera de borrador, el trigger ORDER_MODIFY deja el evento genérico de la agenda
       * («Registro <ref> modificado», con el tercero) y la auditoría se liga a él.
       */
      generico?: { idTercero: number };
    } = {},
  ) {
    await this.auditar(
      tx,
      actor,
      p,
      antes,
      ahora,
      o.idEvento ?? 0,
      undefined,
      o.pestana,
      o.nuevo,
      o.generico,
    );
  }

  /** Evento automático de la agenda (ORDER_CREATE…) si su constante está activa. */
  async eventoAgendaEnTx(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    accion: string,
    e: { etiqueta: string; p: PedidoBloqueado; ahora: string },
  ): Promise<number> {
    return this.eventoAgenda(tx, actor, accion, e);
  }

  /** Pedido visible para el usuario (comercial: solo los de sus clientes). */
  async exigirVisible(actor: UsuarioAutenticado, id: number, tiene: TienePermisoPedido) {
    await this.visible(actor, id, tiene);
  }

  private exigir(
    actor: UsuarioAutenticado,
    tiene: TienePermisoPedido,
    permiso: string,
    accion: string,
  ) {
    if (!actor.admin && !tiene(permiso)) {
      throw new ForbiddenException({ error: `No tiene permiso para ${accion}.` });
    }
  }

  /** Sin permisos avanzados es «Crear»; con ellos, commande.order_advance.<acción>. */
  private async exigirAvanzado(
    actor: UsuarioAutenticado,
    tiene: TienePermisoPedido,
    accion: string,
    texto: string,
  ) {
    const cfg = await this.constantes.valores(['MAIN_USE_ADVANCED_PERMS']);
    this.exigir(
      actor,
      tiene,
      activa(cfg.get('MAIN_USE_ADVANCED_PERMS'))
        ? `commande.order_advance.${accion}`
        : 'commande.creer',
      texto,
    );
  }

  /** El pedido existe y el usuario lo ve (sin societe.client.voir, solo los de sus clientes). */
  private async visible(actor: UsuarioAutenticado, id: number, tiene: TienePermisoPedido) {
    const comercial = actor.admin || tiene('societe.client.voir') ? null : actor.id;
    if (!(await this.consulta.ficha(id, actor.entity, comercial))) {
      throw new NotFoundException({ error: 'El pedido no existe.' });
    }
  }

  private async bloquear(tx: LegacyTx, id: number, entidad: number) {
    const p = await this.repositorio.bloquear(tx, id, entidad);
    if (!p) throw new NotFoundException({ error: 'El pedido no existe.' });
    return p;
  }

  /**
   * Con stock al validar el pedido, validar, volver a borrador, anular y eliminar mueven stock
   * (CommandeIntegros): eso sigue en Dolibarr.
   */
  private async sinStockEnPedido(tx: LegacyTx, id: number) {
    const cfg = await this.constantes.valores([
      'MAIN_MODULE_STOCK',
      'INTEGROS_STOCK_DECREASE_ON_ORDER',
      'INTEGROS_STOCK_DECREASE_ON_BOTH',
      'STOCK_CALCULATE_ON_VALIDATE_ORDER',
      'STOCK_SUPPORTS_SERVICES',
    ]);
    const mueve =
      activa(cfg.get('MAIN_MODULE_STOCK')) &&
      (activa(cfg.get('INTEGROS_STOCK_DECREASE_ON_ORDER')) ||
        activa(cfg.get('INTEGROS_STOCK_DECREASE_ON_BOTH')) ||
        activa(cfg.get('STOCK_CALCULATE_ON_VALIDATE_ORDER')));
    if (!mueve) return;
    if (
      (await this.repositorio.lineasConStock(tx, id, activa(cfg.get('STOCK_SUPPORTS_SERVICES')))) >
      0
    ) {
      throw new ConflictException({
        error:
          'La empresa mueve stock con los pedidos: haga este cambio desde el pedido en el ERP clásico.',
      });
    }
  }

  private async foto(tx: LegacyTx, id: number, entidad: number): Promise<FotoAuditoria> {
    const [defs, cfg] = await Promise.all([
      this.fotos.definicionesExtras(tx, entidad),
      this.constantes.valores(['MAIN_MONNAIE']),
    ]);
    return fotoPedido(
      await this.fotos.datosFoto(tx, id, defs.listas),
      defs,
      (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP',
    );
  }

  /** Evento automático de la agenda (ActionsAuto) si MAIN_AGENDA_ACTIONAUTO_<acción> está activa. */
  private async eventoAgenda(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    accion: string,
    e: { etiqueta: string; p: PedidoBloqueado; ahora: string },
  ): Promise<number> {
    const constante = `MAIN_AGENDA_ACTIONAUTO_${accion}`;
    const v = await this.constantes.valores(['MAIN_MODULE_AGENDA', constante]);
    if (!activa(v.get('MAIN_MODULE_AGENDA')) || !activa(v.get(constante))) return 0;
    return this.repositorio.registrarEvento(tx, {
      codigo: `AC_${accion}`,
      etiqueta: e.etiqueta,
      nota: e.etiqueta,
      idPedido: e.p.id,
      idTercero: e.p.idTercero,
      idUsuario: actor.id,
      entidad: actor.entity,
      ahora: e.ahora,
    });
  }

  /**
   * Motor de auditoría de integros (pedidos_venta): los cambios se ligan al evento de la acción;
   * si la acción no dejó evento, crea el suyo (AC_ORDER_MODIFY, sin tercero).
   */
  private async auditar(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    p: Pick<PedidoBloqueado, 'id' | 'ref' | 'refCliente'>,
    antes: FotoAuditoria,
    ahora: string,
    idEventoAccion: number,
    despuesDado?: FotoAuditoria,
    pestana?: { nombre: string; pagina: string },
    nuevo = false,
    generico?: { idTercero: number },
  ) {
    const despues = despuesDado ?? (await this.foto(tx, p.id, actor.entity));
    const cambios = diferenciasAuditoria(antes, despues);
    if (cambios.length === 0) return;
    let idEvento = idEventoAccion;
    if (!idEvento) {
      const cfg = await this.constantes.valores([
        'MAIN_MODULE_AGENDA',
        'MAIN_AGENDA_ACTIONAUTO_ORDER_MODIFY',
      ]);
      if (
        activa(cfg.get('MAIN_MODULE_AGENDA')) &&
        activa(cfg.get('MAIN_AGENDA_ACTIONAUTO_ORDER_MODIFY')) &&
        generico
      ) {
        const ref = despues.get('ref')?.valor ?? p.ref;
        idEvento = await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_ORDER_MODIFY',
          etiqueta: `Registro ${ref} modificado`,
          nota: `Registro ${ref} modificado`,
          idPedido: p.id,
          idTercero: generico.idTercero,
          idUsuario: actor.id,
          entidad: actor.entity,
          ahora,
        });
      } else if (
        activa(cfg.get('MAIN_MODULE_AGENDA')) &&
        activa(cfg.get('MAIN_AGENDA_ACTIONAUTO_ORDER_MODIFY'))
      ) {
        const { etiqueta, nota } = textoEventoPedido(
          { ref: despues.get('ref')?.valor ?? p.ref, refCliente: p.refCliente },
          cambios,
          nuevo,
          pestana?.nombre,
        );
        idEvento = await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_ORDER_MODIFY',
          etiqueta,
          nota,
          idPedido: p.id,
          idTercero: null,
          idUsuario: actor.id,
          entidad: actor.entity,
          ahora,
        });
      }
    }
    await this.fotos.registrarAuditoria(tx, {
      idPedido: p.id,
      idEvento,
      idUsuario: actor.id,
      ahora,
      cambios: JSON.stringify(cambios),
      pagina: pestana?.pagina,
    });
  }

  private resultado(
    p: Pick<PedidoBloqueado, 'id' | 'ref' | 'estado' | 'facturado'>,
  ): ResultadoPedido {
    return {
      id: p.id,
      ref: p.ref,
      estado: NOMBRE_ESTADO[p.estado] ?? 'validado',
      facturado: p.facturado,
    };
  }

  private async renombrarDocumentos(
    id: number,
    refVieja: string,
    refNueva: string,
    entidad: number,
  ) {
    try {
      await this.documentos.renombrarCarpeta(
        { modulo: 'commande', id, subcarpeta: refVieja, tipoObjeto: 'commande' },
        refNueva,
        entidad,
      );
    } catch (e) {
      this.logger.warn(
        `No se renombró la carpeta de documentos ${refVieja} → ${refNueva}: ${(e as Error).message}`,
      );
    }
  }
}

/**
 * mod_commande_marbre: 'SO' (Sale Order) desde Dolibarr 16 fuera de Francia; si no, 'CO'.
 * MAIN_INFO_SOCIETE_COUNTRY es "id:código:nombre".
 */
export function prefijoMarbre(cfg: Map<string, string>): string {
  const version = Number.parseFloat(cfg.get('MAIN_VERSION_LAST_INSTALL') ?? '');
  const pais = (cfg.get('MAIN_INFO_SOCIETE_COUNTRY') ?? '').split(':')[1] ?? '';
  return version >= 16 && pais !== 'FR' ? 'SO' : 'CO';
}
