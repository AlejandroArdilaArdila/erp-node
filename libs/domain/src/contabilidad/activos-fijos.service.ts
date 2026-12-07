import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, type LegacyEjecutor } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { armarConsecutivo } from '@erp/dolibarr';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type BaseCronograma,
  errorCronograma,
  fotoFichaActivo,
  generarCronograma,
  METODOS_ACTIVO,
  mismaBase,
  PREFIJOS_DEP_ACUMULADA,
  PREFIJOS_GASTO_DEP,
  VIDA_UTIL_MAXIMA,
} from './activos-fijos.reglas.js';
import {
  type ActivoEscritura,
  type ActivoGuardado,
  ActivosFijosRepositorio,
  type Opcion,
} from './activos-fijos.repositorio.js';
import {
  etiquetaMetodo,
  fotoDepreciacion,
  type PeriodoDepreciacion,
} from './depreciaciones.reglas.js';
import { DepreciacionesRepositorio } from './depreciaciones.repositorio.js';
import { diferencias, type Foto } from './informacion-tributaria.reglas.js';
import { NotasContablesRepositorio } from './notas-contables.repositorio.js';

export const CONST_MASCARA_ACTIVOS = 'INTEGROS_ACTIVOSFIJOS_MASCARA';
const CANDADO = 'activos-fijos-consecutivo';

const monto = (campo: string) =>
  z.preprocess(
    (v) => (typeof v === 'number' ? String(v) : v),
    z
      .string({ error: `${campo}: escriba un valor` })
      .trim()
      .regex(/^\d{1,13}(\.\d{1,2})?$/, `${campo}: use números con hasta 2 decimales`),
  );
