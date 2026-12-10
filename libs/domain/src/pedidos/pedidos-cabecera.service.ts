import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { TransaccionesLegado, type LegacyTx } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { PedidoDesdePresupuestoRepositorio } from './pedido-desde-presupuesto.repositorio.js';
import {
  type CampoCabeceraPedido,
  type DiccionarioPedido,
  PedidosCabeceraRepositorio,
} from './pedidos-cabecera.repositorio.js';
import { PedidosEdicionService, type ResultadoPedido } from './pedidos-edicion.service.js';
import type { TienePermisoPedido } from './pedidos-web.service.js';

const activa = (v: string | undefined) => !!v && v.trim() !== '' && v.trim() !== '0';

const textoOpcional = (max: number, nombre: string) =>
  z
    .string()
    .trim()
    .max(max, `${nombre}: máximo ${max} caracteres`)
    .nullish()
    .transform((v) => (v ? v : null));
const esFecha = (v: string) => !Number.isNaN(Date.parse(`${v.slice(0, 10)}T12:00:00Z`));
const fecha = (nombre: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${nombre}: fecha inválida`)
    .refine(esFecha, `${nombre}: fecha inválida`);
/** Fecha de entrega: día, o día y hora (AAAA-MM-DD HH:MM). */
const fechaHora = (nombre: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}( ([01]\d|2[0-3]):[0-5]\d)?$/, `${nombre}: fecha inválida`)
    .refine(esFecha, `${nombre}: fecha inválida`);
const idOpcional = z
  .number()
  .int()
  .positive()
  .nullish()
  .transform((v) => v ?? null);

const esquemaCrear = z
  .object({
    idCliente: z.number({ error: 'Elija el cliente' }).int().positive(),
    fecha: fecha('Fecha'),
    refCliente: textoOpcional(255, 'Ref. del cliente'),
    idContacto: idOpcional,
    entrega: fechaHora('Fecha de entrega').nullish(),
    disponibilidad: idOpcional,
    origen: idOpcional,
    condicionPago: idOpcional,
    modoPago: idOpcional,
    notaPublica: textoOpcional(65000, 'Nota pública'),
    notaPrivada: textoOpcional(65000, 'Nota privada'),
    extras: z.record(z.string(), z.string().max(255).nullable()).optional(),
  })
  .strict();

const esquemaCabecera = z
  .object({
    fecha: fecha('Fecha'),
    entrega: fechaHora('Fecha de entrega').nullable(),
    refCliente: textoOpcional(255, 'Ref. del cliente'),
    disponibilidad: idOpcional,
    origen: idOpcional,
    condicionPago: idOpcional,
    modoPago: idOpcional,
    notaPublica: textoOpcional(65000, 'Nota pública'),
    notaPrivada: textoOpcional(65000, 'Nota privada'),
  })
  .partial()
  .strict();

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues.map((i) => i.message).join('. ') });
  }
  return r.data;
}

/** dol_mktime con hora: 'AAAA-MM-DD' → medianoche; 'AAAA-MM-DD HH:MM' → esa hora. */
const entregaSql = (v: string | null | undefined) =>
  !v ? null : v.length > 10 ? `${v}:00` : `${v} 00:00:00`;

const NOMBRES: Record<DiccionarioPedido, string> = {
  condicion: 'La condición de pago',
  modo: 'El modo de pago',
  disponibilidad: 'El tiempo de entrega',
  origen: 'El origen',
};

/**
 * Crear un pedido de venta (borrador) y cambiar su cabecera desde la web, como la ficha de
 * integros (custom/integros/src/commande/card.php): action=add sin origen (Commande::create más
 * el contacto del cliente) y los lápices setdate, setdate_livraison, setavailability,
 * setdemandreason, setconditions, setmode, setref_client, y las notas (commande/note.php). Cada
 * cambio deja la auditoría de integros (pedidos_venta) con su evento.
 *
 * Corrige integros: valida que el cliente, el contacto y cada opción existan y estén activos (la
 * ficha guardaba lo que llegara), y un comercial sin «ver todos los clientes» solo crea pedidos
 * de sus clientes.
 */
@Injectable()
export class PedidosCabeceraService {
  constructor(
    private readonly repositorio: PedidosCabeceraRepositorio,
    private readonly creacion: PedidoDesdePresupuestoRepositorio,
    private readonly edicion: PedidosEdicionService,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  /** Las listas del formulario y los campos adicionales que se piden al crear. */
  async opciones(actor: UsuarioAutenticado, tiene: TienePermisoPedido) {
    this.exigirCrear(actor, tiene, 'crear pedidos');
    const [listas, extras] = await Promise.all([
      this.repositorio.opciones(),
      this.repositorio.extrasDeCreacion(actor.entity),
    ]);
    return { ...listas, extras };
  }

  async buscarClientes(actor: UsuarioAutenticado, q: unknown, tiene: TienePermisoPedido) {
    this.exigirCrear(actor, tiene, 'crear pedidos');
    const texto = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    if (texto.length < 2) return [];
    return this.repositorio.buscarClientes(texto, actor.entity, this.comercial(actor, tiene));
  }

  async contactos(actor: UsuarioAutenticado, idCliente: number, tiene: TienePermisoPedido) {
    this.exigirCrear(actor, tiene, 'crear pedidos');
    return this.repositorio.contactos(idCliente, actor.entity);
  }

  /** card.php action=add (sin origen): el pedido en borrador, (PROV<id>). */
  async crear(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoPedido,
  ): Promise<ResultadoPedido> {
    this.exigirCrear(actor, tiene, 'crear pedidos');
    const e = validar(esquemaCrear, entrada);
    const cfg = await this.constantes.valores([
      'MAIN_MODULE_PRECIOS',
      'PRECIOS_VENTA_POR_ALMACEN',
      'COMMANDE_ADDON_PDF',
      'MAIN_MONNAIE',
    ]);
    if (activa(cfg.get('MAIN_MODULE_PRECIOS')) && activa(cfg.get('PRECIOS_VENTA_POR_ALMACEN'))) {
      throw new ConflictException({
        error: 'La empresa vende con precios por almacén: cree el pedido en el ERP actual.',
      });
    }
    const definiciones = await this.repositorio.extrasDeCreacion(actor.entity);
    const extras: Record<string, string | null> = {};
    for (const d of definiciones) {
      const v = e.extras && d.nombre in e.extras ? (e.extras[d.nombre] ?? null) : d.porDefecto;
      if (v !== null && v !== '' && !d.opciones.some((o) => o.valor === v)) {
        throw new BadRequestException({ error: `${d.etiqueta}: opción inválida.` });
      }
      extras[d.nombre] = v === '' ? null : v;
    }
    const desconocidos = Object.keys(e.extras ?? {}).filter(
      (k) => !definiciones.some((d) => d.nombre === k),
    );
    if (desconocidos.length > 0) {
      throw new BadRequestException({
        error: `Campos adicionales desconocidos: ${desconocidos.join(', ')}.`,
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const cliente = await this.repositorio.cliente(
        tx,
        e.idCliente,
        actor.entity,
        this.comercial(actor, tiene),
      );
      if (!cliente) {
        throw new BadRequestException({
          error: 'El cliente no existe, no está activo o no es un cliente.',
        });
      }
      if (
        e.idContacto &&
        !(await this.repositorio.contactoDelCliente(tx, e.idContacto, cliente.id))
      ) {
        throw new BadRequestException({ error: 'El contacto no es del cliente.' });
      }
      await this.exigirOpciones(tx, e);
      const id = await this.creacion.crearCabecera(tx, {
        entidad: actor.entity,
        idTercero: cliente.id,
        idUsuario: actor.id,
        ahora,
        fecha: e.fecha,
        modeloPdf: (cfg.get('COMMANDE_ADDON_PDF') ?? '').trim(),
        idProyecto: null,
        refCliente: e.refCliente,
        notaPrivada: e.notaPrivada ?? '',
        notaPublica: e.notaPublica ?? '',
        condicionPago: e.condicionPago,
        anticipo: null,
        modoPago: e.modoPago,
        cuenta: null,
        disponibilidad: e.disponibilidad,
        origen: e.origen,
        entrega: entregaSql(e.entrega),
        direccionEntrega: null,
        metodoEnvio: null,
        almacen: null,
        incoterms: 0,
        lugarIncoterms: '',
        moneda: (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP',
      });
      const ref = await this.creacion.cerrarCabecera(tx, id, actor.id);
      // insertExtraFields: sin campos que pedir no hay fila (array_options vacío).
      if (definiciones.length > 0) await this.creacion.crearExtras(tx, id, extras);
      if (e.idContacto) {
        await this.repositorio.agregarContactoCliente(tx, id, e.idContacto, ahora);
      }
      const p = {
        id,
        ref,
        refCliente: e.refCliente,
        estado: 0,
        facturado: false,
        idTercero: cliente.id,
        totalConIva: '0',
      };
      const idEvento = await this.edicion.eventoAgendaEnTx(tx, actor, 'ORDER_CREATE', {
        etiqueta: `Pedido ${ref} creado`,
        p,
        ahora,
      });
      await this.edicion.auditarEnTx(tx, actor, p, new Map(), ahora, { nuevo: true, idEvento });
      return { id, ref, estado: 'borrador', facturado: false };
    });
  }

  /**
   * Los lápices de la ficha. La fecha solo en borrador (set_date); el tiempo de entrega, el
   * origen y las condiciones y modo de pago, no en un pedido anulado (Commande exige estado ≥ 0);
   * la entrega, la ref. del cliente y las notas, siempre.
   */
  async editarCabecera(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoPedido,
  ): Promise<ResultadoPedido> {
    this.exigirCrear(actor, tiene, 'modificar pedidos');
    const e = validar(esquemaCabecera, entrada);
    await this.edicion.exigirVisible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.edicion.bloquearEnTx(tx, id, actor.entity);
      if (e.fecha !== undefined && p.estado !== 0) {
        throw new ConflictException({
          error: `La fecha solo se cambia en borrador; ${p.ref} ya no lo está.`,
        });
      }
      const noAnulado = (['disponibilidad', 'origen', 'condicionPago', 'modoPago'] as const).filter(
        (k) => k in e,
      );
      if (p.estado < 0 && noAnulado.length > 0) {
        throw new ConflictException({
          error: `El pedido ${p.ref} está anulado: solo se cambian la entrega, la ref. del cliente y las notas.`,
        });
      }
      await this.exigirOpciones(tx, e);
      const cambios: Array<[CampoCabeceraPedido, string | number | null]> = [];
      if (e.fecha !== undefined) cambios.push(['date_commande', e.fecha]);
      if (e.entrega !== undefined) cambios.push(['date_livraison', entregaSql(e.entrega)]);
      // availability / demand_reason / setPaymentTerms / setPaymentMethods: vacío es 0
      if ('disponibilidad' in e) cambios.push(['fk_availability', e.disponibilidad ?? 0]);
      if ('origen' in e) cambios.push(['fk_input_reason', e.origen ?? 0]);
      if ('condicionPago' in e) cambios.push(['fk_cond_reglement', e.condicionPago ?? 0]);
      if ('modoPago' in e) cambios.push(['fk_mode_reglement', e.modoPago ?? 0]);
      if ('refCliente' in e) cambios.push(['ref_client', e.refCliente ?? null]);
      let refCliente = p.refCliente;
      if (cambios.length > 0) {
        const antes = await this.edicion.fotoEnTx(tx, id, actor.entity);
        for (const [campo, valor] of cambios) {
          await this.repositorio.cambiarCampo(tx, id, campo, valor);
        }
        if ('refCliente' in e) refCliente = e.refCliente ?? null;
        // setPaymentTerms no dispara ORDER_MODIFY: solo la condición no deja el evento genérico.
        const dispara = cambios.some(([campo]) => campo !== 'fk_cond_reglement');
        await this.edicion.auditarEnTx(tx, actor, { ...p, refCliente }, antes, ahora, {
          generico: p.estado !== 0 && dispara ? { idTercero: p.idTercero } : undefined,
        });
      }
      if ('notaPublica' in e || 'notaPrivada' in e) {
        const antes = await this.edicion.fotoEnTx(tx, id, actor.entity);
        if ('notaPublica' in e) {
          await this.repositorio.cambiarNota(
            tx,
            id,
            'note_public',
            e.notaPublica ?? null,
            actor.id,
          );
        }
        if ('notaPrivada' in e) {
          await this.repositorio.cambiarNota(
            tx,
            id,
            'note_private',
            e.notaPrivada ?? null,
            actor.id,
          );
        }
        await this.edicion.auditarEnTx(tx, actor, { ...p, refCliente }, antes, ahora, {
          pestana: { nombre: 'Notas', pagina: '/commande/note.php' },
          generico: p.estado !== 0 ? { idTercero: p.idTercero } : undefined,
        });
      }
      return {
        id: p.id,
        ref: p.ref,
        estado: (
          { [-1]: 'anulado', 0: 'borrador', 1: 'validado', 2: 'enProceso', 3: 'entregado' } as const
        )[p.estado as -1 | 0 | 1 | 2 | 3],
        facturado: p.facturado,
      };
    });
  }

  private async exigirOpciones(
    tx: LegacyTx,
    e: {
      disponibilidad?: number | null;
      origen?: number | null;
      condicionPago?: number | null;
      modoPago?: number | null;
    },
  ) {
    const pares: Array<[DiccionarioPedido, number | null | undefined]> = [
      ['condicion', e.condicionPago],
      ['modo', e.modoPago],
      ['disponibilidad', e.disponibilidad],
      ['origen', e.origen],
    ];
    for (const [d, id] of pares) {
      if (id && !(await this.repositorio.opcionActiva(tx, d, id))) {
        throw new BadRequestException({ error: `${NOMBRES[d]} no existe o no está activo.` });
      }
    }
  }

  private exigirCrear(actor: UsuarioAutenticado, tiene: TienePermisoPedido, accion: string) {
    if (!actor.admin && !tiene('commande.creer')) {
      throw new ForbiddenException({ error: `No tiene permiso para ${accion}.` });
    }
  }

  /** Sin «ver todos los clientes», solo los clientes del comercial. */
  private comercial(actor: UsuarioAutenticado, tiene: TienePermisoPedido) {
    return actor.admin || tiene('societe.client.voir') ? null : actor.id;
  }
}
