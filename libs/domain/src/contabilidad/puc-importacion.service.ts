import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { crearXlsx, formatearFechaHora, phpTrim, Reloj, type ValorXlsx } from '@erp/shared';
import { z } from 'zod';
import { diferencias, type Foto } from './informacion-tributaria.reglas.js';
import {
  type CuentaBasePuc,
  type CuentaNuevaPuc,
  codigosParaRevisar,
  ENCABEZADOS_COMPLETO,
  errorPadresCrear,
  type FilaArchivoAuxiliar,
  type FilaArchivoCompleto,
  filasAuxiliares,
  filasCompletas,
  fraccionTarifa,
  type ModoImportacionPuc,
  type PadreCrear,
  revisarAuxiliares,
  revisarCompleto,
  type RevisionAuxiliar,
  type RevisionCompleta,
} from './puc-importacion.reglas.js';
import { PucImportacionRepositorio, type ResumenPlanPuc } from './puc-importacion.repositorio.js';
import { PucRepositorio } from './puc.repositorio.js';
import { codigoPadre, fotoCuenta } from './puc.reglas.js';
import { leerFilasArchivo } from './retenciones-archivos.reglas.js';

type ArchivoSubido = { originalname: string; buffer: Buffer; size: number };
type Tx = Parameters<Parameters<TransaccionesLegado['ejecutar']>[0]>[0];

/** Tope de filas por archivo (el PUC completo de una empresa tiene unas 3.000 cuentas). */
export const MAX_FILAS_PUC = 20_000;

export type RevisionCompletaVista = Omit<RevisionCompleta, 'cuenta'>;

export interface RevisionImportacionPuc {
  modo: ModoImportacionPuc;
  /** Modo auxiliares. */
  auxiliares: RevisionAuxiliar[];
  /** Modo completo. */
  completas: RevisionCompletaVista[];
  /** Modo completo: cuentas que usa el sistema y no están en el archivo (impiden reemplazar). */
  faltantesEnUso: Array<{ codigo: string; nombre: string; donde: string[] }>;
}

export type EstadoLogPuc =
  'creada' | 'padre_creado' | 'actualizada' | 'omitida' | 'sin_padre' | 'invalida';

export interface ResultadoImportacionPuc {
  cargados: number;
  /** Ya registradas (con o sin cambios) y las que se crearon como padre. */
  repetidos: number;
  /** Sin padre o inválidas. */
  noCargados: number;
  nombresActualizados: number;
  padresCreados: number;
  log: Array<{
    codigo: string;
    nombre: string;
    padre: string | null;
    estado: EstadoLogPuc;
    mensaje: string;
  }>;
}

const texto = z.string().max(200).transform(phpTrim);
const ENTRADA = z.object({
  modo: z.literal('auxiliares'),
  actualizarNombres: z.boolean().default(false),
  filas: z
    .array(
      z.object({
        fila: z.number().int().min(2),
        codigo: texto,
        nombre: texto,
        /** UVT; sin él, la nueva hereda la del padre y la existente no cambia. */
        base: z.number().int().min(0).max(100_000_000).nullable().optional(),
        /** Porcentaje (11 = 11 %). */
        porcentaje: z.number().finite().min(0).max(100).nullable().optional(),
      }),
    )
    .min(1, 'El archivo no trae cuentas.')
    .max(MAX_FILAS_PUC),
  padresCrear: z
    .array(z.object({ codigo: texto, nombre: texto }))
    .max(MAX_FILAS_PUC)
    .default([]),
});

const MODO = z.enum(['auxiliares', 'completo'], { message: 'Elija el modo de importación.' });

/** integrosPucPlanTabsFoto. */
function fotoPlan(r: ResumenPlanPuc): Foto {
  const f: Foto = new Map();
  f.set('total', { etiqueta: 'Cantidad de cuentas', valor: String(r.total) });
  f.set('activas', { etiqueta: 'Cuentas activas', valor: String(r.activas) });
  f.set('ocultas', { etiqueta: 'Cuentas ocultas (no imputables)', valor: String(r.ocultas) });
  f.set('huella', {
    etiqueta: 'Contenido del plan (huella)',
    valor: createHash('md5').update(r.huella).digest('hex').slice(0, 8),
  });
  return f;
}

const mensajeValidacion = (e: z.ZodError) => e.issues[0]?.message ?? 'Datos no válidos.';