const fechaOpcional = z.preprocess(
  (v) => (v === '' || v === undefined ? null : v),
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida')
    .refine((f) => {
      const d = new Date(`${f}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
    }, 'Fecha inválida')
    .nullable(),
);
const idOpcional = z.preprocess(
  (v) => (v === '' || v === undefined || v === 0 ? null : v),
  z.coerce.number().int().positive().nullable(),
);
const cuenta = (que: string) =>
  z
    .string({ error: `Elija la cuenta de ${que}` })
    .trim()
    .regex(/^\d{1,20}$/, `Elija la cuenta de ${que}`);

const ESQUEMA_ACTIVO = z
  .object({
    label: z
      .string({ error: 'Escriba el nombre del activo' })
      .trim()
      .min(1, 'Escriba el nombre del activo')
      .max(255, 'Máximo 255 caracteres'),
    descripcion: z.string().max(5000).default(''),
    fechaIngreso: fechaOpcional.default(null),
    vidaUtil: z.coerce
      .number({ error: 'Escriba la vida útil en meses' })
      .int('La vida útil va en meses enteros')
      .min(1, 'La vida útil debe ser mayor que cero')
      .max(VIDA_UTIL_MAXIMA, `Máximo ${VIDA_UTIL_MAXIMA} meses`),
    valor: monto('Valor'),
    salvamento: monto('Salvamento').default('0'),
    idResponsable: idOpcional.default(null),
    idCentroCosto: idOpcional.default(null),
    cuentaActivo: cuenta('activo'),
    cuentaDepAcumulada: cuenta('depreciación acumulada'),
    cuentaGasto: cuenta('gasto de depreciación'),
    esVehiculo: z.boolean().default(false),
    idVehiculo: idOpcional.default(null),
    esInmueble: z.boolean().default(false),
    idInmueble: idOpcional.default(null),
    aplicaPoliza: z.boolean().default(false),
    idPoliza: idOpcional.default(null),
    esMaquinaria: z.boolean().default(false),
    esComputo: z.boolean().default(false),
    metodo: z.enum(METODOS_ACTIVO, { error: 'Elija el método de depreciación' }),
    capacidad: z
      .preprocess((v) => (v === '' ? null : v), monto('Capacidad').nullable())
      .default(null),
    unidad: z.string().trim().max(30, 'Unidad: máximo 30 caracteres').default(''),
    fechaInicioDeprec: fechaOpcional.default(null),
    activo: z.boolean().default(true),
  })
  .strict();
export type EntradaActivo = z.input<typeof ESQUEMA_ACTIVO>;

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({ error: p ? `${p.message}.` : 'Datos inválidos.' });
  }
  return r.data;
}

export interface ActivoFijoVista {
  id: number;
  ref: string;
  label: string;
  tipos: string;
  esVehiculo: boolean;
  esInmueble: boolean;
  aplicaPoliza: boolean;
  esMaquinaria: boolean;
  esComputo: boolean;
  metodo: string;
  metodoTexto: string;
  responsable: string;
  centroCosto: string;
  fechaIngreso: string | null;
  vidaUtil: number;
  valor: string;
  depreciacionContabilizada: string;
  valorLibros: string;
  periodos: number;
  contabilizados: number;
  creador: string;
  estado: number;
  estadoTexto: string;
}

export interface FichaActivoFijo {
  activo: Omit<ActivoGuardado, 'idUbicacion'>;
  cronograma: PeriodoDepreciacion[];
  /** Por qué no se pueden cambiar los datos de la depreciación (o null si se puede). */
  bloqueo: string | null;
}

export interface CatalogosActivoFijo {
  responsables: Opcion[];
  centrosCosto: Opcion[];
  centroCostoObligatorio: boolean;
  cuentas: Array<{ codigo: string; nombre: string }>;
  prefijosDepAcumulada: string[];
  prefijosGasto: string[];
  vehiculos: Opcion[];
  inmuebles: Opcion[];
  polizas: Opcion[];
  /** INTEGROS_ACTIVOSFIJOS_MASCARA (sin ella no se pueden crear activos). */
  mascara: string;
}

const BLOQUEO =
  'El activo ya tiene depreciación contabilizada o unidades de producción registradas: no se pueden cambiar el valor, el salvamento, la vida útil, el método, la capacidad ni el mes de inicio de la depreciación. Revierta sus cuotas en Cierre fiscal › Depreciaciones para cambiarlos.';

const base = (
  a: {
    valor: string;
    salvamento: string;
    vidaUtil: number;
    metodo: string;
    fechaInicioDeprec: string | null;
    fechaIngreso: string | null;
    capacidad: string | null;
  },
  hoy: string,
): BaseCronograma => ({
  costo: a.valor,
  salvamento: a.salvamento,
  vidaUtil: a.vidaUtil,
  metodo: a.metodo,
  fechaInicio: a.fechaInicioDeprec ?? a.fechaIngreso ?? hoy,
  capacidad: a.capacidad,
});

/**
 * Activos fijos (api_activosfijos de integros: lista, ficha y saveActivoSF con su cronograma de
 * Depreciacion::guardarCronograma). Correcciones (detalle en docs/pendientes-equipo.md):
 *  - todo se valida antes de escribir y el activo y su cronograma van en la misma transacción
 *    (integros guardaba el activo aunque el cronograma fallara);
 *  - las cuentas deben existir, estar activas y no tener subcuentas; el responsable, el centro de
 *    costo, el vehículo, el inmueble y la póliza deben existir;
 *  - con depreciación contabilizada o unidades registradas no se cambia lo que define el
 *    cronograma (integros lo dejaba cambiar y el cronograma quedaba viejo); si eso no cambia, el
 *    cronograma no se regenera (integros lo borraba e insertaba igual, perdiendo las unidades);
 *  - la ubicación no se borra al editar (el formulario de integros no la manda y quedaba NULL);
 *  - la referencia se toma bajo candado (dos activos a la vez no repiten consecutivo).
 */
@Injectable()
export class ActivosFijosService {
  constructor(
    private readonly repositorio: ActivosFijosRepositorio,
    private readonly depreciaciones: DepreciacionesRepositorio,
    private readonly notas: NotasContablesRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  async lista(actor: UsuarioAutenticado): Promise<ActivoFijoVista[]> {
    const filas = await this.repositorio.lista(actor.entity);
    return filas.map((a) => {
      const tipos = [
        a.esVehiculo ? 'Vehículo' : '',
        a.esInmueble ? 'Inmueble' : '',
        a.esMaquinaria ? 'Maquinaria' : '',
        a.esComputo ? 'Cómputo' : '',
        a.aplicaPoliza ? 'Póliza' : '',
      ].filter(Boolean);
      const contabilizada = Decimal.desdeTexto(a.depreciacionContabilizada);
      return {
        id: a.id,
        ref: a.ref,
        label: a.label,
        tipos: tipos.join(', '),
        esVehiculo: a.esVehiculo === 1,
        esInmueble: a.esInmueble === 1,
        aplicaPoliza: a.aplicaPoliza === 1,
        esMaquinaria: a.esMaquinaria === 1,
        esComputo: a.esComputo === 1,
        metodo: a.metodo,
        metodoTexto: etiquetaMetodo(a.metodo),
        responsable: a.responsable ?? '',
        centroCosto: a.centroCosto ?? '',
        fechaIngreso: a.fechaIngreso,
        vidaUtil: a.vidaUtil,
        valor: Decimal.desdeTexto(a.valor).redondear(2).toString(),
        depreciacionContabilizada: contabilizada.redondear(2).toString(),
        valorLibros: Decimal.desdeTexto(a.valor).restar(contabilizada).redondear(2).toString(),
        periodos: a.periodos,
        contabilizados: a.contabilizados,
        creador: a.creador ?? '',
        estado: a.estado,
        estadoTexto: a.estado === 1 ? 'Activo' : 'Inactivo',
      };
    });
  }

  async catalogos(): Promise<CatalogosActivoFijo> {
    const [responsables, centrosCosto, cuentas, vehiculos, inmuebles, polizas, cfg] =
      await Promise.all([
        this.repositorio.responsables(),
        this.repositorio.centrosCosto(),
        this.repositorio.cuentasImputables(),
        this.repositorio.enlazables('integros_activosfijosvehiculos'),
        this.repositorio.enlazables('integros_activosfijosinmuebles'),
        this.repositorio.enlazables('integros_polizas'),
        this.constantes.valores([CONST_MASCARA_ACTIVOS, 'MAIN_INFO_COSTCENTER']),
      ]);
    return {
      responsables,
      centrosCosto,
      centroCostoObligatorio: (cfg.get('MAIN_INFO_COSTCENTER') ?? '') === '1',
      cuentas,
      prefijosDepAcumulada: PREFIJOS_DEP_ACUMULADA,
      prefijosGasto: PREFIJOS_GASTO_DEP,
      vehiculos,
      inmuebles,
      polizas,
      mascara: (cfg.get(CONST_MASCARA_ACTIVOS) ?? '').trim(),
    };
  }

  async ficha(actor: UsuarioAutenticado, id: number): Promise<FichaActivoFijo> {
    const a = await this.repositorio.activo(actor.entity, id);
    if (!a) throw new NotFoundException({ error: 'Activo fijo no encontrado.' });
    const [cronograma, uso] = await Promise.all([
      this.depreciaciones.cronograma(id),
      this.repositorio.usoCronograma(id),
    ]);
    const { idUbicacion: _u, ...activo } = a;
    return {
      activo,
      cronograma,
      bloqueo: uso.contabilizados > 0 || uso.conUnidades > 0 ? BLOQUEO : null,
    };
  }

  /** Revisa lo que no puede revisar zod: cuentas, registros enlazados y el cronograma. */
  private async revisar(d: z.output<typeof ESQUEMA_ACTIVO>, hoy: string): Promise<ActivoEscritura> {
    const codigos = [d.cuentaActivo, d.cuentaDepAcumulada, d.cuentaGasto];
    const cuentas = await this.notas.cuentas([...new Set(codigos)]);
    const nombres = ['del activo', 'de depreciación acumulada', 'de gasto de depreciación'];
    codigos.forEach((c, i) => {
      const info = cuentas.get(c);
      const que = nombres[i] ?? '';
      if (!info) {
        throw new BadRequestException({
          error: `La cuenta ${que} (${c}) no existe en el plan de cuentas.`,
        });
      }
      if (!info.activa)
        throw new BadRequestException({ error: `La cuenta ${que} (${c}) está inactiva.` });
      if (info.conHijas) {
        throw new BadRequestException({
          error: `La cuenta ${que} (${c}) tiene subcuentas; elija una cuenta auxiliar.`,
        });
      }
    });
    const cfg = await this.constantes.valores(['MAIN_INFO_COSTCENTER']);
    if ((cfg.get('MAIN_INFO_COSTCENTER') ?? '') === '1' && d.idCentroCosto === null) {
      throw new BadRequestException({ error: 'Elija el centro de costo.' });
    }
    const enlaces: Array<
      [number | null, Parameters<ActivosFijosRepositorio['existe']>[0], string]
    > = [
      [d.idResponsable, 'user', 'El responsable'],
      [d.idCentroCosto, 'integros_centros_costos', 'El centro de costo'],
      [d.esVehiculo ? d.idVehiculo : null, 'integros_activosfijosvehiculos', 'El vehículo'],
      [d.esInmueble ? d.idInmueble : null, 'integros_activosfijosinmuebles', 'El inmueble'],
      [d.aplicaPoliza ? d.idPoliza : null, 'integros_polizas', 'La póliza'],
    ];
    for (const [id, tabla, que] of enlaces) {
      if (id !== null && !(await this.repositorio.existe(tabla, id))) {
        throw new BadRequestException({ error: `${que} elegido no existe.` });
      }
    }
    const escritura: ActivoEscritura = {
      label: d.label,
      descripcion: d.descripcion,
      fechaIngreso: d.fechaIngreso,
      vidaUtil: d.vidaUtil,
      valor: d.valor,
      salvamento: d.salvamento,
      idResponsable: d.idResponsable,
      idCentroCosto: d.idCentroCosto,
      cuentaActivo: d.cuentaActivo,
      cuentaDepAcumulada: d.cuentaDepAcumulada,
      cuentaGasto: d.cuentaGasto,
      esVehiculo: d.esVehiculo ? 1 : 0,
      idVehiculo: d.esVehiculo ? (d.idVehiculo ?? 0) : 0,
      esInmueble: d.esInmueble ? 1 : 0,
      idInmueble: d.esInmueble ? (d.idInmueble ?? 0) : 0,
      aplicaPoliza: d.aplicaPoliza ? 1 : 0,
      idPoliza: d.aplicaPoliza ? (d.idPoliza ?? 0) : 0,
      esMaquinaria: d.esMaquinaria ? 1 : 0,
      esComputo: d.esComputo ? 1 : 0,
      metodo: d.metodo,
      capacidad: d.metodo === 'por_produccion' ? d.capacidad : null,
      unidad: d.unidad === '' ? null : d.unidad,
      fechaInicioDeprec: d.fechaInicioDeprec,
      estado: d.activo ? 1 : 0,
    };
    const error = errorCronograma(base(escritura, hoy));
    if (error) throw new BadRequestException({ error });
    return escritura;
  }

  /** integrosActivoFijoTabsFoto: la ficha y el cronograma con sus asientos. */
  private async foto(tx: LegacyEjecutor, id: number): Promise<Foto> {
    const a = await this.repositorio.foto(id, tx);
    if (!a) return new Map();
    const cuotas = await this.depreciaciones.cronograma(id, tx);
    const asientos = await this.depreciaciones.asientosPorCuenta(
      cuotas.filter((c) => c.estado === 1).map((c) => c.id),
      tx,
    );
    return new Map([...fotoFichaActivo(a), ...fotoDepreciacion(cuotas, asientos)]);
  }

  private async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    id: number,
    antes: Foto,
    ahora: string,
  ): Promise<void> {
    const cambios = diferencias(antes, await this.foto(tx, id));
    if (cambios.length === 0) return;
    await this.repositorio.auditoria(tx, { idActivo: id, idUsuario: actor.id, ahora, cambios });
  }

  /** saveActivoSF con rowid 0: referencia con la máscara, el activo y su cronograma. */
  async crear(
    actor: UsuarioAutenticado,
    entrada: unknown,
  ): Promise<FichaActivoFijo & { mensaje: string }> {
    const ahora = this.ahora();
    const hoy = ahora.slice(0, 10);
    const d = validar(ESQUEMA_ACTIVO, entrada);
    const escritura = await this.revisar(d, hoy);
    const cfg = await this.constantes.valores([CONST_MASCARA_ACTIVOS]);
    const mascara = (cfg.get(CONST_MASCARA_ACTIVOS) ?? '').trim();
    if (mascara === '') {
      throw new ConflictException({
        error: `Configure la numeración de los activos fijos (${CONST_MASCARA_ACTIVOS} en la configuración del módulo Integros, por ejemplo AF{mm}{yy}-{0000000}).`,
      });
    }
    const prueba = armarConsecutivo(mascara, hoy, []);
    if (!prueba) {
      throw new ConflictException({
        error: `La máscara de numeración ${mascara} no la maneja aún la aplicación web: cree el activo en integros.`,
      });
    }
    const id = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const existentes = await this.repositorio.refs(tx, prueba.like);
      const ref = (armarConsecutivo(mascara, hoy, existentes) ?? prueba).ref;
      const nuevo = await this.repositorio.insertar(tx, {
        ...escritura,
        ref,
        entidad: actor.entity,
        idUsuario: actor.id,
        ahora,
      });
      const guardado = await this.repositorio.activo(actor.entity, nuevo, tx);
      if (!guardado) throw new Error('El activo recién creado no se encontró.');
      await this.repositorio.reemplazarCronograma(tx, {
        idActivo: nuevo,
        entidad: actor.entity,
        periodos: generarCronograma(base(guardado, hoy)),
        ahora,
        idUsuario: actor.id,
      });
      await this.auditar(tx, actor, nuevo, new Map(), ahora);
      return nuevo;
    });
    return { ...(await this.ficha(actor, id)), mensaje: 'Activo fijo creado con su cronograma.' };
  }

  /** saveActivoSF con rowid: el activo y, si cambió lo que lo define, su cronograma. */
  async actualizar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<FichaActivoFijo & { mensaje: string }> {
    const ahora = this.ahora();
    const hoy = ahora.slice(0, 10);
    const d = validar(ESQUEMA_ACTIVO, entrada);
    const escritura = await this.revisar(d, hoy);
    const mensaje = await this.transacciones.ejecutar(async (tx) => {
      const actual = await this.repositorio.activo(actor.entity, id, tx, true);
      if (!actual) throw new NotFoundException({ error: 'Activo fijo no encontrado.' });
      const uso = await this.repositorio.usoCronograma(id, tx);
      // Sin fecha de ingreso queda la de hoy (CURDATE() de integros, también al editar).
      const nueva = base({ ...escritura, fechaIngreso: escritura.fechaIngreso ?? hoy }, hoy);
      const igual = mismaBase(base(actual, hoy), nueva);
      if (!igual && (uso.contabilizados > 0 || uso.conUnidades > 0)) {
        throw new ConflictException({ error: BLOQUEO });
      }
      const antes = await this.foto(tx, id);
      await this.repositorio.actualizar(tx, id, { ...escritura, idUsuario: actor.id });
      let texto = 'Activo fijo actualizado.';
      if (!igual || uso.periodos === 0) {
        const guardado = await this.repositorio.activo(actor.entity, id, tx);
        if (!guardado) throw new Error('El activo no se encontró al regenerar el cronograma.');
        await this.repositorio.reemplazarCronograma(tx, {
          idActivo: id,
          entidad: actor.entity,
          periodos: generarCronograma(base(guardado, hoy)),
          ahora,
          idUsuario: actor.id,
        });
        texto = 'Activo fijo actualizado; el cronograma se volvió a calcular.';
      }
      await this.auditar(tx, actor, id, antes, ahora);
      return texto;
    });
    return { ...(await this.ficha(actor, id)), mensaje };
  }
}
