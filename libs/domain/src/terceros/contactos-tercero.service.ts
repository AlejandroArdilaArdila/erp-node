import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type ContactoFicha,
  ContactosTerceroRepositorio,
  type DatosContacto,
  ETIQUETAS_CONTACTO,
} from './contactos-tercero.repositorio.js';
import { FichaTerceroRepositorio } from './ficha-tercero.repositorio.js';

/** Tratamientos en español (Dolibarr los traduce; su archivo es_ES tiene errores). */
const TRATAMIENTOS: Record<string, string> = {
  MR: 'Señor',
  MME: 'Señora',
  MLE: 'Señorita',
  MTRE: 'Maestro(a)',
  DR: 'Doctor(a)',
};

/** Roles de contacto externo en español (TypeContact_<elemento>_external_<código>). */
const ROLES: Record<string, string> = {
  propal_CUSTOMER: 'Seguimiento de cotizaciones',
  propal_BILLING: 'Facturación de cotizaciones',
  propal_SHIPPING: 'Envíos de cotizaciones',
  commande_CUSTOMER: 'Seguimiento de pedidos',
  commande_BILLING: 'Facturación de pedidos',
  commande_SHIPPING: 'Entrega de pedidos',
  facture_BILLING: 'Facturación',
  facture_SHIPPING: 'Entregas de facturas',
  supplier_proposal_CUSTOMER: 'Cotizaciones del proveedor',
  supplier_proposal_BILLING: 'Facturación del proveedor (cotizaciones)',
  supplier_proposal_SHIPPING: 'Entregas del proveedor (cotizaciones)',
  order_supplier_CUSTOMER: 'Seguimiento de órdenes de compra',
  order_supplier_BILLING: 'Facturación de órdenes de compra',
  order_supplier_SHIPPING: 'Entrega de órdenes de compra',
  invoice_supplier_BILLING: 'Facturación del proveedor',
  invoice_supplier_SHIPPING: 'Entregas del proveedor',
};

export interface CatalogosContacto {
  tratamientos: Array<{ codigo: string; texto: string }>;
  roles: Array<{ id: number; grupo: string; texto: string }>;
}

const GRUPOS: Record<string, string> = {
  propal: 'Cotizaciones',
  commande: 'Pedidos',
  facture: 'Facturas',
  supplier_proposal: 'Cotizaciones de proveedor',
  order_supplier: 'Órdenes de compra',
  invoice_supplier: 'Facturas de proveedor',
};

export interface EliminableContacto {
  eliminable: boolean;
  motivos: string[];
}

const opcional = (max: number, etiqueta: string) =>
  z
    .string()
    .trim()
    .max(max, `${etiqueta}: máximo ${max} caracteres`)
    .nullish()
    .transform((v) => (v ? v : null));

// Los límites son los de las columnas de llx_socpeople (la ficha de integros dejaba escribir más
// y el guardado fallaba en modo estricto).
const esquema = z
  .object({
    nombre: opcional(50, 'Nombre'),
    apellido: z
      .string()
      .trim()
      .min(1, 'El apellido es obligatorio')
      .max(50, 'Apellido: máximo 50 caracteres'),
    tratamiento: opcional(6, 'Tratamiento'),
    cargo: opcional(255, 'Cargo'),
    direccion: opcional(255, 'Dirección'),
    codigoPostal: opcional(25, 'Código postal'),
    ciudad: opcional(255, 'Ciudad'),
    idPais: z
      .number()
      .int()
      .positive()
      .nullish()
      .transform((v) => v ?? null),
    idDepartamento: z
      .number()
      .int()
      .positive()
      .nullish()
      .transform((v) => v ?? null),
    telefono: opcional(30, 'Teléfono'),
    telefonoPersonal: opcional(30, 'Teléfono personal'),
    movil: opcional(30, 'Móvil'),
    fax: opcional(30, 'Fax'),
    correo: opcional(255, 'Correo').refine(
      (v) => v === null || z.email().safeParse(v).success,
      'Correo inválido',
    ),
    cumpleanos: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de cumpleaños inválida')
      .nullish()
      .transform((v) => v ?? null),
    privado: z.boolean().default(false),
    notaPublica: opcional(65_000, 'Nota pública'),
    notaPrivada: opcional(65_000, 'Nota privada'),
    roles: z
      .array(z.number().int().positive())
      .default([])
      .transform((l) => [...new Set(l)].sort((a, b) => a - b)),
    sincronizarEcommerce: z.boolean().default(false),
  })
  .strict();