/**
 * Plan de cuentas desde y hacia Excel (puc_conf.php?importar=1|2|3 y
 * api_integrosconf::cargarArchivo de integros): plantilla, exportación, revisión del archivo e
 * importación en modo auxiliares o completo. Todo lo que se escribe va en una transacción con su
 * auditoría (cada cuenta creada o cambiada y el resumen del plan).
 *
 * Corrige integros: la importación no confía en lo que calcula el navegador (padre, tipo, grupo,
 * repetida, sin padre…); el servidor vuelve a revisar el archivo contra la base dentro de la
 * transacción.
 */
@Injectable()
export class PucImportacionService {
  constructor(
    private readonly repositorio: PucImportacionRepositorio,
    private readonly puc: PucRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /** Plantilla de Excel: la de 15 columnas de integros o la de auxiliares (código y nombre). */
  plantilla(modo: unknown): Buffer {
    const m = MODO.safeParse(modo ?? 'completo');
    if (!m.success) throw new BadRequestException({ error: mensajeValidacion(m.error) });
    const encabezado = (t: string) => ({
      v: t,
      estilo: {
        negrita: true,
        tamano: 13,
        color: 'FFFFFF',
        fondo: '03A0A0',
        vertical: 'centro' as const,
        borde: true,
      },
    });
    if (m.data === 'auxiliares') {
      return crearXlsx([
        {
          nombre: 'PUC',
          anchos: [18, 50],
          fijarFila: 1,
          filas: [
            { celdas: ['Código', 'Nombre'].map(encabezado) },
            { celdas: [{ v: '11050501' }, { v: 'CAJA GENERAL PRINCIPAL' }] },
          ],
        },
      ]);
    }
    const ejemplo = ['Integros365', '11', 'DISPONIBLE', '', '4', '1', '1', '0', '0', '0', '0'];
    return crearXlsx([
      {
        nombre: 'PUC',
        anchos: ENCABEZADOS_COMPLETO.map((t) => Math.max(14, t.length + 2)),
        fijarFila: 1,
        filas: [
          { celdas: ENCABEZADOS_COMPLETO.map(encabezado) },
          { celdas: ejemplo.map((v) => ({ v })) },
        ],
      },
    ]);
  }

  /** El PUC completo en Excel (puc_conf.php?importar=3). */
  async exportar(): Promise<Buffer> {
    const filas = await this.repositorio.exportacion();
    const encabezado = (t: string) => ({
      v: t,
      estilo: {
        negrita: true,
        tamano: 11,
        color: 'FFFFFF',
        fondo: '03A0A0',
        horizontal: 'centro' as const,
      },
    });
    return crearXlsx([
      {
        nombre: 'PUC',
        anchos: [14, 50, 40, 30, 24, 24, 12, 10, 10],
        fijarFila: 1,
        filas: [
          {
            celdas: [
              'Código',
              'Nombre',
              'Cuenta padre',
              'Grupo de la cuenta',
              'Tipo de cuenta',
              'Clasificación',
              'Tarifa (%)',
              'Base UVT',
              'Estado',
            ].map(encabezado),
          },
          ...filas.map((f) => ({
            celdas: [
              { v: f.codigo },
              { v: f.nombre },
              { v: f.nombrePadre ?? '' },
              { v: f.grupo ?? '' },
              { v: f.tipo ?? '' },
              { v: f.clasificacion ?? '' },
              // Corrige integros: la columna dice «Tarifa (%)» pero llevaba la fracción (0,11);
              // va con formato de porcentaje (11,00 %), con el mismo valor.
              { v: f.porcentaje, estilo: { formato: 'porcentaje' as const } },
              { v: f.base },
              { v: f.activa ? 'Activo' : 'Inactivo' },
            ],
          })),
        ],
      },
    ]);
  }

  /** Lee el archivo y lo revisa contra la base, sin escribir nada (la vista previa de integros). */
  async revisar(
    archivo: ArchivoSubido | undefined,
    modo: unknown,
  ): Promise<RevisionImportacionPuc> {
    const m = MODO.safeParse(modo);
    if (!m.success) throw new BadRequestException({ error: mensajeValidacion(m.error) });
    const crudas = this.leer(archivo);
    if (m.data === 'auxiliares') {
      const filas = filasAuxiliares(crudas);
      this.validarCantidad(filas.length);
      return {
        modo: 'auxiliares',
        auxiliares: await this.revisarAux(filas, []),
        completas: [],
        faltantesEnUso: [],
      };
    }
    const filas = filasCompletas(crudas);
    if (!filas) {
      throw new BadRequestException({
        error: 'Las columnas del archivo no corresponden a la plantilla de 15 columnas.',
      });
    }
    this.validarCantidad(filas.length);
    const actuales = await this.repositorio.cuentas(null);
    const revision = await this.revisarComp(filas, actuales);
    return {
      modo: 'completo',
      auxiliares: [],
      completas: revision.map(({ cuenta: _c, ...r }) => r),
      faltantesEnUso: await this.faltantesEnUso(filas, actuales),
    };
  }

  /** Importa los auxiliares revisados (cargarArchivo de integros en modo auxiliares). */
  async importar(actor: UsuarioAutenticado, entrada: unknown): Promise<ResultadoImportacionPuc> {
    const e = ENTRADA.safeParse(entrada);
    if (!e.success) throw new BadRequestException({ error: mensajeValidacion(e.error) });
    return this.importarAuxiliares(actor, e.data, formatearFechaHora(this.reloj.ahora()));
  }

  /**
   * Reemplaza todo el plan con la plantilla de 15 columnas (cargarArchivo en modo completo). Llega
   * el mismo archivo que se revisó, con la confirmación explícita.
   */
  async reemplazar(
    actor: UsuarioAutenticado,
    archivo: ArchivoSubido | undefined,
    confirmar: unknown,
  ): Promise<ResultadoImportacionPuc> {
    if (confirmar !== true && confirmar !== '1' && confirmar !== 'true') {
      throw new BadRequestException({ error: 'Confirme que reemplaza todo el plan de cuentas.' });
    }
    const filas = filasCompletas(this.leer(archivo));
    if (!filas) {
      throw new BadRequestException({
        error: 'Las columnas del archivo no corresponden a la plantilla de 15 columnas.',
      });
    }
    this.validarCantidad(filas.length);
    return this.importarCompleto(actor, filas, formatearFechaHora(this.reloj.ahora()));
  }

  /* ------------------------------------------------------------------------------------------ */

  private leer(archivo: ArchivoSubido | undefined): ValorXlsx[][] {
    if (!archivo || archivo.size === 0) {
      throw new BadRequestException({ error: 'Elija el archivo de Excel con las cuentas.' });
    }
    try {
      const nombre = Buffer.from(archivo.originalname, 'latin1').toString('utf8');
      return leerFilasArchivo(archivo.buffer, nombre);
    } catch (err) {
      throw new BadRequestException({ error: (err as Error).message });
    }
  }

  private validarCantidad(n: number): void {
    if (n === 0) throw new BadRequestException({ error: 'El archivo no trae cuentas.' });
    if (n > MAX_FILAS_PUC) {
      throw new BadRequestException({
        error: `El archivo trae ${n} cuentas; el máximo es ${MAX_FILAS_PUC}.`,
      });
    }
  }

  private async revisarAux(
    filas: FilaArchivoAuxiliar[],
    padres: PadreCrear[],
    tx?: Tx,
  ): Promise<RevisionAuxiliar[]> {
    const existentes = await this.repositorio.cuentas(
      codigosParaRevisar([...filas.map((f) => f.codigo), ...padres.map((p) => p.codigo)]),
      tx,
    );
    return revisarAuxiliares(filas, existentes, new Map(padres.map((p) => [p.codigo, p])));
  }

  private async revisarComp(
    filas: FilaArchivoCompleto[],
    actuales: ReadonlyMap<string, CuentaBasePuc>,
  ): Promise<RevisionCompleta[]> {
    const catalogos = await this.repositorio.idsCatalogos();
    const terceros = await this.repositorio.tercerosExistentes([
      ...new Set(filas.map((f) => Number(f.tercero)).filter((n) => Number.isInteger(n) && n > 0)),
    ]);
    return revisarCompleto(filas, { ...catalogos, terceros }, actuales);
  }

  private async faltantesEnUso(
    filas: FilaArchivoCompleto[],
    actuales: ReadonlyMap<string, CuentaBasePuc>,
    tx?: Tx,
  ): Promise<RevisionImportacionPuc['faltantesEnUso']> {
    const enArchivo = new Set(filas.map((f) => f.codigo));
    const enUso = await this.repositorio.codigosEnUso(tx);
    return [...enUso]
      .filter(([c]) => actuales.has(c) && !enArchivo.has(c))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([codigo, donde]) => ({ codigo, nombre: actuales.get(codigo)?.nombre ?? '', donde }));
  }

