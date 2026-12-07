import type { ReadStream } from 'node:fs';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  type CarpetaDocumentos,
  DocumentosService,
  nombreArchivoSeguro,
} from '@erp/domain/documentos';
import { formatearFechaHora, Reloj, type ValorXlsx } from '@erp/shared';
import { z } from 'zod';
import { bancoDeLinea, type CuentasConciliables } from './notas-banco.reglas.js';
import { DOC_TYPE_NOTA } from './notas-contables.reglas.js';
import { NotasContablesRepositorio } from './notas-contables.repositorio.js';
import { NotasContablesService } from './notas-contables.service.js';
import { CANDADO_NOTAS, NotasGeneradasService } from './notas-generadas.service.js';
import {
  mensajePeriodoCerrado,
  PeriodosCerradosService,
  rangoQueCubre,
} from './periodos-cerrados.service.js';
import { leerFilasArchivo } from './retenciones-archivos.reglas.js';
import { RetencionesRecibidasRepositorio } from './retenciones-recibidas.repositorio.js';
import {
  CAMPOS_TARJETA,
  type CampoTarjeta,
  type ColumnaLiquidacion,
  contenidoConcuerda,
  encabezadoLiquidacion,
  EXTENSIONES_PENDIENTE,
  type FilaLiquidacion,
  filasLiquidacion,
  type GrupoLiquidacion,
  gruposLiquidacion,
  lineasNotaTarjetas,
  type MapeoTarjeta,
  mapeoParaGuardar,
  mapeoSugerido,
  type MontosTarjeta,
  observacionLiquidacion,
  TIPO_NOTA_TARJETAS,
  totalesLiquidacion,
} from './retenciones-tarjetas.reglas.js';
import {
  type CargueTarjeta,
  type DatosRed,
  type RedTarjetaFila,
  RetencionesTarjetasRepositorio,
} from './retenciones-tarjetas.repositorio.js';

const ORIGEN = 'retenciones-tarjetas-web';
export const CONST_TARJETAS = 'INTEGROS_RET_TARJETAS';

type ArchivoSubido = { originalname: string; buffer: Buffer; size: number };

const CUENTAS_RED = [
  ['cuentaPuente', 'puente (tarjetas por cobrar)'],
  ['cuentaBanco', 'del banco donde abona'],
  ['cuentaComision', 'de la comisión'],
  ['cuentaIvaComision', 'del IVA de la comisión'],
  ['cuentaRetefuente', 'de retención en la fuente'],
  ['cuentaReteiva', 'de ReteIVA'],
  ['cuentaReteica', 'de ReteICA'],
] as const;
type CampoCuentaRed = (typeof CUENTAS_RED)[number][0];

const cuenta = z.string().trim().max(32, { error: 'Máximo 32 caracteres' }).default('');
const id = z.coerce.number({ error: 'Número inválido' }).int().min(0).default(0);
const ESQUEMA_RED = z
  .object({
    nombre: z.string().trim().max(100, { error: 'Máximo 100 caracteres' }).default(''),
    idTercero: id,
    idBancoBanco: id,
    idBancoPuente: id,
    cuentaPuente: cuenta,
    cuentaComision: cuenta,
    cuentaIvaComision: cuenta,
    cuentaRetefuente: cuenta,
    cuentaReteiva: cuenta,
    cuentaReteica: cuenta,
    idCiudadIca: id,
    agrupar: z.enum(['mes', 'dia'], { error: 'Elija mes o día' }).default('mes'),
    activo: z.boolean().default(true),
  })
  .strict();

const fechaOpcional = z
  .string()
  .trim()
  .regex(/^(\d{4}-\d{2}-\d{2})?$/, { error: 'Fecha inválida' })
  .default('');
const ESQUEMA_PENDIENTE = z.object({
  idRed: id,
  fechaDesde: fechaOpcional,
  fechaHasta: fechaOpcional,
  nota: z.string().trim().max(2000).default(''),
});

const verdadero = (v: unknown) => v === true || v === '1' || v === 'true';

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

export interface RedTarjetaVista extends Omit<RedTarjetaFila, 'mapeo'> {
  tieneMapeo: boolean;
  municipio: string;
  bancoAbono: string;
  bancoPuente: string;
  /** Saldo de la cuenta puente en el libro (debe quedar en cero). */
  saldoPuente: string;
  /** Código · nombre de cada cuenta configurada. */
  nombres: Partial<Record<CampoCuentaRed, string>>;
}