function validar(entrada: unknown): DatosContacto {
  const r = esquema.safeParse(entrada);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
  }
  return r.data;
}

const nombreContacto = (d: Pick<DatosContacto, 'nombre' | 'apellido'>) =>
  [d.nombre, d.apellido].filter(Boolean).join(' ');

/**
 * Pestaña Contactos del tercero (societe/contact.php y custom/integros/contact/card.php): listar,
 * crear, editar, activar/desactivar y eliminar contactos, con sus roles ("contacto por defecto
 * para…"). Mismos efectos que Contact::create/update/delete y sus triggers: evento AC_CONTACT_*,
 * detalle de cambios de la auditoría de integros y cola de la tienda en línea (integrosecommerce).
 * Permisos de Dolibarr: societe.contact.lire / creer / supprimer (los exige el controlador).
 *
 * Corrige la ficha de integros (ver docs/pendientes-equipo.md):
 *  - eliminar solo si el contacto no está en documentos, facturas, agenda ni usuarios (Dolibarr lo
 *    sacaba en silencio de los documentos y dejaba referencias huérfanas); si no, desactivar;
 *  - el evento de modificación lleva el nombre (salía "Contacto  modificado");
 *  - "Sincronizar a e-commerce" se puede marcar al crear; no se llama a PrestaShop (apagado);
 *  - límites de los campos iguales a los de la base; el alias ya no es obligatorio;
 *  - un administrador sí ve los contactos privados de otros.
 */