  /**
   * Corrige integros:
   *  - El TRUNCATE de integros falla en las bases con la llave de llx_formatos_exogenas (integros no
   *    lo revisa) y la importación inserta el plan nuevo encima del viejo: todo queda duplicado. Y
   *    donde sí funciona, confirma solo y no se deshace si una cuenta falla. Aquí todo va en la
   *    transacción y las cuentas que siguen conservan su rowid.
   *  - No se hace si alguna fila tiene errores ni si deja sin cuenta lo que el sistema usa
   *    (movimientos, plantillas, bancos, retenciones, cuentas por defecto, exógenas…).
   */
  private async importarCompleto(
    actor: UsuarioAutenticado,
    filas: FilaArchivoCompleto[],
    ahora: string,
  ): Promise<ResultadoImportacionPuc> {
    return this.transacciones.ejecutar(async (tx) => {
      const actuales = await this.repositorio.cuentas(null, tx);
      const revision = await this.revisarComp(filas, actuales);
      const conError = revision.filter((r) => r.errores.length > 0);
      if (conError.length > 0) {
        const r = conError[0];
        throw new BadRequestException({
          error: `${conError.length} fila${conError.length === 1 ? '' : 's'} con errores. Fila ${r?.fila}: ${r?.errores[0]}`,
        });
      }
      const faltan = await this.faltantesEnUso(filas, actuales, tx);
      if (faltan.length > 0) {
        throw new ConflictException({
          error: `El archivo no trae ${faltan.length} cuenta${faltan.length === 1 ? '' : 's'} que usa el sistema (${faltan
            .slice(0, 5)
            .map((f) => `${f.codigo} en ${f.donde.join(', ')}`)
            .join('; ')}${faltan.length > 5 ? '…' : ''}).`,
        });
      }
      const antes = fotoPlan(await this.repositorio.resumenPlan(tx));
      // Las cuentas que siguen conservan su rowid (los formatos de exógenas apuntan a él); las
      // nuevas se insertan y las que no vienen en el archivo se borran.
      const cuentas = revision.map((r) => r.cuenta).filter((c): c is CuentaNuevaPuc => !!c);
      const ids = await this.repositorio.idsPorCodigo(tx);
      const primero = new Map<string, number>();
      for (const x of ids) if (!primero.has(x.codigo)) primero.set(x.codigo, x.id);
      const quedan = new Set<number>();
      const nuevas: CuentaNuevaPuc[] = [];
      for (const c of cuentas) {
        const id = primero.get(c.codigo);
        if (id === undefined) {
          nuevas.push(c);
          continue;
        }
        quedan.add(id);
        await this.repositorio.reemplazar(tx, id, c);
      }
      await this.repositorio.borrar(
        tx,
        ids.filter((x) => !quedan.has(x.id)).map((x) => x.id),
      );
      await this.repositorio.insertarVarias(tx, nuevas);
      const cambios = diferencias(antes, fotoPlan(await this.repositorio.resumenPlan(tx)));
      if (cambios.length > 0) {
        await this.repositorio.auditoria(tx, {
          modulo: 'puc_plan',
          id: actor.entity,
          idUsuario: actor.id,
          ahora,
          cambios,
        });
      }
      return {
        cargados: cuentas.length,
        repetidos: 0,
        noCargados: 0,
        nombresActualizados: 0,
        padresCreados: 0,
        log: cuentas.map((c) => ({
          codigo: c.codigo,
          nombre: c.nombre,
          padre: c.fk_cuenta_padre,
          estado: 'creada' as const,
          mensaje: 'Insertada.',
        })),
      };
    });
  }

