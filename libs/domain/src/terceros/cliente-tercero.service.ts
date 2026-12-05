import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { type ResumenCliente, ResumenClienteService } from '@erp/domain/facturacion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type ClienteDatos,
  ClienteTerceroRepositorio,
  type DatosCliente,
  ETIQUETAS_CLIENTE,
} from './cliente-tercero.repositorio.js';
import { FichaTerceroRepositorio } from './ficha-tercero.repositorio.js';
import { dosDecimales, FichaTerceroService } from './ficha-tercero.service.js';

/** Textos en español de los diccionarios (Dolibarr los traduce; su es_ES tiene errores). */
const CONDICIONES: Record<string, string> = {
  RECEP: 'Contado (al recibir)',
  '10D': '10 días',
  '10DENDMONTH': '10 días fin de mes',
  '14D': '14 días',
  '14DENDMONTH': '14 días fin de mes',
  '30D': '30 días',
  '30DENDMONTH': '30 días fin de mes',
  '45D': '45 días',
  '45DENDMONTH': '45 días fin de mes',
  '60D': '60 días',
  PT_ORDER: 'Al hacer el pedido',
  PT_DELIVERY: 'Contra entrega',
  PT_5050: '50% al pedido, 50% a la entrega',
};
const MODOS: Record<string, string> = {
  VIR: 'Transferencia',
  PRE: 'Débito automático',
  LIQ: 'Efectivo',
  CB: 'Tarjeta de crédito',
  CHQ: 'Cheque',
};
const NIVELES: Record<string, string> = {
  PL_NONE: 'Ninguno',
  PL_LOW: 'Bajo',
  PL_MEDIUM: 'Medio',
  PL_HIGH: 'Alto',
};
const ESTADOS: Record<string, string> = {
  ST_NO: 'No contactar',
  ST_NEVER: 'Nunca contactado',
  ST_TODO: 'Por contactar',
  ST_PEND: 'Contacto en curso',
  ST_DONE: 'Contactado',
};

export interface CatalogosCliente {
  condicionesPago: Array<{ id: number; texto: string }>;
  modosPago: Array<{ id: number; texto: string }>;
  cuentasBancarias: Array<{ id: number; texto: string }>;
  nivelesProspecto: Array<{ codigo: string; texto: string }>;
  estadosProspeccion: Array<{ id: number; texto: string }>;
}

export interface VistaCliente {
  datos: ClienteDatos;
  resumen: ResumenCliente;
  historialDescuento: Array<{
    fecha: string | null;
    porcentaje: string;
    nota: string | null;
    autor: string | null;
  }>;
}

const DECIMAL = /^\d{1,15}(\.\d{1,2})?$/;
const idOpcional = z
  .number()
  .int()
  .positive()
  .nullish()
  .transform((v) => v ?? null);

const esquema = z
  .object({
    idCondicionPago: idOpcional,
    idModoPago: idOpcional,
    idCuentaBancaria: idOpcional,
    codigoContable: z
      .string()
      .trim()
      .max(32, 'Código contable: máximo 32 caracteres')
      .nullish()
      .transform((v) => (v ? v : null)),
    limiteCredito: z
      .union([z.string(), z.number()])
      .nullish()
      .transform((v) => (v === null || v === undefined ? null : String(v).trim().replace(',', '.')))
      .transform((v) => (v === '' ? null : v))
      .refine((v) => v === null || DECIMAL.test(v), 'Límite de crédito inválido'),
    nivelProspecto: z
      .string()
      .nullish()
      .transform((v) => (v ? v : null)),
    estadoProspeccion: z.number().int().min(-1).max(99).default(0),
  })
  .strict();

const esquemaDescuento = z
  .object({
    porcentaje: z
      .union([z.string(), z.number()])
      .transform((v) => String(v).trim().replace(',', '.'))
      .refine(
        (v) => /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100,
        'El descuento va de 0 a 100 %',
      ),
    nota: z.string().trim().min(1, 'Escriba el motivo del cambio').max(1000),
  })
  .strict();

function validar<T>(e: z.ZodType<T>, entrada: unknown): T {
  const r = e.safeParse(entrada);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
  }
  return r.data;
}

/**
 * Pestaña Cliente del tercero (custom/integros/comm/card.php y comm/remise.php): condiciones y
 * forma de pago, cuenta bancaria, código contable, límite de crédito, prospección, descuento
 * relativo con su historial, y el resumen de ventas. Cada cambio deja evento AC_COMPANY_MODIFY,
 * detalle en la auditoría de integros (pestaña cliente), marca la tienda en línea si corresponde y
 * avisa a los POS (que usan condiciones, forma de pago y descuento).
 *
 * Corrige integros (ver docs/pendientes-equipo.md):
 *  - el descuento relativo exige societe.creer (bastaba ver terceros) y va de 0 a 100 %;
 *  - un solo aviso a los POS por cambio (setmode y otros avisaban dos veces) y también al cambiar
 *    las condiciones de pago (no disparaba COMPANY_MODIFY ni avisaba a la tienda);
 *  - un tercero que no es cliente recibe un mensaje claro (antes, "acceso prohibido").
 */
