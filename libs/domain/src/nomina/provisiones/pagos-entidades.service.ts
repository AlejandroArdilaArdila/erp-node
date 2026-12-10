import { HttpException, Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { EgresosLibresService, EgresosProveedorService } from '@erp/domain/compras';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { entero, texto } from '../comun/valores.js';
import { nombreMes, precioDolibarr, repartir } from './pagos-entidades.js';
import { ProvisionesRepositorio, TABLAS_PROVISIONES } from './provisiones.repositorio.js';
import { ProvisionesService } from './provisiones.service.js';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const UMBRAL = Decimal.desdeTexto('0.005');
const CERO = Decimal.CERO;

/** Número del cuerpo como lo leía PHP ((float) / (int)): texto o número; lo demás, 0. */
const numero = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined ? '' : String(v).trim().replace(',', '.')));

const esquema = z.object({
  anio: numero,
  mes: numero,
  idTercero: numero,
  /** Vacío o ausente: todo lo pendiente. */
  valor: numero,
  fecha: z.string().optional().default(''),
  metodosPago: z
    .array(z.object({ idCuenta: numero, valor: numero }))
    .max(10)
    .optional()
    .default([]),
});

/** Respuesta de pagar y anular: status 1 = bien, 0 = error (como el PHP). */
export interface ResultadoPagoEntidad {
  status: 0 | 1;
  msg: string;
  idEgreso?: number;
  ref?: string;
  valor?: string;
}

const aDecimal = (v: string): Decimal =>
  /^-?\d+(\.\d+)?$/.test(v) ? Decimal.desdeTexto(v) : Decimal.CERO;
const aEntero = (v: string): number => (/^-?\d+/.test(v) ? Number.parseInt(v, 10) : 0);
const fechaValida = (f: string): boolean => {
  if (!FECHA.test(f)) return false;
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
};

/** Mensaje de un error HTTP de los servicios de egresos. */
function motivo(err: unknown): string | null {
  if (!(err instanceof HttpException)) return null;
  const r = err.getResponse() as { error?: string; message?: string } | string;
  return typeof r === 'string' ? r : (r.error ?? r.message ?? err.message);
}

/**
 * Pago a entidades desde Provisiones (pagar y anular de ProvisionesPagosEntidades, custom/nomina):
 * paga a una entidad (EPS, AFP, ARL, caja o el tercero de una libranza) lo que le debe la nómina de un
 * mes, o una parte, con un egreso libre (tipo 3, tercero la entidad, una línea débito por cuenta por
 * pagar contra el banco) registrado y validado en un paso con `EgresosLibresService`; en la misma
 * transacción deja las líneas en llx_nomina_provisiones_pagos. Anular anula el egreso con
 * `EgresosProveedorService.anularEgreso` (asiento contrario y banco) y lo pagado vuelve a pendiente.
 *
 * Corrige Dolibarr:
 *  - Lo pagado se vuelve a leer dentro de la transacción del egreso, bajo el candado de los egresos:
 *    dos pagos a la vez no pagan de más (el FOR UPDATE del PHP no bloqueaba nada si aún no había
 *    pagos de esa entidad y mes).
 *  - Con centros de costo en las líneas no paga: el egreso libre de erp-node aún no lleva el centro
 *    de costo por línea y el asiento quedaría sin él (mercaboy no los usa).
 */
@Injectable()
export class PagosEntidadesService {
  constructor(
    private readonly provisiones: ProvisionesService,
    private readonly repo: ProvisionesRepositorio,
    private readonly libres: EgresosLibresService,
    private readonly egresos: EgresosProveedorService,
    private readonly reloj: Reloj,
  ) {}

  private async disponible(): Promise<boolean> {
    return (await this.repo.tablas([TABLAS_PROVISIONES.pagosEntidades])).has(
      TABLAS_PROVISIONES.pagosEntidades,
    );
  }

