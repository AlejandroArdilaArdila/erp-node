import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type CuentaTercero,
  CuentasTerceroRepositorio,
  type DatosCuenta,
} from './cuentas-tercero.repositorio.js';
import { FichaTerceroRepositorio } from './ficha-tercero.repositorio.js';

const opcional = (max: number, etiqueta: string) =>
  z
    .string()
    .trim()
    .max(max, `${etiqueta}: máximo ${max} caracteres`)
    .nullish()
    .transform((v) => (v ? v : null));

const esquema = z
  .object({
    etiqueta: z
      .string()
      .trim()
      .min(1, 'La etiqueta es obligatoria')
      .max(180, 'Etiqueta: máximo 180 caracteres'),
    banco: opcional(255, 'Banco'),
    numero: z
      .string()
      .transform((v) => v.replace(/[\s.-]/g, ''))
      .refine((v) => /^[0-9A-Za-z]{4,34}$/.test(v), 'Número de cuenta inválido (4 a 34 dígitos)'),
    titular: opcional(60, 'Titular'),
    idBancoAch: z
      .number()
      .int()
      .positive()
      .nullish()
      .transform((v) => v ?? null),
    tipoCuenta: z.enum(['S', 'D'], { error: 'Tipo de cuenta inválido' }).default('S'),
    iban: opcional(100, 'IBAN'),
    bic: opcional(20, 'BIC/SWIFT'),
  })
  .strict();

function validar(entrada: unknown): DatosCuenta {
  const r = esquema.safeParse(entrada);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
  }
  return r.data;
}

/** Número de cuenta para la auditoría: solo los últimos 4 dígitos. */
export const enmascarar = (numero: string) => (numero ? `****${numero.slice(-4)}` : '');

/**
 * Pestaña Métodos de pago del tercero (societe/paymentmodes.php + la grilla de integros
 * api_pagosBancarios): cuentas bancarias con su banco ACH y tipo de cuenta, que usan los lotes de
 * pago a proveedores (toman la cuenta PRINCIPAL del beneficiario). Ver con societe.lire; cambiar
 * con societe.thirdparty_paymentinformation.write (lo exige el controlador).
 *
 * Corrige integros (ver docs/pendientes-equipo.md):
 *  - siempre hay una cuenta principal: la primera lo es, y al eliminar la principal pasa a la más
 *    antigua (la grilla de integros nunca la marcaba y los lotes ACH salían sin cuenta);
 *  - se puede elegir la principal;
 *  - se exigen permisos (la API de integros solo pedía DOLAPIKEY y borraba cualquier cuenta);
 *  - etiqueta y número se validan en el servidor; el número se guarda sin espacios ni guiones;
 *  - todo en una transacción, con auditoría (número enmascarado).
 */