export interface LecturaLiquidacion {
  columnas: ColumnaLiquidacion[];
  /** Primeras filas debajo de los títulos: c<col> → texto. */
  muestra: Array<Record<string, string>>;
  mapeo: MapeoTarjeta;
  campos: readonly CampoTarjeta[];
  filaEncabezado: number;
}

export interface RevisionLiquidacion {
  filas: FilaLiquidacion[];
  notas: GrupoLiquidacion[];
  totales: MontosTarjeta;
  desde: string | null;
  hasta: string | null;
  ok: number;
  error: number;
  repetido: string;
}

/**
 * Retenciones de tarjetas (api_retencionestarjetas de integros, opcional con INTEGROS_RET_TARJETAS):
 * redes o bancos con sus cuentas y el cargue de sus liquidaciones (Excel o CSV con columnas que
 * se mapean una vez por red). Cada grupo de abonos (mes o día) genera una nota contable validada:
 * débito banco (neto), comisión, IVA de la comisión y retenciones, crédito a la cuenta puente
 * (bruto), todas con la red como tercero; el abono y la cuenta puente dejan su movimiento en el
 * banco. Las cuentas salen de la configuración de cada red.
 *
 * Corrige integros: montos exactos (y el peso de redondeo a la comisión, ver `filasLiquidacion`);
 * el cargue va bajo el candado de las notas y la revisión de repetidos se repite dentro de la
 * transacción con la red bloqueada (dos cargues simultáneos del mismo archivo duplicaban las
 * notas); una cuenta puente que comparten varios bancos exige elegir el banco o caja (integros
 * fallaba al validar la nota); el municipio de ICA debe existir; las fechas de una liquidación
 * pendiente deben ser reales y en orden; el tipo de archivo de una pendiente se revisa por su
 * contenido; el archivo se guarda después del commit (nada externo dentro de la transacción) y,
 * si falla, el cargue queda sin archivo y se avisa. La numeración de notas por tipo aún no la
 * maneja la web: con ella activa se carga en integros.
 */
@Injectable()
export class RetencionesTarjetasService {
  private readonly log = new Logger(RetencionesTarjetasService.name);

