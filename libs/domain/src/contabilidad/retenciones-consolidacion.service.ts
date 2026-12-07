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
import { NotasContablesRepositorio } from './notas-contables.repositorio.js';
import { NotasContablesService } from './notas-contables.service.js';
import { CANDADO_NOTAS, NotasGeneradasService } from './notas-generadas.service.js';
import {
  armarDisponibles,
  type Disponible,
  lineasNotaConsolidacion,
  lineasRegistradas,
  NOMBRE_IMPUESTO,
  OPCIONES_SIN_CERTIFICADO,
  periodosDeclaracion,
  rangoPeriodo,
  revisarSeleccion,
  type SinCertificado,
  type SoporteFila,
  TEXTO_SOPORTE,
} from './retenciones-consolidacion.reglas.js';
import {
  type Consolidacion,
  type LineaConsolidada,
  RetencionesConsolidacionRepositorio,
} from './retenciones-consolidacion.repositorio.js';
import {
  claveFila,
  textoPeriodo,
  TIPO_NOTA_CONSOLIDACION,
  TIPOS_RETENCION,
  type TipoRetencion,
} from './retenciones-recibidas.reglas.js';
import { RetencionesRecibidasRepositorio } from './retenciones-recibidas.repositorio.js';
import { RetencionesRecibidasService } from './retenciones-recibidas.service.js';

const ORIGEN = 'retenciones-consolidacion-web';

const C = {
  sinCertificado: 'INTEGROS_RET_SIN_CERTIFICADO',
  icaSiguientes: 'INTEGROS_RET_ICA_PERIODOS_SIGUIENTES',
  tarjetas: 'INTEGROS_RET_TARJETAS',
  cuenta: (t: TipoRetencion) => `INTEGROS_RET_CUENTA_${t.toUpperCase()}`,
  tercero: (t: TipoRetencion) => `INTEGROS_RET_TERCERO_${t.toUpperCase()}`,
};
const NOMBRES_CONFIG = [
  C.sinCertificado,
  C.icaSiguientes,
  C.tarjetas,
  ...TIPOS_RETENCION.flatMap((t) => [C.cuenta(t), C.tercero(t)]),
];

const tipo = z.enum(TIPOS_RETENCION, { error: 'Elija el impuesto' });
const anio = z.coerce
  .number({ error: 'Año inválido' })
  .int({ error: 'Año inválido' })
  .min(2000, { error: 'Año inválido' })
  .max(2100, { error: 'Año inválido' });
const idOpcional = z.preprocess(
  (v) => (v === '' || v === null || v === undefined ? 0 : v),
  z.coerce.number().int().min(0),
);
const monto = z.preprocess(
  (v) => (typeof v === 'number' ? String(v) : v),
  z
    .string()
    .trim()
    .regex(/^\d{1,15}(\.\d{1,2})?$/, 'Valor inválido (use punto decimal y hasta 2 decimales)'),
);

const ESQUEMA_PERIODOS = z.object({ tipo, anio }).strict();
const ESQUEMA_DISPONIBLES = z
  .object({ tipo, periodo: z.string().trim().max(16), idCiudad: idOpcional })
  .strict();
const ESQUEMA_LISTA = z
  .object({
    anio,
    tipo: z.preprocess((v) => (v === '' ? undefined : v), tipo.optional()),
  })
  .strict();
const ESQUEMA_CONSOLIDAR = z
  .object({
    tipo,
    periodo: z.string().trim().max(16),
    idCiudad: idOpcional,
    fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida'),
    numeroDeclaracion: z.string().trim().max(64).default(''),
    nota: z.string().trim().max(2000).default(''),
    confirmarAvisos: z.boolean().default(false),
    lineas: z
      .array(
        z
          .object({
            idTercero: z.coerce.number().int().min(0),
            cuenta: z.string().trim().min(1).max(32),
            idCiudad: idOpcional,
            periodoOrigen: z.string().trim().min(1).max(16),
            valor: monto,
          })
          .strict(),
      )
      .max(5000),
  })
  .strict();
const cuentaOpcional = z
  .string()
  .trim()
  .regex(/^(\d{1,10})?$/, 'Elija una cuenta del plan de cuentas')
  .default('');