@Injectable()
export class ContactosTerceroService {
  constructor(
    private readonly repositorio: ContactosTerceroRepositorio,
    private readonly terceros: FichaTerceroRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  async catalogos(): Promise<CatalogosContacto> {
    const c = await this.repositorio.catalogos();
    return {
      tratamientos: c.tratamientos.map((x) => ({
        codigo: x.codigo,
        texto: TRATAMIENTOS[x.codigo] ?? x.texto,
      })),
      roles: c.roles.map((r) => ({
        id: r.id,
        grupo: GRUPOS[r.elemento] ?? r.elemento,
        texto: ROLES[`${r.elemento}_${r.codigo}`] ?? r.texto,
      })),
    };
  }

  async listar(actor: UsuarioAutenticado, idTercero: number): Promise<ContactoFicha[]> {
    await this.exigirTercero(actor, idTercero);
    return this.repositorio.deTercero(idTercero, actor.admin ? null : actor.id, actor.entity);
  }

  async crear(
    actor: UsuarioAutenticado,
    idTercero: number,
    entrada: unknown,
  ): Promise<ContactoFicha> {
    await this.exigirTercero(actor, idTercero);
    const datos = await this.normalizar(validar(entrada));
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agendaActiva();
    const id = await this.transacciones.ejecutar(async (tx) => {
      const nuevo = await this.repositorio.crear(
        tx,
        idTercero,
        datos,
        actor.entity,
        actor.id,
        ahora,
      );
      await this.repositorio.guardarExtras(tx, nuevo, datos.sincronizarEcommerce);
      await this.repositorio.guardarRoles(tx, nuevo, idTercero, datos.roles, actor.entity, ahora);
      if (datos.sincronizarEcommerce) await this.repositorio.marcarEcommerce(tx, nuevo);
      if (agenda.has('CREATE')) {
        await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_CONTACT_CREATE',
          titulo: `Contacto ${nombreContacto(datos)} creado`,
          nota: `Contacto ${nombreContacto(datos)} creado desde la aplicación web.`,
          idContacto: nuevo,
          idTercero,
          idAutor: actor.id,
          ahora,
          entity: actor.entity,
        });
      }
      return nuevo;
    });
    return this.ficha(actor, idTercero, id);
  }

  async actualizar(
    actor: UsuarioAutenticado,
    idTercero: number,
    id: number,
    entrada: unknown,
  ): Promise<ContactoFicha> {
    const datos = await this.normalizar(validar(entrada));
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agendaActiva();
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.visible(actor, idTercero, id, tx);
      const cambios = diferencias(antes, datos);
      if (cambios.length === 0) return;
      await this.repositorio.actualizar(tx, id, datos, actor.id);
      await this.repositorio.guardarExtras(tx, id, datos.sincronizarEcommerce);
      if (antes.roles.join(',') !== datos.roles.join(',')) {
        await this.repositorio.guardarRoles(tx, id, idTercero, datos.roles, actor.entity, ahora);
      }
      if (datos.sincronizarEcommerce || (await this.repositorio.enEcommerce(tx, id))) {
        await this.repositorio.marcarEcommerce(tx, id);
      }
      const idEvento = agenda.has('MODIFY')
        ? await this.repositorio.registrarEvento(tx, {
            codigo: 'AC_CONTACT_MODIFY',
            titulo: `Contacto ${nombreContacto(datos)} modificado`,
            nota: [
              `Contacto ${nombreContacto(datos)}`,
              'Pestaña: Contactos (aplicación web)',
              ...cambios.map(
                (c) => `${c.etiqueta}: ${c.antes || '(vacío)'} -> ${c.despues || '(vacío)'}`,
              ),
            ].join('\n'),
            idContacto: id,
            idTercero,
            idAutor: actor.id,
            ahora,
            entity: actor.entity,
          })
        : null;
      await this.repositorio.registrarCambios(tx, {
        idTercero,
        idEvento,
        idAutor: actor.id,
        ahora,
        cambios: cambios.map((c) => ({
          ...c,
          campo: `contacto_${id}_${c.campo}`,
          etiqueta: `${nombreContacto(datos)}: ${c.etiqueta}`,
        })),
      });
    });
    return this.ficha(actor, idTercero, id);
  }

  async cambiarEstado(
    actor: UsuarioAutenticado,
    idTercero: number,
    id: number,
    entrada: unknown,
  ): Promise<ContactoFicha> {
    const r = z.object({ activo: z.boolean() }).strict().safeParse(entrada);
    if (!r.success) throw new BadRequestException({ error: 'Dato inválido (activo).' });
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.visible(actor, idTercero, id, tx);
      if (antes.activo === r.data.activo) return;
      await this.repositorio.cambiarEstado(tx, id, r.data.activo, actor.id);
      // CONTACT_ENABLEDISABLE no tiene evento de agenda en Dolibarr: queda en la auditoría.
      await this.repositorio.registrarCambios(tx, {
        idTercero,
        idEvento: null,
        idAutor: actor.id,
        ahora,
        cambios: [
          {
            campo: `contacto_${id}_activo`,
            etiqueta: `${nombreContacto(antes)}: Estado`,
            antes: antes.activo ? 'Activo' : 'Inactivo',
            despues: r.data.activo ? 'Activo' : 'Inactivo',
          },
        ],
      });
    });
    return this.ficha(actor, idTercero, id);
  }

  async eliminable(
    actor: UsuarioAutenticado,
    idTercero: number,
    id: number,
  ): Promise<EliminableContacto> {
    await this.visible(actor, idTercero, id);
    const u = await this.repositorio.usos(this.repositorio.ejecutorLectura(), id);
    const motivos = [
      u.documentos > 0 ? `es contacto de ${u.documentos} documento(s)` : '',
      u.facturasContacto > 0 ? `está en ${u.facturasContacto} factura(s)` : '',
      u.eventos > 0 ? `tiene ${u.eventos} evento(s) en la agenda` : '',
      u.usuarios > 0 ? 'tiene un usuario del ERP vinculado' : '',
    ].filter(Boolean);
    return { eliminable: motivos.length === 0, motivos };
  }

  async eliminar(actor: UsuarioAutenticado, idTercero: number, id: number): Promise<void> {
    const { eliminable, motivos } = await this.eliminable(actor, idTercero, id);
    if (!eliminable) {
      throw new ConflictException({
        error: `No se puede eliminar: ${motivos.join(', ')}. Desactívelo en su lugar.`,
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agendaActiva();
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.visible(actor, idTercero, id, tx);
      await this.repositorio.eliminar(tx, id);
      if (agenda.has('DELETE')) {
        await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_CONTACT_DELETE',
          titulo: `Contacto ${nombreContacto(antes)} eliminado`,
          nota: `Contacto ${nombreContacto(antes)} (id ${id}) eliminado desde la aplicación web.`,
          idContacto: null,
          idTercero,
          idAutor: actor.id,
          ahora,
          entity: actor.entity,
        });
      }
    });
  }

  // ── Reglas ───────────────────────────────────────────────────────────────────────────────

  private async ficha(actor: UsuarioAutenticado, idTercero: number, id: number) {
    return this.visible(actor, idTercero, id);
  }

  /** El contacto existe, es de ese tercero y el usuario lo puede ver (privados: su creador). */
  private async visible(
    actor: UsuarioAutenticado,
    idTercero: number,
    id: number,
    ej = this.repositorio.ejecutorLectura(),
  ): Promise<ContactoFicha> {
    const c = await this.repositorio.ficha(ej, id, actor.entity);
    if (
      !c ||
      c.idTercero !== idTercero ||
      (c.privado && !actor.admin && c.idCreadoPor !== actor.id)
    ) {
      throw new NotFoundException({ error: 'El contacto no existe.' });
    }
    return c;
  }

  private async exigirTercero(actor: UsuarioAutenticado, idTercero: number): Promise<void> {
    const t = await this.terceros.ficha(this.terceros.ejecutorLectura(), idTercero, actor.entity);
    if (!t) throw new NotFoundException({ error: 'El tercero no existe.' });
  }

  private async normalizar(d: DatosContacto): Promise<DatosContacto> {
    const ej = this.repositorio.ejecutorLectura();
    if (d.tratamiento && !(await this.repositorio.tratamientoExiste(ej, d.tratamiento))) {
      throw new BadRequestException({ error: 'El tratamiento no existe.' });
    }
    if (d.idPais !== null && !(await this.terceros.existePais(ej, d.idPais))) {
      throw new BadRequestException({ error: 'El país no existe.' });
    }
    if (d.idDepartamento !== null) {
      const deptos = d.idPais === null ? [] : await this.terceros.departamentos(d.idPais);
      if (!deptos.some((x) => x.id === d.idDepartamento)) {
        throw new BadRequestException({ error: 'El departamento no es de ese país.' });
      }
    }
    if (d.roles.length > 0) {
      const validos = await this.repositorio.rolesValidos(ej, d.roles);
      if (d.roles.some((r) => !validos.has(r))) {
        throw new BadRequestException({ error: 'Un rol de contacto no existe.' });
      }
    }
    return d;
  }

  /** MAIN_AGENDA_ACTIONAUTO_CONTACT_* activas. */
  private async agendaActiva(): Promise<Set<string>> {
    const nombres = ['CREATE', 'MODIFY', 'DELETE'].map(
      (a) => `MAIN_AGENDA_ACTIONAUTO_CONTACT_${a}`,
    );
    const valores = await this.constantes.valores([...nombres, 'MAIN_MODULE_AGENDA']);
    if (!valores.get('MAIN_MODULE_AGENDA')) return new Set();
    return new Set(
      nombres.filter((c) => (valores.get(c) ?? '') !== '').map((c) => c.split('_').at(-1) ?? ''),
    );
  }
}

/** Cambios entre el contacto guardado y los datos nuevos (valores como texto). */
export function diferencias(
  antes: DatosContacto,
  d: DatosContacto,
): Array<{ campo: string; etiqueta: string; antes: string; despues: string }> {
  const v = (x: unknown): string =>
    x === null || x === undefined
      ? ''
      : typeof x === 'boolean'
        ? x
          ? 'Sí'
          : 'No'
        : Array.isArray(x)
          ? x.join(', ')
          : typeof x === 'string' || typeof x === 'number'
            ? String(x)
            : JSON.stringify(x);
  const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [];
  for (const campo of Object.keys(ETIQUETAS_CONTACTO) as Array<keyof DatosContacto>) {
    const a = v(antes[campo]);
    const b = v(d[campo]);
    if (a.trim() !== b.trim()) {
      cambios.push({ campo, etiqueta: ETIQUETAS_CONTACTO[campo], antes: a, despues: b });
    }
  }
  return cambios;
}