  constructor(
    private readonly repositorio: RetencionesTarjetasRepositorio,
    private readonly retenciones: RetencionesRecibidasRepositorio,
    private readonly notasRepo: NotasContablesRepositorio,
    private readonly notas: NotasContablesService,
    private readonly generadas: NotasGeneradasService,
    private readonly periodos: PeriodosCerradosService,
    private readonly documentos: DocumentosService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private carpeta(idCargue: number): CarpetaDocumentos {
    return {
      modulo: 'integros/retenciones_tarjetas',
      id: idCargue,
      tipoObjeto: 'integros_ret_tarjeta_cargue',
    };
  }

  /** INTEGROS_RET_TARJETAS de la entidad. */
  async activas(entidad: number): Promise<boolean> {
    const [f] = await this.constantes.deEntidad([CONST_TARJETAS], entidad);
    return (Number.parseInt(f?.valor ?? '', 10) || 0) !== 0;
  }

  private async exigirActivas(actor: UsuarioAutenticado): Promise<void> {
    if (!(await this.activas(actor.entity))) {
      throw new BadRequestException({
        error:
          'Las retenciones de tarjetas están apagadas: enciéndalas en la configuración de la consolidación.',
      });
    }
  }

  private async redOError(actor: UsuarioAutenticado, idRed: number): Promise<RedTarjetaFila> {
    const r = idRed > 0 ? await this.repositorio.red(idRed, actor.entity) : null;
    if (!r) throw new NotFoundException({ error: 'La red o banco no existe.' });
    return r;
  }

  // ── Redes ──

  async redes(actor: UsuarioAutenticado): Promise<RedTarjetaVista[]> {
    await this.exigirActivas(actor);
    const redes = await this.repositorio.redes(actor.entity);
    const codigos = redes.flatMap((r) => CUENTAS_RED.map(([c]) => r[c]).filter((c) => c !== ''));
    const [saldos, puc, ciudades, bancos] = await Promise.all([
      this.repositorio.saldos(
        actor.entity,
        redes.map((r) => r.cuentaPuente),
      ),
      this.notasRepo.cuentas([...new Set(codigos)]),
      this.retenciones.ciudades(redes.map((r) => r.idCiudadIca ?? 0)),
      this.repositorio.bancos(),
    ]);
    const banco = new Map(bancos.map((b) => [b.id, b.label]));
    return redes.map(({ mapeo, ...r }) => {
      const nombres: RedTarjetaVista['nombres'] = {};
      for (const [c] of CUENTAS_RED) {
        if (r[c] !== '') {
          const p = puc.get(r[c]);
          nombres[c] = p ? `${r[c]} · ${p.nombre}` : r[c];
        }
      }
      return {
        ...r,
        tieneMapeo: !!mapeo && Object.keys(mapeo).length > 0,
        municipio: r.idCiudadIca ? (ciudades.get(r.idCiudadIca) ?? '') : '',
        bancoAbono: r.idBancoBanco ? (banco.get(r.idBancoBanco) ?? `#${r.idBancoBanco}`) : '',
        bancoPuente: r.idBancoPuente ? (banco.get(r.idBancoPuente) ?? `#${r.idBancoPuente}`) : '',
        saldoPuente: saldos.get(r.cuentaPuente) ?? '0.00',
        nombres,
      };
    });
  }

  /** Cuentas bancarias y cajas abiertas con su cuenta contable (para el abono y la puente). */
  async bancos(actor: UsuarioAutenticado) {
    await this.exigirActivas(actor);
    return this.repositorio.bancos();
  }

  /** postRed: crea (id null) o modifica una red o banco. */
  async guardarRed(
    actor: UsuarioAutenticado,
    idRed: number | null,
    entrada: unknown,
  ): Promise<{ id: number }> {
    await this.exigirActivas(actor);
    const d = validar(ESQUEMA_RED, entrada);
    if (d.nombre === '')
      throw new BadRequestException({ error: 'Escriba el nombre de la red o banco.' });
    if (d.idTercero <= 0 || !(await this.retenciones.terceroExiste(d.idTercero))) {
      throw new BadRequestException({
        error: 'Elija el tercero de la red o banco (es quien practica las retenciones).',
      });
    }
    // El abono va a una cuenta bancaria: su cuenta contable es la del banco.
    const cuentaBanco =
      d.idBancoBanco > 0 ? await this.repositorio.cuentaDeBanco(d.idBancoBanco) : '';
    if (cuentaBanco === '') {
      throw new BadRequestException({
        error: 'Elija la cuenta bancaria donde la red abona (con su cuenta contable).',
      });
    }
    if (
      d.idBancoPuente > 0 &&
      (await this.repositorio.cuentaDeBanco(d.idBancoPuente)) !== d.cuentaPuente
    ) {
      throw new BadRequestException({
        error: 'El banco o caja de la cuenta puente debe tener esa misma cuenta contable.',
      });
    }
    const datos: DatosRed = {
      nombre: d.nombre,
      idTercero: d.idTercero,
      cuentaPuente: d.cuentaPuente,
      cuentaBanco,
      idBancoBanco: d.idBancoBanco,
      idBancoPuente: d.idBancoPuente > 0 ? d.idBancoPuente : null,
      cuentaComision: d.cuentaComision,
      cuentaIvaComision: d.cuentaIvaComision,
      cuentaRetefuente: d.cuentaRetefuente,
      cuentaReteiva: d.cuentaReteiva,
      cuentaReteica: d.cuentaReteica,
      idCiudadIca: d.idCiudadIca > 0 ? d.idCiudadIca : null,
      agrupar: d.agrupar,
      activo: idRed === null ? true : d.activo,
    };
    const codigos = CUENTAS_RED.map(([c]) => datos[c]).filter((c) => c !== '');
    const puc = await this.notasRepo.cuentas([...new Set(codigos)]);
    for (const [c, txt] of CUENTAS_RED) {
      if (datos[c] === '') continue;
      const p = puc.get(datos[c]);
      if (!p || !p.activa || p.conHijas) {
        throw new BadRequestException({ error: `La cuenta ${txt} no existe o no es auxiliar.` });
      }
    }
    if (datos.cuentaPuente === '') {
      throw new BadRequestException({ error: 'Elija la cuenta puente y la del banco.' });
    }
    if (datos.cuentaPuente === datos.cuentaBanco) {
      throw new BadRequestException({
        error: 'La cuenta puente y la del banco deben ser distintas.',
      });
    }
    if (datos.idCiudadIca && !(await this.repositorio.ciudadExiste(datos.idCiudadIca))) {
      throw new BadRequestException({ error: 'El municipio de la ReteICA no existe.' });
    }
    const errorBanco = this.errorBancos(
      datos,
      await this.notasRepo.cuentasConciliables([datos.cuentaPuente, datos.cuentaBanco]),
    );
    if (errorBanco) throw new BadRequestException({ error: errorBanco });

    const ahora = formatearFechaHora(this.reloj.ahora());
    const nuevo = await this.transacciones.ejecutar(async (tx) => {
      if (idRed === null) {
        return this.repositorio.insertarRed(tx, datos, actor.entity, actor.id, ahora);
      }
      const r = await this.repositorio.red(idRed, actor.entity, tx, true);
      if (!r) throw new NotFoundException({ error: 'La red o banco no existe.' });
      await this.repositorio.actualizarRed(tx, idRed, datos);
      return idRed;
    });
    return { id: nuevo };
  }

  /**
   * La cuenta del banco y la puente, si son de bancos conciliables, deben quedar con un banco
   * definido (la nota deja su movimiento en él).
   */
  private errorBancos(
    r: {
      cuentaPuente: string;
      cuentaBanco: string;
      idBancoBanco: number | null;
      idBancoPuente: number | null;
    },
    mapa: CuentasConciliables,
  ): string | null {
    const puente = bancoDeLinea(r.cuentaPuente, r.idBancoPuente, mapa);
    if ('error' in puente) {
      return `Cuenta puente: ${puente.error}`;
    }
    const banco = bancoDeLinea(r.cuentaBanco, r.idBancoBanco, mapa);
    if ('error' in banco) return `Cuenta del banco: ${banco.error}`;
    return null;
  }

  /** postRedEliminar: borra la red sin cargues; con cargues la desactiva. */
  async eliminarRed(actor: UsuarioAutenticado, idRed: number): Promise<{ desactivada: boolean }> {
    await this.exigirActivas(actor);
    return this.transacciones.ejecutar(async (tx) => {
      const r = await this.repositorio.red(idRed, actor.entity, tx, true);
      if (!r) throw new NotFoundException({ error: 'La red o banco no existe.' });
      if ((await this.repositorio.contarCargues(tx, idRed)) > 0) {
        await this.repositorio.desactivarRed(tx, idRed);
        return { desactivada: true };
      }
      await this.repositorio.eliminarRed(tx, idRed);
      return { desactivada: false };
    });
  }

  // ── Liquidaciones ──

  private archivo(a: ArchivoSubido | undefined): ArchivoSubido & { nombre: string } {
    if (!a || a.size === 0) {
      throw new BadRequestException({ error: 'Elija el archivo de la liquidación.' });
    }
    // multer entrega el nombre en latin1: se recupera el UTF-8 original.
    const nombre = nombreArchivoSeguro(Buffer.from(a.originalname, 'latin1').toString('utf8'));
    if (!nombre) throw new BadRequestException({ error: 'Nombre de archivo inválido.' });
    return { ...a, nombre };
  }

  private leer(a: ArchivoSubido & { nombre: string }): {
    crudas: ValorXlsx[][];
    indice: number;
    columnas: ColumnaLiquidacion[];
  } {
    try {
      const crudas = leerFilasArchivo(a.buffer, a.nombre);
      return { crudas, ...encabezadoLiquidacion(crudas) };
    } catch (e) {
      throw new BadRequestException({
        error: `${(e as Error).message} Si la liquidación está en PDF, guárdela como pendiente para registrarla a mano.`,
      });
    }
  }

  /** postLeer: columnas, primeras filas y mapeo sugerido para la red. */
  async leerLiquidacion(
    actor: UsuarioAutenticado,
    entrada: Record<string, unknown> | undefined,
    subido: ArchivoSubido | undefined,
  ): Promise<LecturaLiquidacion> {
    await this.exigirActivas(actor);
    const red = await this.redOError(actor, Number(entrada?.idRed) || 0);
    const { crudas, indice, columnas } = this.leer(this.archivo(subido));
    const muestra: LecturaLiquidacion['muestra'] = [];
    for (const celdas of crudas.slice(indice + 1)) {
      const f: Record<string, string> = {};
      for (const c of columnas) {
        const v = celdas[c.col];
        f[`c${c.col}`] = v === null || v === undefined ? '' : String(v);
      }
      muestra.push(f);
      if (muestra.length >= 8) break;
    }
    return {
      columnas,
      muestra,
      mapeo: mapeoSugerido(red.mapeo, columnas),
      campos: CAMPOS_TARJETA,
      filaEncabezado: indice + 1,
    };
  }

  private mapeo(v: unknown): MapeoTarjeta {
    let o: unknown = v;
    if (typeof v === 'string') {
      try {
        o = JSON.parse(v);
      } catch {
        o = null;
      }
    }
    const m: MapeoTarjeta = {};
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      for (const [campo, col] of Object.entries(o as Record<string, unknown>)) {
        if (!(CAMPOS_TARJETA as readonly string[]).includes(campo)) continue;
        if (col === null || col === '' || col === undefined) continue;
        const c = Number(col);
        if (Number.isInteger(c) && c >= 0) m[campo as CampoTarjeta] = c;
      }
    }
    if (m.fecha === undefined || m.bruto === undefined) {
      throw new BadRequestException({
        error: 'Indique al menos las columnas de fecha y de valor bruto.',
      });
    }
    return m;
  }