const ESQUEMA_CONFIG = z
  .object({
    sinCertificado: z.enum(OPCIONES_SIN_CERTIFICADO, { error: 'Opción no válida' }),
    icaPeriodosSiguientes: z.coerce
      .number({ error: 'Número inválido' })
      .int({ error: 'Número inválido' })
      .min(0, { error: 'Entre 0 y 12' })
      .max(12, { error: 'Entre 0 y 12' }),
    cuentas: z.object({ renta: cuentaOpcional, iva: cuentaOpcional, ica: cuentaOpcional }).strict(),
    terceros: z.object({ renta: idOpcional, iva: idOpcional, ica: idOpcional }).strict(),
    /** INTEGROS_RET_TARJETAS: liquidaciones de tarjetas (sin el campo no se cambia). */
    tarjetas: z.boolean({ error: 'Valor inválido' }).optional(),
  })
  .strict();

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

const fechaReal = (f: string) => {
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
};

export interface ConfigConsolidacion {
  sinCertificado: SinCertificado;
  icaPeriodosSiguientes: number;
  /** Retenciones de tarjetas encendidas (INTEGROS_RET_TARJETAS). */
  tarjetas: boolean;
  cuentas: Record<TipoRetencion, { codigo: string; nombre: string | null } | null>;
  terceros: Record<TipoRetencion, { id: number; nombre: string; nit: string } | null>;
}

export interface ConsolidacionVista extends Consolidacion {
  periodoTexto: string;
  municipio: string;
}

export interface LineaConsolidadaVista extends LineaConsolidada {
  periodoTexto: string;
  municipio: string;
  soporteTexto: string;
}

/**
 * Consolidación de las retenciones que le practicaron (fase 2 de api_retencionesrecibidas):
 * configuración, retenciones disponibles para la declaración de un periodo, consolidar (nota
 * contable validada con su asiento), historial, detalle y anular.
 *
 * Corrige integros: consolida bajo candado y relee lo ya consolidado dentro de la transacción (dos
 * consolidaciones simultáneas podían usar el mismo saldo); montos exactos; la nota se contabiliza
 * con los controles de bloqueo de periodos (fecha y asiento); la fecha de la declaración debe ser
 * real y no anterior al periodo; las cuentas del impuesto por pagar deben existir, estar activas y
 * ser auxiliares, y el tercero debe existir (integros solo revisaba que la cuenta existiera); una
 * misma retención no puede venir dos veces. La numeración de notas por tipo
 * (INTEGROS_NOTACONTABLE_MASCARA_POR_TIPO) aún no la maneja la web: con ella activa se consolida en
 * integros.
 */