@Injectable()
export class CuentasTerceroService {
  constructor(
    private readonly repositorio: CuentasTerceroRepositorio,
    private readonly terceros: FichaTerceroRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  bancosAch() {
    return this.repositorio.bancosAch();
  }

  async listar(actor: UsuarioAutenticado, idTercero: number): Promise<CuentaTercero[]> {
    await this.exigirTercero(actor, idTercero);
    return this.repositorio.deTercero(this.repositorio.ejecutorLectura(), idTercero, actor.entity);
  }

  async crear(
    actor: UsuarioAutenticado,
    idTercero: number,
    entrada: unknown,
  ): Promise<CuentaTercero[]> {
    const d = await this.normalizar(validar(entrada));
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquearTercero(tx, idTercero);
      await this.exigirTercero(actor, idTercero, tx);
      const actuales = await this.repositorio.deTercero(tx, idTercero, actor.entity);
      // Como CompanyBankAccount::create: la primera cuenta queda principal.
      const principal = actuales.length === 0;
      const id = await this.repositorio.crear(tx, idTercero, d, principal, actor.entity, ahora);
      await this.repositorio.guardarExtras(tx, id, d);
      await this.auditar(tx, actor, idTercero, ahora, [
        {
          campo: `cuenta_${id}`,
          etiqueta: `Cuenta "${d.etiqueta}"`,
          antes: '',
          despues: `${enmascarar(d.numero)}${principal ? ' (principal)' : ''}`,
        },
      ]);
    });
    return this.listar(actor, idTercero);
  }

  async actualizar(
    actor: UsuarioAutenticado,
    idTercero: number,
    id: number,
    entrada: unknown,
  ): Promise<CuentaTercero[]> {
    const d = await this.normalizar(validar(entrada));
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquearTercero(tx, idTercero);
      const antes = await this.cuenta(tx, actor, idTercero, id);
      const cambios = diferencias(antes, d);
      if (cambios.length === 0) return;
      await this.repositorio.actualizar(tx, id, idTercero, d);
      await this.repositorio.guardarExtras(tx, id, d);
      await this.auditar(
        tx,
        actor,
        idTercero,
        ahora,
        cambios.map((c) => ({
          ...c,
          campo: `cuenta_${id}_${c.campo}`,
          etiqueta: `Cuenta "${antes.etiqueta}": ${c.etiqueta}`,
        })),
      );
    });
    return this.listar(actor, idTercero);
  }

  async marcarPrincipal(
    actor: UsuarioAutenticado,
    idTercero: number,
    id: number,
  ): Promise<CuentaTercero[]> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquearTercero(tx, idTercero);
      const cuenta = await this.cuenta(tx, actor, idTercero, id);
      if (cuenta.principal) return;
      const anterior = (await this.repositorio.deTercero(tx, idTercero, actor.entity)).find(
        (c) => c.principal,
      );
      await this.repositorio.marcarPrincipal(tx, id, idTercero);
      await this.auditar(tx, actor, idTercero, ahora, [
        {
          campo: 'cuenta_principal',
          etiqueta: 'Cuenta principal',
          antes: anterior ? `${anterior.etiqueta} ${enmascarar(anterior.numero)}` : '',
          despues: `${cuenta.etiqueta} ${enmascarar(cuenta.numero)}`,
        },
      ]);
    });
    return this.listar(actor, idTercero);
  }

  async eliminar(
    actor: UsuarioAutenticado,
    idTercero: number,
    id: number,
  ): Promise<CuentaTercero[]> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquearTercero(tx, idTercero);
      const cuenta = await this.cuenta(tx, actor, idTercero, id);
      if ((await this.repositorio.usos(tx, id)) > 0) {
        throw new ConflictException({
          error:
            'La cuenta está en facturas recurrentes u órdenes de débito: no se puede eliminar.',
        });
      }
      await this.repositorio.eliminar(tx, id, idTercero);
      // Si era la principal, la siguiente más antigua pasa a serlo (los lotes ACH la necesitan).
      let nueva: CuentaTercero | undefined;
      if (cuenta.principal) {
        nueva = (await this.repositorio.deTercero(tx, idTercero, actor.entity))[0];
        if (nueva) await this.repositorio.marcarPrincipal(tx, nueva.id, idTercero);
      }
      await this.auditar(tx, actor, idTercero, ahora, [
        {
          campo: `cuenta_${id}`,
          etiqueta: `Cuenta "${cuenta.etiqueta}"`,
          antes: enmascarar(cuenta.numero),
          despues: nueva ? `(eliminada; principal: ${nueva.etiqueta})` : '(eliminada)',
        },
      ]);
    });
    return this.listar(actor, idTercero);
  }

  // ── Reglas ───────────────────────────────────────────────────────────────────────────────

  private async exigirTercero(
    actor: UsuarioAutenticado,
    idTercero: number,
    ej = this.terceros.ejecutorLectura(),
  ): Promise<void> {
    const t = await this.terceros.ficha(ej, idTercero, actor.entity);
    if (!t) throw new NotFoundException({ error: 'El tercero no existe.' });
  }

  private async cuenta(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    idTercero: number,
    id: number,
  ): Promise<CuentaTercero> {
    const c = (await this.repositorio.deTercero(tx, idTercero, actor.entity)).find(
      (x) => x.id === id,
    );
    if (!c) throw new NotFoundException({ error: 'La cuenta no existe.' });
    return c;
  }

  private async normalizar(d: DatosCuenta): Promise<DatosCuenta> {
    if (d.idBancoAch !== null) {
      const banco = (await this.repositorio.bancosAch()).find((b) => b.id === d.idBancoAch);
      if (!banco) throw new BadRequestException({ error: 'El banco ACH no existe.' });
      // Sin nombre de banco escrito, el del catálogo.
      d.banco ??= banco.texto;
    }
    return d;
  }

  private auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    idTercero: number,
    ahora: string,
    cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>,
  ): Promise<void> {
    return this.terceros.registrarCambios(tx, {
      idTercero,
      idEvento: null,
      idAutor: actor.id,
      ahora,
      cambios,
      card: '/societe/paymentmodes.php',
    });
  }
}

const ETIQUETAS: Record<keyof DatosCuenta, string> = {
  etiqueta: 'Etiqueta',
  banco: 'Banco',
  numero: 'Número',
  titular: 'Titular',
  idBancoAch: 'Banco ACH',
  tipoCuenta: 'Tipo de cuenta',
  iban: 'IBAN',
  bic: 'BIC/SWIFT',
};

/** Cambios de una cuenta (el número, enmascarado). */
export function diferencias(antes: DatosCuenta, d: DatosCuenta) {
  const v = (campo: keyof DatosCuenta, x: DatosCuenta): string => {
    if (campo === 'numero') return enmascarar(x.numero);
    if (campo === 'tipoCuenta') return x.tipoCuenta === 'D' ? 'Corriente' : 'Ahorros';
    const valor = x[campo];
    return valor === null ? '' : String(valor);
  };
  const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [];
  for (const campo of Object.keys(ETIQUETAS) as Array<keyof DatosCuenta>) {
    const cambio = campo === 'numero' ? antes.numero !== d.numero : v(campo, antes) !== v(campo, d);
    if (cambio) {
      cambios.push({
        campo,
        etiqueta: ETIQUETAS[campo],
        antes: v(campo, antes),
        despues: v(campo, d),
      });
    }
  }
  return cambios;
}