  async pagar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ResultadoPagoEntidad> {
    if (!(await this.disponible())) {
      return {
        status: 0,
        msg: 'Falta reinicializar el módulo de Nómina para registrar pagos a entidades.',
      };
    }
    const r = esquema.safeParse(cuerpo ?? {});
    if (!r.success) return { status: 0, msg: 'Datos incompletos.' };
    const anio = aEntero(r.data.anio);
    const mes = aEntero(r.data.mes);
    const idTercero = aEntero(r.data.idTercero);
    const fecha = r.data.fecha.trim();
    if (anio <= 0 || mes < 1 || mes > 12 || idTercero <= 0) {
      return { status: 0, msg: 'Datos incompletos.' };
    }
    if (!fechaValida(fecha)) return { status: 0, msg: 'Indica la fecha del egreso.' };
    const inicioMes = `${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}-01`;
    if (fecha < inicioMes) {
      return {
        status: 0,
        msg: `La fecha del egreso no puede ser anterior a ${nombreMes(mes)} ${anio}, el mes que se está pagando.`,
      };
    }
    const metodos = r.data.metodosPago
      .map((m) => ({ idCuenta: aEntero(m.idCuenta), valor: aDecimal(m.valor).redondear(2) }))
      .filter((m) => m.idCuenta > 0 && m.valor.mayorQue(CERO));
    if (metodos.length === 0) return { status: 0, msg: 'Elige el medio de pago.' };

    const ent = (await this.provisiones.entidadesDelMes(anio, mes)).find(
      (e) => e.fk_soc === idTercero,
    );
    if (!ent || !ent.pendiente.mayorQue(UMBRAL)) {
      return { status: 0, msg: 'Esta entidad no tiene saldo pendiente en el mes.' };
    }
    const pendiente = ent.lineas
      .reduce((s, l) => s.sumar(l.pendiente.mayorQue(CERO) ? l.pendiente : CERO), CERO)
      .redondear(2);
    const valor = r.data.valor === '' ? pendiente : aDecimal(r.data.valor).redondear(2);
    if (!valor.mayorQue(CERO)) {
      return { status: 0, msg: 'El valor a pagar debe ser mayor que cero.' };
    }
    if (valor.mayorQue(pendiente.sumar(UMBRAL))) {
      return {
        status: 0,
        msg: `El valor a pagar (${precioDolibarr(valor)}) supera lo pendiente con ${ent.nombre} (${precioDolibarr(pendiente)}).`,
      };
    }
    const sumaMetodos = metodos.reduce((s, m) => s.sumar(m.valor), CERO).redondear(2);
    if (sumaMetodos.restar(valor).absoluto().mayorQue(UMBRAL)) {
      return { status: 0, msg: 'La suma de los medios de pago no coincide con el valor a pagar.' };
    }
    const lineas = repartir(ent.lineas, valor);
    if (lineas.some((l) => l.fk_centro_costos !== null && l.fk_centro_costos > 0)) {
      return {
        status: 0,
        msg: `Lo que se debe a ${ent.nombre} está repartido por centro de costo, y el egreso de la aplicación web aún no lo maneja: regístralo en el ERP clásico.`,
      };
    }

    const mesTexto = `${nombreMes(mes)} ${anio}`;
    const observacion = `Pago ${ent.tipo_label} - ${mesTexto}`;
    const ahora = formatearFechaHora(this.reloj.ahora());
    try {
      const eg = await this.libres.registrar(
        actor,
        {
          tipoTercero: 'proveedor',
          idTercero,
          fecha,
          observacion,
          medios: metodos.map((m) => ({ idCuenta: m.idCuenta, valor: m.valor.toString() })),
          lineas: lineas.map((l) => ({
            cuenta: l.cuenta,
            detalle: `${ent.tipo_label} por pagar - ${mesTexto}`,
            descripcion: observacion,
            debito: l.pagar.toString(),
          })),
        },
        // El permiso es el de Nómina (nomina.liquidador.write), que revisa la ruta.
        () => true,
        async (tx, egreso) => {
          // Lo pagado de esta entidad y mes, otra vez bajo el candado: si otro pago entró entre la
          // lectura y el candado de los egresos, no se paga de más.
          const pagado = (await this.repo.pagadoEntidad(tx, anio, mes, idTercero)).map((f) => ({
            cuenta: texto(f.cuenta) ?? '',
            cc: f.fk_centro_costos === null ? 0 : entero(f.fk_centro_costos),
            valor: Decimal.desdeValorPhp(f.valor),
          }));
          for (const l of lineas) {
            const antes = l.pagado;
            const ahoraPagado = pagado
              .filter((p) => p.cuenta === l.cuenta && p.cc === (l.fk_centro_costos ?? 0))
              .reduce((s, p) => s.sumar(p.valor), CERO);
            if (ahoraPagado.restar(antes).absoluto().mayorQue(UMBRAL)) {
              throw new HttpException(
                {
                  error: `Otro pago a ${ent.nombre} se registró mientras tanto: vuelve a cargar el mes.`,
                },
                409,
              );
            }
          }
          for (const l of lineas) {
            await this.repo.registrarPagoEntidad(tx, {
              anio,
              mes,
              idTercero,
              tipo: ent.tipo,
              cuenta: l.cuenta,
              centroCostos: l.fk_centro_costos,
              valor: l.pagar.toString(),
              idEgreso: egreso.idEgreso,
              idUsuario: actor.id,
              ahora,
            });
          }
        },
        { terceroActivo: true },
      );
      return {
        status: 1,
        msg: `Egreso ${eg.ref} generado a ${ent.nombre.replace(/[. ]+$/, '')}.`,
        idEgreso: eg.idEgreso,
        ref: eg.ref,
        valor: valor.toString(),
      };
    } catch (err) {
      const m = motivo(err);
      if (m !== null) return { status: 0, msg: `No se pudo crear el egreso: ${m}` };
      throw err;
    }
  }

  /** Anula el egreso de un pago a entidad: lo pagado vuelve a quedar pendiente. */
  async anular(actor: UsuarioAutenticado, idEgreso: number): Promise<ResultadoPagoEntidad> {
    if (!(await this.disponible())) {
      return { status: 0, msg: 'Falta reinicializar el módulo de Nómina.' };
    }
    const id = Number.isInteger(idEgreso) ? idEgreso : 0;
    const pago = id > 0 ? await this.repo.pagoDeEgreso(id) : null;
    if (!pago) return { status: 0, msg: 'Ese egreso no es un pago a entidades de Provisiones.' };
    if (pago.estado === 20) {
      return { status: 0, msg: `El egreso ${pago.ref} ya está anulado.` };
    }
    try {
      await this.egresos.anularEgreso(actor, id, [3], () => Promise.resolve(null));
    } catch (err) {
      const m = motivo(err);
      if (m !== null) return { status: 0, msg: m };
      throw err;
    }
    return {
      status: 1,
      msg: `Egreso ${pago.ref} anulado. Su valor vuelve a quedar pendiente.`,
    };
  }
}