@Injectable()
export class RetencionesConsolidacionService {
  constructor(
    private readonly repositorio: RetencionesConsolidacionRepositorio,
    private readonly retenciones: RetencionesRecibidasRepositorio,
    private readonly conciliacion: RetencionesRecibidasService,
    private readonly notasRepo: NotasContablesRepositorio,
    private readonly notas: NotasContablesService,
    private readonly generadas: NotasGeneradasService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private async valoresConfig(entidad: number): Promise<Map<string, string>> {
    const filas = await this.constantes.deEntidad(NOMBRES_CONFIG, entidad);
    return new Map(filas.map((f) => [f.nombre, f.valor.trim()]));
  }

  async config(actor: UsuarioAutenticado): Promise<ConfigConsolidacion> {
    const v = await this.valoresConfig(actor.entity);
    const sin = v.get(C.sinCertificado) ?? '';
    const ica = Number.parseInt(v.get(C.icaSiguientes) ?? '', 10);
    const codigos = TIPOS_RETENCION.map((t) => v.get(C.cuenta(t)) ?? '');
    const ids = TIPOS_RETENCION.map((t) => Number(v.get(C.tercero(t)) || 0));
    const [puc, terceros] = await Promise.all([
      this.notasRepo.cuentas(codigos.filter((c) => c !== '')),
      this.retenciones.terceros(ids),
    ]);
    const cuentas = {} as ConfigConsolidacion['cuentas'];
    const ters = {} as ConfigConsolidacion['terceros'];
    TIPOS_RETENCION.forEach((t, i) => {
      const c = codigos[i] ?? '';
      cuentas[t] = c ? { codigo: c, nombre: puc.get(c)?.nombre ?? null } : null;
      const id = ids[i] ?? 0;
      const ter = terceros.get(id);
      ters[t] = id > 0 ? { id, nombre: ter?.nombre ?? `#${id}`, nit: ter?.nit ?? '' } : null;
    });
    return {
      sinCertificado: (OPCIONES_SIN_CERTIFICADO as readonly string[]).includes(sin)
        ? (sin as SinCertificado)
        : 'avisar',
      icaPeriodosSiguientes: Number.isFinite(ica) ? Math.max(0, Math.min(12, ica)) : 2,
      tarjetas: (Number.parseInt(v.get(C.tarjetas) ?? '', 10) || 0) !== 0,
      cuentas,
      terceros: ters,
    };
  }

  /** La cuenta existe en el PUC, está activa y es auxiliar. */
  private async revisarCuenta(codigo: string, que: string): Promise<string> {
    const c = (await this.notasRepo.cuentas([codigo])).get(codigo);
    if (!c) {
      throw new BadRequestException({
        error: `La cuenta ${codigo} de ${que} no existe en el plan de cuentas.`,
      });
    }
    if (!c.activa) {
      throw new BadRequestException({ error: `La cuenta ${codigo} de ${que} está inactiva.` });
    }
    if (c.conHijas) {
      throw new BadRequestException({
        error: `La cuenta ${codigo} de ${que} tiene subcuentas; use una cuenta auxiliar.`,
      });
    }
    return c.nombre;
  }

  async guardarConfig(actor: UsuarioAutenticado, entrada: unknown): Promise<ConfigConsolidacion> {
    const d = validar(ESQUEMA_CONFIG, entrada);
    for (const t of TIPOS_RETENCION) {
      if (d.cuentas[t] !== '') await this.revisarCuenta(d.cuentas[t], NOMBRE_IMPUESTO[t]);
      if (d.terceros[t] > 0 && !(await this.retenciones.terceroExiste(d.terceros[t]))) {
        throw new BadRequestException({
          error: `El tercero de ${NOMBRE_IMPUESTO[t]} no existe.`,
        });
      }
    }
    await this.transacciones.ejecutar(async (tx) => {
      const e = actor.entity;
      await this.constantes.guardar(tx, C.sinCertificado, d.sinCertificado, e);
      await this.constantes.guardar(tx, C.icaSiguientes, String(d.icaPeriodosSiguientes), e);
      if (d.tarjetas !== undefined) {
        await this.constantes.guardar(tx, C.tarjetas, d.tarjetas ? '1' : '0', e);
      }
      for (const t of TIPOS_RETENCION) {
        await this.constantes.guardar(tx, C.cuenta(t), d.cuentas[t], e);
        await this.constantes.guardar(
          tx,
          C.tercero(t),
          d.terceros[t] > 0 ? String(d.terceros[t]) : '',
          e,
        );
      }
    });
    return this.config(actor);
  }

  async periodosDeclaracion(entrada: unknown) {
    const d = validar(ESQUEMA_PERIODOS, entrada);
    return periodosDeclaracion(d.tipo, d.anio, await this.conciliacion.periodicidad());
  }

  buscarCuentas(q: unknown) {
    return this.notas.buscarCuentas(q);
  }

  /** getDisponibles. `ej` permite releer lo consolidado dentro de la transacción. */
  async disponibles(
    actor: UsuarioAutenticado,
    entrada: unknown,
    ej?: Parameters<RetencionesConsolidacionRepositorio['consolidadoPorLinea']>[2],
  ): Promise<Disponible[]> {
    const d = validar(ESQUEMA_DISPONIBLES, entrada);
    const periodicidad = await this.conciliacion.periodicidad();
    const rango = rangoPeriodo(d.tipo, d.periodo, periodicidad);
    if (!rango) {
      throw new BadRequestException({ error: 'Periodo de la declaración no válido.' });
    }
    const e = actor.entity;
    const anioDestino = Number(rango.hasta.slice(0, 4));
    const cfg = await this.config(actor);
    const [regAnterior, regActual, municipios, consolidado, concAnterior, concActual] =
      await Promise.all([
        this.retenciones.registrado(e, anioDestino - 1, d.tipo),
        this.retenciones.registrado(e, anioDestino, d.tipo),
        this.retenciones.municipiosPorCuenta(),
        this.repositorio.consolidadoPorLinea(e, d.tipo, ej),
        this.conciliacion.conciliacion(actor, {
          anio: String(anioDestino - 1),
          agrupar: 'periodo',
          tipo: d.tipo,
        }),
        this.conciliacion.conciliacion(actor, {
          anio: String(anioDestino),
          agrupar: 'periodo',
          tipo: d.tipo,
        }),
      ]);
    const lineas = lineasRegistradas({
      tipo: d.tipo,
      idCiudad: d.idCiudad,
      periodicidad,
      registrado: [...regAnterior, ...regActual],
      municipiosPorCuenta: municipios,
    });
    const soporte = new Map<string, SoporteFila>();
    for (const f of [...concAnterior, ...concActual]) {
      soporte.set(claveFila(f.idTercero, f.tipo, f.idCiudad, f.periodo), {
        certificado: f.certificado,
        estado: f.estado,
        estadoAuto: f.estadoAuto,
      });
    }
    const todas = [...lineas.values()];
    const [terceros, ciudades, puc] = await Promise.all([
      this.retenciones.terceros(todas.map((l) => l.idTercero)),
      this.retenciones.ciudades(todas.map((l) => l.idCiudad)),
      this.notasRepo.cuentas([...new Set(todas.map((l) => l.cuenta))]),
    ]);
    return armarDisponibles({
      tipo: d.tipo,
      periodo: d.periodo,
      periodicidad,
      icaSiguientes: cfg.icaPeriodosSiguientes,
      sinCertificado: cfg.sinCertificado,
      lineas,
      consolidado,
      soporte,
      terceros,
      ciudades,
      nombresCuentas: new Map([...puc].map(([k, v]) => [k, v.nombre])),
    });
  }

  /** postConsolidar: nota contable validada + consolidación, bajo el candado de las notas. */
  async consolidar(
    actor: UsuarioAutenticado,
    entrada: unknown,
  ): Promise<{ id: number; refNota: string; total: string }> {
    const d = validar(ESQUEMA_CONSOLIDAR, entrada);
    const periodicidad = await this.conciliacion.periodicidad();
    const rango = rangoPeriodo(d.tipo, d.periodo, periodicidad);
    if (!rango) {
      throw new BadRequestException({ error: 'Elija el impuesto y el periodo de la declaración.' });
    }
    if (d.tipo === 'ica' && d.idCiudad <= 0) {
      throw new BadRequestException({ error: 'Elija el municipio de la declaración de ICA.' });
    }
    if (!fechaReal(d.fecha)) throw new BadRequestException({ error: 'Fecha inválida.' });
    if (d.fecha < rango.desde) {
      throw new BadRequestException({
        error: `La fecha de la consolidación no puede ser anterior al periodo declarado (${rango.desde}).`,
      });
    }
    const e = actor.entity;
    const cfg = await this.config(actor);
    const destino = cfg.cuentas[d.tipo];
    const tercero = cfg.terceros[d.tipo];
    const impuesto = NOMBRE_IMPUESTO[d.tipo];
    if (!destino || !tercero) {
      throw new ConflictException({
        error: `Configure la cuenta del impuesto por pagar y el tercero de ${impuesto} en la pestaña Configuración.`,
      });
    }
    const nombreDestino = await this.revisarCuenta(destino.codigo, impuesto);
    if (!(await this.retenciones.terceroExiste(tercero.id))) {
      throw new ConflictException({
        error: `El tercero de ${impuesto} configurado ya no existe: cámbielo en Configuración.`,
      });
    }
    const numeracion = await this.generadas.numeracion('consolide en integros');
    const ahora = formatearFechaHora(this.reloj.ahora());
    const empresa = await this.notas.empresa();
    const texto = textoPeriodo(d.periodo);
    const observacion = `Consolidación de retenciones de ${impuesto} que le practicaron a la empresa · ${texto}${
      d.numeroDeclaracion ? ` · declaración ${d.numeroDeclaracion}` : ''
    }`;

    return this.transacciones.ejecutarConBloqueo(CANDADO_NOTAS, async (tx) => {
      const disponibles = await this.disponibles(
        actor,
        { tipo: d.tipo, periodo: d.periodo, idCiudad: d.idCiudad },
        tx,
      );
      const sel = revisarSeleccion(disponibles, d.lineas, numeracion.sinDecimales);
      if ('error' in sel) {
        throw sel.conflicto
          ? new ConflictException({ error: sel.error })
          : new BadRequestException({ error: sel.error });
      }
      if (sel.hayAvisos && !d.confirmarAvisos) {
        throw new ConflictException({
          error: 'Hay retenciones con avisos: confírmelas para continuar.',
          avisos: true,
        });
      }
      const lineasNota = lineasNotaConsolidacion({
        tipo: d.tipo,
        periodo: d.periodo,
        usar: sel.usar,
        total: sel.total,
        cuentaDestino: destino.codigo,
        nombreCuentaDestino: nombreDestino,
        terceroDestino: tercero.id,
      });

      const { idNota, ref } = await this.generadas.crearValidada(tx, actor, {
        numeracion,
        fecha: d.fecha,
        observacion,
        lineas: lineasNota,
        tipoNota: TIPO_NOTA_CONSOLIDACION,
        origen: ORIGEN,
        accion: 'consolidar las retenciones',
        empresa,
      });
      const id = await this.repositorio.insertar(tx, {
        entidad: e,
        tipo: d.tipo,
        periodo: d.periodo,
        idCiudad: d.tipo === 'ica' ? d.idCiudad : 0,
        fecha: d.fecha,
        total: sel.total,
        cuentaDestino: destino.codigo,
        terceroDestino: tercero.id,
        numeroDeclaracion: d.numeroDeclaracion || null,
        idNota,
        nota: d.nota || null,
        idUsuario: actor.id,
        ahora,
        lineas: sel.usar.map((u) => ({
          idTercero: u.idTercero,
          cuenta: u.cuenta,
          idCiudad: u.idCiudad,
          periodoOrigen: u.periodoOrigen,
          valor: u.valor,
          soporte: u.soporte,
        })),
      });
      return { id, refNota: ref, total: sel.total };
    });
  }

  async consolidaciones(
    actor: UsuarioAutenticado,
    entrada: unknown,
  ): Promise<ConsolidacionVista[]> {
    const d = validar(ESQUEMA_LISTA, entrada);
    const filas = await this.repositorio.listar(actor.entity, d.anio, d.tipo ?? null);
    const ciudades = await this.retenciones.ciudades(filas.map((f) => f.idCiudad));
    return filas.map((f) => ({
      ...f,
      periodoTexto: textoPeriodo(f.periodo),
      municipio: f.tipo === 'ica' ? (ciudades.get(f.idCiudad) ?? '') : '',
    }));
  }

  async detalle(actor: UsuarioAutenticado, id: number): Promise<LineaConsolidadaVista[]> {
    const filas = await this.repositorio.detalle(actor.entity, id);
    const ciudades = await this.retenciones.ciudades(filas.map((f) => f.idCiudad));
    return filas.map((f) => ({
      ...f,
      periodoTexto: textoPeriodo(f.periodoOrigen),
      municipio: ciudades.get(f.idCiudad) ?? '',
      soporteTexto: TEXTO_SOPORTE[f.soporte as keyof typeof TEXTO_SOPORTE] ?? f.soporte,
    }));
  }

  /**
   * postConsolidacionAnular: anula la nota (borra el asiento o, si su mes está cerrado, deja el
   * contrario con fecha de hoy) y libera las retenciones.
   */
  async anular(actor: UsuarioAutenticado, id: number): Promise<void> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const c = await this.repositorio.cabecera(tx, id, actor.entity);
      if (!c) throw new NotFoundException({ error: 'La consolidación no existe.' });
      if (c.estado !== 'activa') {
        throw new ConflictException({ error: 'La consolidación ya está anulada.' });
      }
      if (c.idNota) await this.notas.anularGenerada(tx, actor, c.idNota, ORIGEN);
      await this.repositorio.anular(tx, id, actor.id, ahora);
    });
  }
}