  private async importarAuxiliares(
    actor: UsuarioAutenticado,
    e: z.infer<typeof ENTRADA>,
    ahora: string,
  ): Promise<ResultadoImportacionPuc> {
    const filas: FilaArchivoAuxiliar[] = e.filas.map((f) => ({
      fila: f.fila,
      codigo: f.codigo,
      nombre: f.nombre,
    }));
    const ajustes = new Map(e.filas.map((f) => [f.codigo, f]));
    return this.transacciones.ejecutar(async (tx) => {
      const planAntes = fotoPlan(await this.repositorio.resumenPlan(tx));
      const r: ResultadoImportacionPuc = {
        cargados: 0,
        repetidos: 0,
        noCargados: 0,
        nombresActualizados: 0,
        padresCreados: 0,
        log: [],
      };
      const codigos = codigosParaRevisar([
        ...filas.map((f) => f.codigo),
        ...e.padresCrear.map((p) => p.codigo),
      ]);
      const existentes = await this.repositorio.cuentas(codigos, tx);
      // Solo los padres que de verdad faltan (otro usuario pudo crearlos entre la revisión y ahora).
      const padres = e.padresCrear
        .filter((p) => !existentes.has(p.codigo))
        .sort((a, b) => a.codigo.length - b.codigo.length);
      const error = errorPadresCrear(padres, existentes);
      if (error) throw new BadRequestException({ error });

      /** Foto de antes de cada cuenta existente que se toca (una vez). */
      const tocadas = new Map<number, Foto>();
      const creadas: number[] = [];
      const tocar = async (id: number) => {
        if (tocadas.has(id) || creadas.includes(id)) return;
        tocadas.set(id, await this.foto(id, tx));
      };
      const padresHijos = new Set<string>();
      const heredada = (
        de: CuentaBasePuc,
        codigo: string,
        nombre: string,
        oculto: number,
      ): CuentaNuevaPuc => ({
        codigo,
        nombre,
        fk_cuenta_padre: de.codigo,
        fk_tipo_cuenta: de.idTipo,
        fk_grupo_cuenta: de.idGrupo,
        fk_clasificacion: de.idClasificacion,
        tercero: de.manejaTercero,
        inflacion: de.inflacion,
        oculto,
        moneda_extranjera: de.monedaExtranjera,
        fk_impuesto: de.impuesto,
        fk_tercero: de.idTercero,
        base: de.base,
        porcentaje: de.porcentaje,
        estado: 1,
        concepto_autorretencion: null,
      });
      const registrar = (c: CuentaNuevaPuc, id: number) =>
        existentes.set(c.codigo, {
          id,
          codigo: c.codigo,
          nombre: c.nombre,
          idTipo: c.fk_tipo_cuenta,
          idGrupo: c.fk_grupo_cuenta,
          idClasificacion: c.fk_clasificacion,
          tipo: null,
          grupo: null,
          manejaTercero: c.tercero,
          inflacion: c.inflacion,
          monedaExtranjera: c.moneda_extranjera,
          impuesto: c.fk_impuesto,
          idTercero: c.fk_tercero,
          base: c.base,
          porcentaje: c.porcentaje,
          oculto: c.oculto,
          estado: c.estado,
          conceptoAutorretencion: null,
        });

      // 1. Los padres faltantes: cuelgan de su padre inmediato, heredan y quedan no imputables.
      const revisionInicial = revisarAuxiliares(
        filas,
        existentes,
        new Map(padres.map((p) => [p.codigo, p])),
      );
      const creadosComoPadre = new Set<string>();
      for (const p of padres) {
        const de = existentes.get(codigoPadre(p.codigo) ?? '');
        if (!de) throw new BadRequestException({ error: `La cuenta ${p.codigo} no tiene padre.` });
        const c = heredada(de, p.codigo, p.nombre, 1);
        const id = await this.repositorio.insertar(tx, c);
        registrar(c, id);
        creadas.push(id);
        creadosComoPadre.add(p.codigo);
        padresHijos.add(de.codigo);
        r.padresCreados++;
        r.log.push({
          codigo: p.codigo,
          nombre: p.nombre,
          padre: de.codigo,
          estado: 'padre_creado',
          mensaje: `Cuenta padre creada bajo ${de.codigo}.`,
        });
      }

      // 2. Las filas del archivo, en su orden.
      for (const v of revisionInicial) {
        const ajuste = ajustes.get(v.codigo);
        const log = (estado: EstadoLogPuc, mensaje: string) =>
          r.log.push({ codigo: v.codigo, nombre: v.nombre, padre: v.padre, estado, mensaje });
        if (v.estado === 'invalida' || v.estado === 'sin_padre') {
          r.noCargados++;
          log(v.estado, v.observacion);
          continue;
        }
        if (creadosComoPadre.has(v.codigo)) {
          r.repetidos++;
          log('omitida', 'Creada como cuenta padre en esta importación.');
          continue;
        }
        const existe = v.estado === 'existe' ? existentes.get(v.codigo) : undefined;
        if (existe) {
          const cambios: { nombre?: string; base?: number; porcentaje?: number } = {};
          const mensajes: string[] = [];
          if (
            e.actualizarNombres &&
            v.nombre !== '' &&
            v.nombre.toLowerCase() !== phpTrim(existe.nombre).toLowerCase()
          ) {
            cambios.nombre = v.nombre;
            mensajes.push(`Nombre: "${existe.nombre}" → "${v.nombre}"`);
            r.nombresActualizados++;
          }
          if (ajuste?.base !== undefined && ajuste.base !== null && ajuste.base !== existe.base) {
            cambios.base = ajuste.base;
            mensajes.push(`Base: ${existe.base} → ${ajuste.base}`);
          }
          if (ajuste?.porcentaje !== undefined && ajuste.porcentaje !== null) {
            const nueva = fraccionTarifa(ajuste.porcentaje);
            if (Math.abs(nueva - existe.porcentaje) > 0.000001) {
              cambios.porcentaje = nueva;
              mensajes.push(
                `Tarifa: ${Math.round(existe.porcentaje * 100 * 1e4) / 1e4}% → ${ajuste.porcentaje}%`,
              );
            }
          }
          r.repetidos++;
          if (mensajes.length > 0) {
            await tocar(existe.id);
            await this.repositorio.actualizar(tx, existe.id, cambios);
            log('actualizada', mensajes.join(' | '));
          } else {
            log('omitida', 'Ya registrada, sin cambios.');
          }
          continue;
        }
        // Nueva: hereda de su padre (que existe o se acaba de crear); la clase va sin padre.
        const de = v.padre === null ? null : existentes.get(v.padre);
        if (v.padre !== null && !de) {
          r.noCargados++;
          log('sin_padre', `La cuenta padre ${v.padre} no está registrada.`);
          continue;
        }
        const c: CuentaNuevaPuc = de
          ? heredada(de, v.codigo, v.nombre, 0)
          : {
              ...SIN_CONFIGURACION,
              codigo: v.codigo,
              nombre: v.nombre,
              oculto: 0,
              estado: 1,
              concepto_autorretencion: null,
            };
        if (ajuste?.base !== undefined && ajuste.base !== null) c.base = ajuste.base;
        if (ajuste?.porcentaje !== undefined && ajuste.porcentaje !== null) {
          c.porcentaje = fraccionTarifa(ajuste.porcentaje);
        }
        const id = await this.repositorio.insertar(tx, c);
        registrar(c, id);
        creadas.push(id);
        if (de) padresHijos.add(de.codigo);
        r.cargados++;
        log('creada', de ? `Padre: ${de.codigo} — ${de.nombre}.` : 'Clase, sin cuenta padre.');
      }

      // 3. Los padres de lo que se creó quedan no imputables (oculto = 1).
      for (const codigo of padresHijos) {
        const p = existentes.get(codigo);
        if (!p || p.oculto === 1) continue;
        await tocar(p.id);
        await this.repositorio.actualizar(tx, p.id, { oculto: 1 });
        p.oculto = 1;
      }

      // 4. Auditoría: cada cuenta creada o cambiada y el resumen del plan.
      for (const id of creadas) {
        await this.auditar(tx, actor, ahora, id, new Map());
      }
      for (const [id, antes] of tocadas) {
        await this.auditar(tx, actor, ahora, id, antes);
      }
      const plan = diferencias(planAntes, fotoPlan(await this.repositorio.resumenPlan(tx)));
      if (plan.length > 0) {
        await this.repositorio.auditoria(tx, {
          modulo: 'puc_plan',
          id: actor.entity,
          idUsuario: actor.id,
          ahora,
          cambios: plan,
        });
      }
      return r;
    });
  }

  private async foto(id: number, tx: Tx): Promise<Foto> {
    const c = await this.puc.ficha(id, tx);
    if (!c) return new Map();
    const padre = c.codigoPadre ? await this.puc.porCodigo(c.codigoPadre, tx) : null;
    return fotoCuenta(c, padre?.nombre ?? null);
  }

  private async auditar(
    tx: Tx,
    actor: UsuarioAutenticado,
    ahora: string,
    id: number,
    antes: Foto,
  ): Promise<void> {
    const cambios = diferencias(antes, await this.foto(id, tx));
    if (cambios.length === 0) return;
    await this.repositorio.auditoria(tx, {
      modulo: 'puc',
      id,
      idUsuario: actor.id,
      ahora,
      cambios,
    });
  }
}

/** Una clase nueva no hereda nada (no tiene padre). */
const SIN_CONFIGURACION = {
  fk_cuenta_padre: null,
  fk_tipo_cuenta: null,
  fk_grupo_cuenta: null,
  fk_clasificacion: null,
  tercero: 0,
  inflacion: 0,
  moneda_extranjera: 0,
  fk_impuesto: null,
  fk_tercero: null,
  base: 0,
  porcentaje: 0,
};
