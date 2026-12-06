import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { armarConsecutivo } from '@erp/dolibarr';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { mesesSinCerrar, TIPO_CIERRE_ANUAL } from './bloqueos-periodos.reglas.js';
import { BloqueosPeriodosRepositorio } from './bloqueos-periodos.repositorio.js';
import {
  type LineaCierre,
  lineaResultado,
  lineasCierre,
  periodoSugerido,
  type ResumenCierre,
} from './cierre-fiscal.reglas.js';
import { type CierreFila, CierreFiscalRepositorio } from './cierre-fiscal.repositorio.js';
import { fotoNota, type LineaNota } from './notas-contables.reglas.js';
import { NotasContablesRepositorio } from './notas-contables.repositorio.js';
import { NotasContablesService } from './notas-contables.service.js';
import { PeriodosCerradosService } from './periodos-cerrados.service.js';

const ORIGEN = 'cierre-fiscal-web';
/** El mismo candado del consecutivo de las notas contables. */
const CANDADO = 'notas-contables-consecutivo';
const C_UTILIDAD = 'CIERRE_FISCAL_CUENTA_UTILIDAD';
const C_PERDIDA = 'CIERRE_FISCAL_CUENTA_PERDIDA';

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida');
const fechaReal = (f: string) => {
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
};
const ESQUEMA_RANGO = z.object({ desde: fecha, hasta: fecha }).strict();
const ESQUEMA_GENERAR = z
  .object({
    desde: fecha,
    hasta: fecha,
    fecha,
    observacion: z.string().trim().max(5000).default(''),
  })
  .strict();
const cuenta = z
  .string()
  .trim()
  .regex(/^\d{1,10}$/, 'Elija una cuenta del plan de cuentas');
const ESQUEMA_CUENTAS = z.object({ utilidad: cuenta, perdida: cuenta }).strict();

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({
      error: p ? `${p.path.join('.') || 'Datos'}: ${p.message}.` : 'Datos inválidos.',
    });
  }
  return r.data;
}

function rangoValido(desde: string, hasta: string): void {
  if (!fechaReal(desde) || !fechaReal(hasta))
    throw new BadRequestException({ error: 'Fecha inválida.' });
  if (desde > hasta) {
    throw new BadRequestException({ error: 'La fecha inicial es posterior a la final.' });
  }
}

export interface CuentaResultado {
  codigo: string;
  nombre: string | null;
}

export interface VistaPreviaCierre {
  lineas: LineaCierre[];
  resumen: ResumenCierre;
  /** Cuenta de utilidad o pérdida que cuadra la nota (null si falta configurarla). */
  resultado: LineaCierre | null;
  cuentaFaltante: boolean;
}

/**
 * Cierre fiscal de la aplicación web (api_cierrefiscal de integros, sin la pestaña de
 * depreciaciones ni el PDF): vista previa de las clases 4 a 7 por cuenta y tercero, generar la nota
 * de cierre (validada, tipo_nota cierre_fiscal, asiento con el tipo cierre_anual de los bloqueos),
 * anular y el historial. Las cuentas de utilidad y pérdida son CIERRE_FISCAL_CUENTA_*.
 *
 * Corrige integros: permiso integros.cierreFiscal.write en las escrituras (integros no lo revisaba);
 * todo filtrado por entidad; un cierre en borrador también impide otro cruzado; la nota cuadra al
 * centavo; la fecha de la nota siempre dentro del periodo (sin bloqueos integros dejaba la de hoy);
 * las cuentas de resultado deben existir, estar activas y ser auxiliares; el consecutivo usa la
 * fecha de la nota y se toma bajo candado; los empleados conservan su tipo de tercero; no se ofrece
 * «Modificar» (en integros devolvía el cierre a borrador y se revalidaba sin sus controles).
 */