  /** Filas, notas por grupo y totales (sin escribir nada). */
  private async analizar(
    actor: UsuarioAutenticado,
    red: RedTarjetaFila,
    leido: { crudas: ValorXlsx[][]; indice: number },
    mapeo: MapeoTarjeta,
    decimales: number,
  ): Promise<Omit<RevisionLiquidacion, 'repetido'>> {
    const filas = filasLiquidacion(leido.crudas, leido.indice, mapeo, red, decimales);
    if (filas.length === 0) {
      throw new BadRequestException({
        error: 'El archivo no tiene filas con valores debajo de los títulos.',
      });
    }
    const notas = gruposLiquidacion(filas, red.agrupar);
    if (notas.length > 0 && (await this.periodos.modoSinContabilizar()) === 'rechazar') {
      const rangos = await this.periodos.rangos(actor.entity);
      for (const g of notas) {
        if (rangoQueCubre(rangos, g.fecha, DOC_TYPE_NOTA)) {
          g.bloqueado = mensajePeriodoCerrado(
            rangos,
            g.fecha,
            DOC_TYPE_NOTA,
            'registrar la liquidación',
          );
        }
      }
    }
    const ok = filas.filter((f) => f.estado === 'ok');
    const fechas = ok.map((f) => f.fecha).sort();
    return {
      filas,
      notas,
      totales: totalesLiquidacion(filas),
      desde: fechas[0] ?? null,
      hasta: fechas.at(-1) ?? null,
      ok: ok.length,
      error: filas.length - ok.length,
    };
  }