@Injectable()
export class ClienteTerceroService {
  constructor(
    private readonly repositorio: ClienteTerceroRepositorio,
    private readonly terceros: FichaTerceroRepositorio,
    private readonly fichas: FichaTerceroService,
    private readonly resumenes: ResumenClienteService,
    private readonly directorio: DirectorioUsuariosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  async catalogos(): Promise<CatalogosCliente> {
    const c = await this.repositorio.catalogos();
    return {
      condicionesPago: c.condicionesPago.map((x) => ({
        id: x.id,
        texto: CONDICIONES[x.codigo] ?? x.texto,
      })),
      modosPago: c.modosPago.map((x) => ({ id: x.id, texto: MODOS[x.codigo] ?? x.texto })),
      cuentasBancarias: c.cuentasBancarias,
      nivelesProspecto: c.nivelesProspecto.map((x) => ({
        codigo: x.codigo,
        texto: NIVELES[x.codigo] ?? x.texto,
      })),
      estadosProspeccion: c.estadosProspeccion.map((x) => ({
        id: x.id,
        texto: ESTADOS[x.codigo] ?? x.texto,
      })),
    };
  }

  async vista(actor: UsuarioAutenticado, id: number): Promise<VistaCliente> {
    const datos = await this.cliente(actor, id);
    const [resumen, historial] = await Promise.all([
      this.resumenes.resumen(id, actor.entity),
      this.repositorio.historialDescuento(id, actor.entity),
    ]);
    const autores = await this.directorio.nombresPorIds(
      historial.map((h) => h.idAutor).filter((x): x is number => x !== null),
    );
    return {
      datos,
      resumen,
      historialDescuento: historial.map((h) => {
        const u = h.idAutor === null ? undefined : autores.get(h.idAutor);
        return {
          fecha: h.fecha,
          porcentaje: h.porcentaje,
          nota: h.nota,
          autor: u ? [u.nombre, u.apellido].filter(Boolean).join(' ') || u.login : null,
        };
      }),
    };
  }

  async actualizar(actor: UsuarioAutenticado, id: number, entrada: unknown): Promise<VistaCliente> {
    const d = validar(esquema, entrada);
    const catalogos = await this.catalogos();
    this.validarCatalogos(d, catalogos);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agendaModificar();
    const nombre = await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.repositorio.datos(tx, id, actor.entity);
      if (!antes) throw new NotFoundException({ error: 'El tercero no existe.' });
      if (antes.cliente === 0) {
        throw new BadRequestException({ error: 'El tercero no es cliente ni cliente potencial.' });
      }
      // La prospección solo aplica a clientes potenciales: si no lo es, se conserva lo que había.
      if (antes.cliente !== 2 && antes.cliente !== 3) {
        d.nivelProspecto = antes.nivelProspecto;
        d.estadoProspeccion = antes.estadoProspeccion;
      }
      const cambios = diferencias(antes, d, catalogos);
      if (cambios.length === 0) return null;
      await this.repositorio.actualizar(tx, id, d, actor.id);
      await this.dejarRastro(tx, actor, id, antes.nombre, cambios, ahora, agenda);
      return antes.nombre;
    });
    if (nombre !== null) this.fichas.avisarPos('modify', id, nombre);
    return this.vista(actor, id);
  }

  async cambiarDescuento(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<VistaCliente> {
    const d = validar(esquemaDescuento, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agendaModificar();
    const nombre = await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.repositorio.datos(tx, id, actor.entity);
      if (!antes) throw new NotFoundException({ error: 'El tercero no existe.' });
      if (antes.cliente === 0) {
        throw new BadRequestException({ error: 'El tercero no es cliente ni cliente potencial.' });
      }
      await this.repositorio.cambiarDescuento(tx, {
        id,
        porcentaje: d.porcentaje,
        nota: d.nota,
        idAutor: actor.id,
        ahora,
        entity: actor.entity,
      });
      await this.dejarRastro(
        tx,
        actor,
        id,
        antes.nombre,
        [
          {
            campo: 'remise_client',
            etiqueta: 'Descuento relativo (%)',
            antes: Decimal.desdeTexto(antes.descuentoRelativo).toString(),
            despues: `${Decimal.desdeTexto(d.porcentaje).toString()} (${d.nota})`,
          },
        ],
        ahora,
        agenda,
      );
      return antes.nombre;
    });
    this.fichas.avisarPos('modify', id, nombre);
    return this.vista(actor, id);
  }

  // ── Reglas ───────────────────────────────────────────────────────────────────────────────

  private async cliente(actor: UsuarioAutenticado, id: number): Promise<ClienteDatos> {
    const d = await this.repositorio.datos(this.repositorio.ejecutorLectura(), id, actor.entity);
    if (!d) throw new NotFoundException({ error: 'El tercero no existe.' });
    if (d.cliente === 0) {
      throw new BadRequestException({ error: 'El tercero no es cliente ni cliente potencial.' });
    }
    return d;
  }

  private validarCatalogos(d: DatosCliente, c: CatalogosCliente): void {
    const falta = (lista: Array<{ id: number }>, id: number | null) =>
      id !== null && !lista.some((x) => x.id === id);
    if (falta(c.condicionesPago, d.idCondicionPago)) {
      throw new BadRequestException({ error: 'La condición de pago no existe.' });
    }
    if (falta(c.modosPago, d.idModoPago)) {
      throw new BadRequestException({ error: 'La forma de pago no existe.' });
    }
    if (falta(c.cuentasBancarias, d.idCuentaBancaria)) {
      throw new BadRequestException({ error: 'La cuenta bancaria no existe o está cerrada.' });
    }
    if (d.nivelProspecto && !c.nivelesProspecto.some((x) => x.codigo === d.nivelProspecto)) {
      throw new BadRequestException({ error: 'El nivel de cliente potencial no existe.' });
    }
    if (!c.estadosProspeccion.some((x) => x.id === d.estadoProspeccion)) {
      throw new BadRequestException({ error: 'El estado de prospección no existe.' });
    }
  }

  /** Evento AC_COMPANY_MODIFY, auditoría de la pestaña cliente y cola de la tienda en línea. */
  private async dejarRastro(
    tx: Parameters<Parameters<TransaccionesLegado['ejecutar']>[0]>[0],
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
    cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>,
    ahora: string,
    agenda: boolean,
  ): Promise<void> {
    const idEvento = agenda
      ? await this.terceros.registrarEvento(tx, {
          codigo: 'AC_COMPANY_MODIFY',
          titulo: `Tercero ${nombre} modificado (Cliente)`,
          nota: [
            `Tercero ${nombre}`,
            'Pestaña: Cliente (aplicación web)',
            ...cambios.map(
              (c) => `${c.etiqueta}: ${c.antes || '(vacío)'} -> ${c.despues || '(vacío)'}`,
            ),
          ].join('\n'),
          idTercero: id,
          idAutor: actor.id,
          ahora,
          entity: actor.entity,
        })
      : null;
    await this.terceros.registrarCambios(tx, {
      idTercero: id,
      idEvento,
      idAutor: actor.id,
      ahora,
      cambios,
      card: '/comm/card.php',
    });
    if (await this.terceros.enEcommerce(tx, id)) await this.terceros.marcarEcommerce(tx, id);
  }

  private async agendaModificar(): Promise<boolean> {
    const v = await this.constantes.valores([
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_COMPANY_MODIFY',
    ]);
    return !!v.get('MAIN_MODULE_AGENDA') && !!v.get('MAIN_AGENDA_ACTIONAUTO_COMPANY_MODIFY');
  }
}