@Injectable()
export class CierreFiscalService {
  constructor(
    private readonly repositorio: CierreFiscalRepositorio,
    private readonly notasRepo: NotasContablesRepositorio,
    private readonly notas: NotasContablesService,
    private readonly bloqueos: BloqueosPeriodosRepositorio,
    private readonly periodos: PeriodosCerradosService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private async cuentasConfiguradas(entidad: number): Promise<{
    utilidad: CuentaResultado | null;
    perdida: CuentaResultado | null;
  }> {
    const v = new Map(
      (await this.constantes.deEntidad([C_UTILIDAD, C_PERDIDA], entidad)).map((c) => [
        c.nombre,
        c.valor.trim(),
      ]),
    );
    const u = v.get(C_UTILIDAD) || '';
    const p = v.get(C_PERDIDA) || '';
    const puc = await this.notasRepo.cuentas([u, p].filter((c) => c !== ''));
    return {
      utilidad: u ? { codigo: u, nombre: puc.get(u)?.nombre ?? null } : null,
      perdida: p ? { codigo: p, nombre: puc.get(p)?.nombre ?? null } : null,
    };
  }

  /** Cuentas configuradas, periodo sugerido e historial para abrir la pantalla. */
  async inicio(actor: UsuarioAutenticado): Promise<{
    utilidad: CuentaResultado | null;
    perdida: CuentaResultado | null;
    sugerido: { desde: string; hasta: string };
    historial: CierreFila[];
  }> {
    const hoy = formatearFechaHora(this.reloj.ahora()).slice(0, 10);
    const [cuentas, fin, historial] = await Promise.all([
      this.cuentasConfiguradas(actor.entity),
      this.repositorio.ultimoFin(actor.entity),
      this.repositorio.historial(actor.entity),
    ]);
    return { ...cuentas, sugerido: periodoSugerido(fin, hoy), historial };
  }

  /** Cuentas auxiliares activas para las de utilidad y pérdida (2+ caracteres). */
  buscarCuentas(q: unknown): Promise<Array<{ codigo: string; nombre: string }>> {
    return this.notas.buscarCuentas(q);
  }

  historial(actor: UsuarioAutenticado): Promise<CierreFila[]> {
    return this.repositorio.historial(actor.entity);
  }

  async vistaPrevia(actor: UsuarioAutenticado, entrada: unknown): Promise<VistaPreviaCierre> {
    const d = validar(ESQUEMA_RANGO, entrada);
    rangoValido(d.desde, d.hasta);
    const { lineas, resumen } = lineasCierre(
      await this.repositorio.saldos(actor.entity, d.desde, d.hasta),
    );
    const cuentas = await this.cuentasConfiguradas(actor.entity);
    const c = resumen.tipo === 'perdida' ? cuentas.perdida : cuentas.utilidad;
    return {
      lineas,
      resumen,
      resultado: c ? lineaResultado(resumen, c.codigo, c.nombre ?? '') : null,
      cuentaFaltante: resumen.tipo !== 'cero' && !c,
    };
  }

  /** La cuenta existe en el PUC, está activa y es auxiliar. */
  private async revisarCuenta(codigo: string, que: string): Promise<string> {
    const c = (await this.notasRepo.cuentas([codigo])).get(codigo);
    if (!c)
      throw new BadRequestException({
        error: `La cuenta de ${que} ${codigo} no existe en el plan de cuentas.`,
      });
    if (!c.activa)
      throw new BadRequestException({ error: `La cuenta de ${que} ${codigo} está inactiva.` });
    if (c.conHijas) {
      throw new BadRequestException({
        error: `La cuenta de ${que} ${codigo} tiene subcuentas; use una cuenta auxiliar.`,
      });
    }
    return c.nombre;
  }

  /** guardar-cuentas: CIERRE_FISCAL_CUENTA_UTILIDAD y _PERDIDA de la entidad. */
  async guardarCuentas(actor: UsuarioAutenticado, entrada: unknown) {
    const d = validar(ESQUEMA_CUENTAS, entrada);
    await this.revisarCuenta(d.utilidad, 'utilidad');
    await this.revisarCuenta(d.perdida, 'pérdida');
    await this.transacciones.ejecutar(async (tx) => {
      await this.constantes.guardar(tx, C_UTILIDAD, d.utilidad, actor.entity);
      await this.constantes.guardar(tx, C_PERDIDA, d.perdida, actor.entity);
    });
    return this.cuentasConfiguradas(actor.entity);
  }

  /** generar: nota de cierre validada con su asiento, en una sola transacción. */
  async generar(
    actor: UsuarioAutenticado,
    entrada: unknown,
  ): Promise<{ id: number; ref: string; lineas: number }> {
    const d = validar(ESQUEMA_GENERAR, entrada);
    rangoValido(d.desde, d.hasta);
    if (!fechaReal(d.fecha)) throw new BadRequestException({ error: 'Fecha inválida.' });
    if (d.fecha < d.desde || d.fecha > d.hasta) {
      throw new BadRequestException({
        error: `La fecha de la nota de cierre debe estar dentro del periodo que cierra (normalmente el ${d.hasta}).`,
      });
    }
    const entidad = actor.entity;

    // Con bloqueos, el cierre fiscal es el periodo 13: exige los meses cerrados.
    const rangos = await this.periodos.rangos(entidad);
    if (rangos.length > 0) {
      const anio = Number(d.hasta.slice(0, 4));
      if ((await this.bloqueos.aniosConPeriodo13(entidad, anio, anio)).length > 0) {
        throw new ConflictException({
          error: `El periodo 13 (cierre anual) de ${anio} ya está cerrado. Para generar de nuevo el cierre, primero reábralo en Configuración › Bloqueos.`,
        });
      }
      const meses = mesesSinCerrar(
        d.desde,
        d.hasta,
        rangos.filter((r) => r.docType === null),
      );
      if (meses.length > 0) {
        throw new ConflictException({
          error: `Antes del cierre fiscal hay que cerrar todos los meses del periodo en Configuración › Bloqueos (libro completo). Faltan: ${meses.join(', ')}.`,
        });
      }
    }

    const pendientes = await this.repositorio.depreciacionesPendientes(entidad, d.desde, d.hasta);
    if (pendientes.length > 0) {
      throw new ConflictException({
        error: `No se puede generar el cierre fiscal: estos activos tienen depreciaciones pendientes en el periodo: ${pendientes
          .map((p) => `${p.ref} — ${p.nombre} (${p.cuotas})`)
          .join('; ')}.`,
      });
    }

    const mascara = (
      (await this.constantes.valores(['INTEGROS_NOTACONTABLE_MASCARA'])).get(
        'INTEGROS_NOTACONTABLE_MASCARA',
      ) ?? ''
    ).trim();
    if (mascara === '') {
      throw new ConflictException({
        error:
          'Configure la máscara de numeración de las notas contables (INTEGROS_NOTACONTABLE_MASCARA).',
      });
    }
    const prueba = armarConsecutivo(mascara, d.fecha, []);
    if (!prueba) {
      throw new ConflictException({
        error: `La máscara de numeración ${mascara} no la maneja aún la aplicación web: genere el cierre en integros.`,
      });
    }

    const cuentas = await this.cuentasConfiguradas(entidad);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const empresa = await this.notas.empresa();
    const observacion = d.observacion || `Cierre fiscal ${d.desde} a ${d.hasta}`;

    return this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const cruzados = await this.repositorio.cierresCruzados(tx, entidad, d.desde, d.hasta);
      if (cruzados.length > 0) {
        const c = cruzados[0];
        throw new ConflictException({
          error: `Ya existe un cierre fiscal ${c.estado === 0 ? 'en borrador' : 'validado'} que cruza este periodo (nota ${c.ref}). Anúlelo antes de generar uno nuevo.`,
        });
      }
      const { lineas, resumen } = lineasCierre(
        await this.repositorio.saldos(entidad, d.desde, d.hasta, tx),
      );
      if (lineas.length === 0) {
        throw new ConflictException({
          error: 'No hay saldos en las clases 4, 5, 6 o 7 para el periodo indicado.',
        });
      }
      let resultado: LineaCierre | null = null;
      if (resumen.tipo !== 'cero') {
        const utilidad = resumen.tipo === 'utilidad';
        const c = utilidad ? cuentas.utilidad : cuentas.perdida;
        if (!c) {
          throw new ConflictException({
            error: `Configure la cuenta de ${utilidad ? 'utilidad' : 'pérdida'} del ejercicio antes de generar el cierre.`,
          });
        }
        const nombre = await this.revisarCuenta(c.codigo, utilidad ? 'utilidad' : 'pérdida');
        resultado = lineaResultado(resumen, c.codigo, nombre);
      }
      const lineasNota: LineaNota[] = [...lineas, ...(resultado ? [resultado] : [])].map((l) => {
        const desc = (
          l === resultado
            ? resumen.tipo === 'utilidad'
              ? 'Utilidad del ejercicio'
              : 'Pérdida del ejercicio'
            : `Cierre fiscal - ${l.nombreCuenta}`
        ).slice(0, 128);
        return {
          cuenta: l.cuenta,
          nombreCuenta: l.nombreCuenta,
          tipoTercero: l.tipoTercero,
          idTercero: l.idTercero,
          tercero: null,
          idCentroCostos: null,
          centroCostos: null,
          base: '0',
          detalle: desc,
          descripcion: desc,
          debito: l.debito,
          credito: l.credito,
        };
      });

      const id = await this.notasRepo.insertarNota(tx, {
        fecha: d.fecha,
        observacion,
        idUsuario: actor.id,
        ahora,
        entidad,
      });
      await this.notasRepo.reemplazarLineas(tx, id, lineasNota, entidad);
      const existentes = await this.notasRepo.refsNota(tx, prueba.like);
      const ref = (armarConsecutivo(mascara, d.fecha, existentes) ?? prueba).ref;
      await this.notasRepo.cambiarEstado(tx, id, { estado: 10, idUsuario: actor.id, ahora, ref });
      // tipo_nota antes del asiento: los triggers de bloqueo lo evalúan como cierre_anual.
      await this.repositorio.marcarCierre(tx, id, d.desde, d.hasta);

      const contable = await this.periodos.fechaParaContabilizar(
        tx,
        entidad,
        d.fecha,
        TIPO_CIERRE_ANUAL,
        { idUsuario: actor.id, origen: ORIGEN, idDoc: id, docRef: ref },
      );
      if ('error' in contable) throw new ConflictException({ error: contable.error });
      const ids = [
        ...new Set(lineasNota.filter((l) => l.tipoTercero === 2).map((l) => l.idTercero)),
      ];
      try {
        await this.notasRepo.asiento(tx, {
          idNota: id,
          entidad,
          ref,
          fecha: `${contable.fecha} 00:00:00`,
          fechaDocumento: `${contable.original ?? contable.fecha} 00:00:00`,
          observacion,
          idUsuario: actor.id,
          lineas: lineasNota,
          codigosCliente: await this.notasRepo.codigosCliente(ids, tx),
        });
      } catch (err) {
        const msg = await this.periodos.mensajeDesdeError(entidad, err, 'generar el cierre fiscal');
        if (msg) throw new ConflictException({ error: msg });
        throw err;
      }
      await this.notas.auditar(
        tx,
        actor,
        id,
        fotoNota(null, [], [], empresa),
        empresa,
        ahora,
        'ficha',
      );
      return { id, ref, lineas: lineasNota.length };
    });
  }

  /**
   * Anula una nota de cierre: borra su asiento. Si el periodo 13 del año está cerrado, hay que
   * reabrirlo primero (como integros).
   */
  async anular(actor: UsuarioAutenticado, id: number): Promise<CierreFila[]> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    const empresa = await this.notas.empresa();
    await this.transacciones.ejecutar(async (tx) => {
      const c = await this.repositorio.cabecera(tx, id, actor.entity);
      if (!c) throw new NotFoundException({ error: 'La nota de cierre no existe.' });
      if (!c.esCierre) {
        throw new ConflictException({
          error: `La nota ${c.ref} no es un cierre fiscal: anúlela en Notas contables.`,
        });
      }
      if (c.estado === 20) throw new ConflictException({ error: 'Este cierre ya está anulado.' });
      if (c.estado === 10 && c.hasta) {
        const anio = Number(c.hasta.slice(0, 4));
        if ((await this.bloqueos.aniosConPeriodo13(actor.entity, anio, anio)).length > 0) {
          throw new ConflictException({
            error: `El periodo 13 (cierre anual) de ${anio} está cerrado: reábralo en Configuración › Bloqueos antes de anular el cierre.`,
          });
        }
      }
      const antes = await this.notas.foto(tx, id, empresa);
      try {
        await this.notasRepo.borrarAsiento(tx, id);
      } catch (err) {
        const msg = await this.periodos.mensajeDesdeError(
          actor.entity,
          err,
          'anular el cierre fiscal',
        );
        if (msg) throw new ConflictException({ error: msg });
        throw err;
      }
      await this.notasRepo.cambiarEstado(tx, id, { estado: 20, idUsuario: actor.id, ahora });
      await this.notas.auditar(tx, actor, id, antes, empresa, ahora, 'lista');
    });
    return this.repositorio.historial(actor.entity);
  }
}