  private mensajeRepetido(fecha: string): string {
    return `Parece que esta liquidación ya se cargó el ${fecha} (mismas fechas y mismo valor bruto).`;
  }

  /**
   * postRevisar: vista previa con el mapeo de columnas y, con `confirmar`, genera las notas, el
   * cargue y guarda el mapeo en la red (y después el archivo). `forzar` carga aunque parezca
   * repetida.
   */
  async revisar(
    actor: UsuarioAutenticado,
    entrada: Record<string, unknown> | undefined,
    subido: ArchivoSubido | undefined,
  ): Promise<RevisionLiquidacion | { id: number; notas: string[]; aviso: string | null }> {
    await this.exigirActivas(actor);
    const e = actor.entity;
    const idRed = Number(entrada?.idRed) || 0;
    const red = await this.redOError(actor, idRed);
    if (!red.activo) throw new BadRequestException({ error: 'La red o banco está inactiva.' });
    const archivo = this.archivo(subido);
    const leido = this.leer(archivo);
    const mapeo = this.mapeo(entrada?.mapeo);
    const confirmar = verdadero(entrada?.confirmar);
    const numeracion = await this.generadas.numeracion('cargue la liquidación en integros');
    const decimales = numeracion.sinDecimales ? 0 : 2;
    const previa = await this.analizar(actor, red, leido, mapeo, decimales);
    let repetido = '';
    if (previa.desde && previa.hasta) {
      const f = await this.repositorio.cargueRepetido(
        idRed,
        previa.desde,
        previa.hasta,
        previa.totales.bruto,
      );
      if (f) repetido = this.mensajeRepetido(f);
    }
    if (!confirmar) return { ...previa, repetido };

    if (previa.ok === 0) {
      throw new BadRequestException({ error: 'No hay filas sin error para registrar.' });
    }
    const bloqueado = previa.notas.find((g) => g.bloqueado !== '');
    if (bloqueado) throw new ConflictException({ error: bloqueado.bloqueado });
    const maximo = await this.documentos.maximoBytes();
    if (archivo.size > maximo) {
      throw new PayloadTooLargeException({
        error: `El archivo supera el máximo permitido (${Math.round(maximo / 1024)} KB).`,
      });
    }
    const forzar = verdadero(entrada?.forzar);
    const nota = (typeof entrada?.nota === 'string' ? entrada.nota : '').trim().slice(0, 2000);
    const empresa = await this.notas.empresa();
    const ahora = formatearFechaHora(this.reloj.ahora());

    const r = await this.transacciones.ejecutarConBloqueo(CANDADO_NOTAS, async (tx) => {
      // La red bloqueada y el análisis otra vez con ella (pudo cambiar mientras tanto).
      const actual = await this.repositorio.red(idRed, e, tx, true);
      if (!actual) throw new NotFoundException({ error: 'La red o banco no existe.' });
      if (!actual.activo) {
        throw new BadRequestException({ error: 'La red o banco está inactiva.' });
      }
      const a = await this.analizar(actor, actual, leido, mapeo, decimales);
      const desde = a.desde ?? '';
      const hasta = a.hasta ?? '';
      const ya = await this.repositorio.cargueRepetido(idRed, desde, hasta, a.totales.bruto, tx);
      if (ya && !forzar) {
        throw new ConflictException({ error: this.mensajeRepetido(ya), repetido: true });
      }
      const errorBanco = this.errorBancos(
        actual,
        await this.notasRepo.cuentasConciliables([actual.cuentaPuente, actual.cuentaBanco], tx),
      );
      if (errorBanco) throw new BadRequestException({ error: `${actual.nombre}: ${errorBanco}` });
      const codigos = [
        actual.cuentaPuente,
        actual.cuentaBanco,
        actual.cuentaComision,
        actual.cuentaIvaComision,
        actual.cuentaRetefuente,
        actual.cuentaReteiva,
        actual.cuentaReteica,
      ].filter((c) => c !== '');
      const puc = await this.notasRepo.cuentas([...new Set(codigos)]);
      const nombres = new Map([...puc].map(([k, v]) => [k, v.nombre]));
      const ids: number[] = [];
      const refs: string[] = [];
      for (const g of a.notas) {
        const { idNota, ref } = await this.generadas.crearValidada(tx, actor, {
          numeracion,
          fecha: g.fecha,
          observacion: observacionLiquidacion(actual, g, nota),
          lineas: lineasNotaTarjetas(actual, g, nombres),
          tipoNota: TIPO_NOTA_TARJETAS,
          origen: ORIGEN,
          accion: 'registrar la liquidación',
          empresa,
        });
        ids.push(idNota);
        refs.push(ref);
      }
      const idCargue = await this.repositorio.insertarCargue(tx, {
        entidad: e,
        idRed,
        archivo: archivo.nombre,
        fechaDesde: a.desde,
        fechaHasta: a.hasta,
        filas: a.ok,
        montos: a.totales,
        idsNotas: ids,
        estado: 'contabilizado',
        nota: nota || null,
        idUsuario: actor.id,
        ahora,
      });
      // El mapeo queda por texto del encabezado: la próxima liquidación de la red se reconoce sola.
      await this.repositorio.guardarMapeo(tx, idRed, mapeoParaGuardar(mapeo, leido.columnas));
      return { idCargue, refs };
    });

    // El archivo después del commit (nada externo dentro de la transacción).
    let aviso: string | null = null;
    try {
      await this.documentos.subir(this.carpeta(r.idCargue), archivo, actor.id, e);
    } catch (err) {
      this.log.warn(`No se guardó el archivo del cargue ${r.idCargue}: ${(err as Error).message}`);
      await this.repositorio.ponerArchivo(r.idCargue, null).catch(() => undefined);
      aviso =
        'Las notas quedaron registradas, pero no se pudo guardar el archivo de la liquidación.';
    }
    return { id: r.idCargue, notas: r.refs, aviso };
  }