/** Cambios con valores legibles (nombres de los catálogos). */
export function diferencias(
  antes: DatosCliente,
  d: DatosCliente,
  c: CatalogosCliente,
): Array<{ campo: string; etiqueta: string; antes: string; despues: string }> {
  const de = (l: Array<{ id: number; texto: string }>, v: number | null) =>
    v === null ? '' : (l.find((x) => x.id === v)?.texto ?? String(v));
  const legible = (campo: keyof DatosCliente, v: DatosCliente): string => {
    switch (campo) {
      case 'idCondicionPago':
        return de(c.condicionesPago, v.idCondicionPago);
      case 'idModoPago':
        return de(c.modosPago, v.idModoPago);
      case 'idCuentaBancaria':
        return de(c.cuentasBancarias, v.idCuentaBancaria);
      case 'estadoProspeccion':
        return de(c.estadosProspeccion, v.estadoProspeccion);
      case 'nivelProspecto':
        return v.nivelProspecto
          ? (c.nivelesProspecto.find((x) => x.codigo === v.nivelProspecto)?.texto ??
              v.nivelProspecto)
          : '';
      case 'limiteCredito':
        return v.limiteCredito === null ? '' : dosDecimales(Decimal.desdeTexto(v.limiteCredito));
      default:
        return v[campo] ?? '';
    }
  };
  const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [];
  for (const campo of Object.keys(ETIQUETAS_CLIENTE) as Array<keyof DatosCliente>) {
    const a = legible(campo, antes);
    const b = legible(campo, d);
    if (a !== b) cambios.push({ campo, etiqueta: ETIQUETAS_CLIENTE[campo], antes: a, despues: b });
  }
  return cambios;
}
