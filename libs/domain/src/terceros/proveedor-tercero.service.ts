import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { type ResumenProveedor, ResumenProveedorService } from '@erp/domain/facturacion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { type CatalogosCliente, ClienteTerceroService } from './cliente-tercero.service.js';
import { FichaTerceroRepositorio } from './ficha-tercero.repositorio.js';
import { FichaTerceroService } from './ficha-tercero.service.js';
import {
  type DatosProveedor,
  ETIQUETAS_PROVEEDOR,
  type ProveedorDatos,
  ProveedorTerceroRepositorio,
} from './proveedor-tercero.repositorio.js';

export interface VistaProveedor {
  datos: ProveedorDatos;
  resumen: ResumenProveedor;
  historialDescuento: Array<{
    fecha: string | null;
    porcentaje: string;
    nota: string | null;
    autor: string | null;
  }>;
}

const idOpcional = z
  .number()
  .int()
  .positive()
  .nullish()
  .transform((v) => v ?? null);
const textoOpcional = (max: number, etiqueta: string) =>
  z
    .string()
    .trim()
    .max(max, `${etiqueta}: máximo ${max} caracteres`)
    .nullish()
    .transform((v) => (v ? v : null));

const esquema = z
  .object({
    idCondicionPago: idOpcional,
    idModoPago: idOpcional,
    idCuentaBancaria: idOpcional,
    codigoContable: textoOpcional(32, 'Código contable'),
    idTributarioExterior: textoOpcional(20, 'ID tributario extranjero'),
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
 * Pestaña Proveedor del tercero (fourn/card.php y comm/remise.php con discount_type=1): condiciones
 * y forma de pago de compras, cuenta bancaria, código contable, ID tributario extranjero, descuento
 * de proveedor con historial y resumen de compras. Ver exige fournisseur.lire (y societe.lire);
 * cambiar, societe.creer.
 *
 * Corrige Dolibarr (ver docs/pendientes-equipo.md):
 *  - cambiar condiciones o forma de pago deja evento AC_COMPANY_MODIFY y auditoría (pestaña
 *    proveedor), avisa a la tienda y al POS; antes no disparaba nada o disparaba
 *    BILL_SUPPLIER_MODIFY con el tercero, y la auditoría nunca se registraba;
 *  - no sobrescribe el anticipo (deposit_percent) del cliente;
 *  - el descuento es explícitamente de proveedor (el enlace de Dolibarr abría el de cliente).
 */
@Injectable()
export class ProveedorTerceroService {
  constructor(
    private readonly repositorio: ProveedorTerceroRepositorio,
    private readonly terceros: FichaTerceroRepositorio,
    private readonly fichas: FichaTerceroService,
    private readonly clientes: ClienteTerceroService,
    private readonly resumenes: ResumenProveedorService,
    private readonly directorio: DirectorioUsuariosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  /** Mismas opciones que la pestaña Cliente (condiciones, formas de pago, cuentas). */
  catalogos(): Promise<CatalogosCliente> {
    return this.clientes.catalogos();
  }

  async vista(actor: UsuarioAutenticado, id: number): Promise<VistaProveedor> {
    const datos = await this.proveedor(actor, id);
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

  async actualizar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<VistaProveedor> {
    const d = validar(esquema, entrada);
    const c = await this.catalogos();
    const falta = (lista: Array<{ id: number }>, v: number | null) =>
      v !== null && !lista.some((x) => x.id === v);
    if (falta(c.condicionesPago, d.idCondicionPago)) {
      throw new BadRequestException({ error: 'La condición de pago no existe.' });
    }
    if (falta(c.modosPago, d.idModoPago)) {
      throw new BadRequestException({ error: 'La forma de pago no existe.' });
    }
    if (falta(c.cuentasBancarias, d.idCuentaBancaria)) {
      throw new BadRequestException({ error: 'La cuenta bancaria no existe o está cerrada.' });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agendaModificar();
    const nombre = await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.exigirProveedor(tx, actor, id);
      const cambios = diferencias(antes, d, c);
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
  ): Promise<VistaProveedor> {
    const d = validar(esquemaDescuento, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agendaModificar();
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.exigirProveedor(tx, actor, id);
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
            campo: 'remise_supplier',
            etiqueta: 'Descuento de proveedor (%)',
            antes: Decimal.desdeTexto(antes.descuentoRelativo).toString(),
            despues: `${Decimal.desdeTexto(d.porcentaje).toString()} (${d.nota})`,
          },
        ],
        ahora,
        agenda,
      );
    });
    return this.vista(actor, id);
  }

  private async proveedor(actor: UsuarioAutenticado, id: number): Promise<ProveedorDatos> {
    return this.exigirProveedor(this.repositorio.ejecutorLectura(), actor, id);
  }

  private async exigirProveedor(
    ej: LegacyEjecutor,
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<ProveedorDatos> {
    const d = await this.repositorio.datos(ej, id, actor.entity);
    if (!d) throw new NotFoundException({ error: 'El tercero no existe.' });
    if (!d.proveedor) throw new BadRequestException({ error: 'El tercero no es proveedor.' });
    return d;
  }

  private async dejarRastro(
    tx: LegacyEjecutor,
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
          titulo: `Tercero ${nombre} modificado (Proveedor)`,
          nota: [
            `Tercero ${nombre}`,
            'Pestaña: Proveedor (aplicación web)',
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
      card: '/fourn/card.php',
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

/** Cambios con valores legibles. */
export function diferencias(
  antes: DatosProveedor,
  d: DatosProveedor,
  c: CatalogosCliente,
): Array<{ campo: string; etiqueta: string; antes: string; despues: string }> {
  const de = (l: Array<{ id: number; texto: string }>, v: number | null) =>
    v === null ? '' : (l.find((x) => x.id === v)?.texto ?? String(v));
  const legible = (campo: keyof DatosProveedor, v: DatosProveedor): string => {
    switch (campo) {
      case 'idCondicionPago':
        return de(c.condicionesPago, v.idCondicionPago);
      case 'idModoPago':
        return de(c.modosPago, v.idModoPago);
      case 'idCuentaBancaria':
        return de(c.cuentasBancarias, v.idCuentaBancaria);
      default:
        return v[campo] ?? '';
    }
  };
  const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [];
  for (const campo of Object.keys(ETIQUETAS_PROVEEDOR) as Array<keyof DatosProveedor>) {
    const a = legible(campo, antes);
    const b = legible(campo, d);
    if (a !== b)
      cambios.push({ campo, etiqueta: ETIQUETAS_PROVEEDOR[campo], antes: a, despues: b });
  }
  return cambios;
}