  /** postPendiente: guarda una liquidación que no se puede cargar para registrarla a mano. */
  async pendiente(
    actor: UsuarioAutenticado,
    entrada: unknown,
    subido: ArchivoSubido | undefined,
  ): Promise<{ id: number }> {
    await this.exigirActivas(actor);
    const d = validar(ESQUEMA_PENDIENTE, entrada);
    const red = await this.redOError(actor, d.idRed);
    const archivo = this.archivo(subido);
    const ext = archivo.nombre.includes('.')
      ? (archivo.nombre.split('.').pop()?.toLowerCase() ?? '')
      : '';
    if (!EXTENSIONES_PENDIENTE.includes(ext) || !contenidoConcuerda(ext, archivo.buffer)) {
      throw new BadRequestException({ error: 'El archivo debe ser PDF, Excel, CSV o imagen.' });
    }
    for (const f of [d.fechaDesde, d.fechaHasta]) {
      if (f !== '' && !fechaReal(f)) throw new BadRequestException({ error: 'Fecha inválida.' });
    }
    if (d.fechaDesde !== '' && d.fechaHasta !== '' && d.fechaDesde > d.fechaHasta) {
      throw new BadRequestException({
        error: 'La fecha inicial no puede ser posterior a la final.',
      });
    }
    const maximo = await this.documentos.maximoBytes();
    if (archivo.size > maximo) {
      throw new PayloadTooLargeException({
        error: `El archivo supera el máximo permitido (${Math.round(maximo / 1024)} KB).`,
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const id = await this.transacciones.ejecutar((tx) =>
      this.repositorio.insertarCargue(tx, {
        entidad: actor.entity,
        idRed: red.id,
        archivo: archivo.nombre,
        fechaDesde: d.fechaDesde || null,
        fechaHasta: d.fechaHasta || null,
        filas: 0,
        montos: null,
        idsNotas: [],
        estado: 'pendiente',
        nota: d.nota || null,
        idUsuario: actor.id,
        ahora,
      }),
    );
    try {
      await this.documentos.subir(this.carpeta(id), archivo, actor.id, actor.entity);
    } catch (err) {
      // Sin el archivo la pendiente no sirve: se descarta.
      await this.transacciones
        .ejecutar((tx) => this.repositorio.anularCargue(tx, id, actor.id, ahora))
        .catch(() => undefined);
      throw err;
    }
    return { id };
  }

  /** getCargues: liquidaciones del año. */
  async cargues(actor: UsuarioAutenticado, anio: unknown): Promise<CargueTarjeta[]> {
    await this.exigirActivas(actor);
    const a = Number(anio);
    const y = Number.isInteger(a) && a >= 2000 && a <= 2100 ? a : this.reloj.ahora().getFullYear();
    return this.repositorio.cargues(actor.entity, y);
  }

  async abrirArchivo(
    actor: UsuarioAutenticado,
    idCargue: number,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    await this.exigirActivas(actor);
    const c = await this.repositorio.cargue(idCargue, actor.entity);
    if (!c?.archivo) throw new NotFoundException({ error: 'La liquidación no tiene archivo.' });
    return this.documentos.abrir(this.carpeta(idCargue), c.archivo);
  }

  /**
   * postCargueAnular: anula sus notas (borra el asiento o, si su mes está cerrado, deja el
   * contrario con fecha de hoy) o descarta la liquidación pendiente.
   */
  async anular(actor: UsuarioAutenticado, idCargue: number): Promise<void> {
    await this.exigirActivas(actor);
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const c = await this.repositorio.cargue(idCargue, actor.entity, tx, true);
      if (!c) throw new NotFoundException({ error: 'El cargue no existe.' });
      if (c.estado === 'anulado') {
        throw new ConflictException({ error: 'El cargue ya está anulado.' });
      }
      for (const n of c.notas) await this.notas.anularGenerada(tx, actor, n.id, ORIGEN);
      await this.repositorio.anularCargue(tx, idCargue, actor.id, ahora);
    });
  }
}
