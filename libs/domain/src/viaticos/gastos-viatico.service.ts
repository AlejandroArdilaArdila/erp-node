import type { ReadStream } from 'node:fs';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { DocumentosService, nombreArchivoSeguro } from '@erp/domain/documentos';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type CuentaGasto,
  type GastoEscritura,
  type GastoGuardado,
  GastosViaticoRepositorio,
  type OpcionGasto,
} from './gastos-viatico.repositorio.js';
import { SoportesGastoArchivos, uniqidPhp } from './soportes-gasto.archivos.js';
import {
  SolicitudesViaticoRepositorio,
  type ViaticoGuardado,
} from './solicitudes-viatico.repositorio.js';
import { permisoViatico, type TienePermisoViatico } from './viaticos.service.js';

const DESEMBOLSADO = 3;
const LEGALIZADO = 4;
const TERCERO = 2;
const USUARIO = 1;
/** Grupos de cuenta cuyo gasto lleva base (detalle_viatico.js: esGrupoConBase). */
export const GRUPOS_CON_BASE = [4, 6, 7, 8, 9, 10, 11];
const EXTENSIONES_SOPORTE = ['pdf', 'jpg', 'jpeg', 'png'];

const pesos = (campo: string, maximo: number) =>
  z.preprocess(
    (v) => (typeof v === 'number' && Number.isInteger(v) ? String(v) : v),
    z
      .string({ error: `${campo}: escriba un valor en pesos` })
      .trim()
      .regex(
        new RegExp(`^\\d{1,${maximo}}$`),
        `${campo}: escriba un valor en pesos, sin decimales`,
      ),
  );
const ESQUEMA = z.object({
  concepto: z
    .string({ error: 'El concepto es obligatorio' })
    .trim()
    .min(1, 'El concepto es obligatorio')
    .max(200, 'El concepto admite hasta 200 caracteres'),
  fecha: z
    .string({ error: 'La fecha es obligatoria' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha es obligatoria')
    .refine((f) => {
      const d = new Date(`${f}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
    }, 'Fecha inválida'),
  valor: pesos('Valor', 9),
  base: z.preprocess((v) => (v === '' ? null : v), pesos('Base', 12).nullable()).optional(),
  cuenta: z
    .string({ error: 'La cuenta contable es obligatoria' })
    .trim()
    .regex(/^\d{1,10}$/, 'La cuenta contable es obligatoria'),
  idCentroCostos: z.coerce.number().int().min(0).nullable().optional(),
  tipoResponsable: z.coerce
    .number({ error: 'El tipo de responsable (tercero o usuario) no fue especificado' })
    .refine(
      (x) => x === TERCERO || x === USUARIO,
      'El tipo de responsable (tercero o usuario) no fue especificado',
    ),
  idResponsable: z.coerce.number().int().min(0).nullable().optional(),
  sinSoporte: z.boolean().optional(),
});
type Entrada = z.infer<typeof ESQUEMA>;

function validar(entrada: unknown): Entrada {
  const r = ESQUEMA.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({ error: p ? `${p.message}.` : 'Datos inválidos.' });
  }
  return r.data;
}

/** Decimal exacto de la tarifa ("0.15000") en dos BigInt: numerador / 10^escala. */
function fraccion(porcentaje: string): { num: bigint; den: bigint } {
  const [e = '0', d = ''] = porcentaje.trim().split('.');
  return { num: BigInt(`${e}${d}` || '0'), den: 10n ** BigInt(d.length) };
}

/** Tarifa de la cuenta mayor que cero. */
export function tarifaPositiva(porcentaje: string): boolean {
  return /^\d+(\.\d+)?$/.test(porcentaje.trim()) && fraccion(porcentaje).num > 0n;
}

export interface OpcionesGastoViatico {
  /** Si se pide el centro de costos (MAIN_INFO_COSTCENTER y «Elegir el centro de costo»). */
  centros: boolean;
  /** Usuarios que pueden ser responsables (sin «a nombre de otros», solo él mismo). */
  usuarios: OpcionGasto[];
  gruposConBase: number[];
}

/** Gasto para el formulario de edición. */
export type GastoEdicion = Omit<GastoGuardado, 'fecha' | 'soportes' | 'estado' | 'ubicacion'> & {
  fecha: string;
};

export interface SoporteGasto {
  nombre: string;
  tamano: number;
  fecha: string;
  autor: null;
}

export interface SoportesDeGasto {
  documentos: SoporteGasto[];
  editable: boolean;
  maximoBytes: number;
}

type Archivo = { originalname: string; buffer: Buffer; size: number } | undefined;

/**
 * Gastos del viático y sus soportes (api_viaticos: saveGasto, editarGasto, eliminarGasto,
 * obtenerEvidenciasGasto y eliminarEvidencia; gastosviaticos.lib.php: saveGasto, updateGasto,
 * deleteGasto y deleteEvidencia). Solo con el viático desembolsado, como el ERP actual
 * (ViaticosContabilidad::motivoGastosBloqueados).
 *
 * Corrige gastosviaticos:
 *  - al editar un gasto quedaba marcado «sin soporte», y el centro de costos, el responsable y la
 *    ubicación vacíos quedaban en 1: ahora se conserva lo guardado;
 *  - un usuario sin «Elegir el centro de costo» no podía guardar si los centros estaban activos;
 *  - el monto gastado se sumaba y restaba por partes (sin transacción al crear): ahora se recalcula
 *    con la suma de los gastos, y lo gastado de más vuelve a 0 si deja de pasarse del aprobado;
 *  - no se revisaba que la cuenta, el centro, el tercero o el usuario existieran, ni que la cuenta
 *    con base tuviera tarifa (solo lo revisaba el navegador);
 *  - se aceptaban fechas futuras y conceptos de más de 200 caracteres;
 *  - quitar un soporte cuyo archivo ya no estaba fallaba y lo dejaba en la lista; al eliminar el
 *    gasto sus archivos quedaban en el disco;
 *  - el gasto no se revisaba contra el viático de la ruta ni contra la entidad.
 */
@Injectable()
export class GastosViaticoService {
  constructor(
    private readonly repositorio: GastosViaticoRepositorio,
    private readonly solicitudes: SolicitudesViaticoRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly documentos: DocumentosService,
    private readonly archivos: SoportesGastoArchivos,
    private readonly reloj: Reloj,
  ) {}

  private puede(actor: UsuarioAutenticado, tiene: TienePermisoViatico, clave: string): boolean {
    return actor.admin || tiene(permisoViatico(clave));
  }

  private exigir(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    clave: string,
    mensaje: string,
  ): void {
    if (!this.puede(actor, tiene, clave)) throw new ForbiddenException({ error: mensaje });
  }

  private async centrosActivos(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
  ): Promise<boolean> {
    const v = (await this.constantes.valores(['MAIN_INFO_COSTCENTER'])).get('MAIN_INFO_COSTCENTER');
    return !!v && v !== '0' && this.puede(actor, tiene, 'centro_costos_gasto_viatico');
  }

  private async usuarios(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
  ): Promise<OpcionGasto[]> {
    const todos = await this.solicitudes.usuarios();
    return this.puede(actor, tiene, 'crear_viatico_otros')
      ? todos
      : todos.filter((u) => u.id === actor.id);
  }

  async opciones(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
  ): Promise<OpcionesGastoViatico> {
    return {
      centros: await this.centrosActivos(actor, tiene),
      usuarios: await this.usuarios(actor, tiene),
      gruposConBase: GRUPOS_CON_BASE,
    };
  }

  cuentas(q: unknown): Promise<CuentaGasto[]> {
    return this.repositorio.cuentas(typeof q === 'string' ? q.trim().slice(0, 60) : '');
  }

  async centros(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    q: unknown,
  ): Promise<OpcionGasto[]> {
    this.exigir(
      actor,
      tiene,
      'centro_costos_gasto_viatico',
      'No tiene permiso para ver centros de costos.',
    );
    return this.repositorio.centros(typeof q === 'string' ? q.trim().slice(0, 60) : '');
  }

  terceros(q: unknown): Promise<OpcionGasto[]> {
    return this.repositorio.terceros(typeof q === 'string' ? q.trim().slice(0, 60) : '');
  }

  /** El viático de la entidad y que el actor pueda trabajar con él (motivoSinAcceso). */
  private revisar(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    v: ViaticoGuardado | null,
  ): ViaticoGuardado {
    if (!v) throw new NotFoundException({ error: 'El viático no existe.' });
    if (!this.puede(actor, tiene, 'ver_todos_viaticos') && v.idSolicitante !== actor.id) {
      throw new ForbiddenException({ error: 'Solo puedes trabajar con tus propios viáticos.' });
    }
    return v;
  }

  /** motivoGastosBloqueados: los gastos se cambian solo con el viático desembolsado. */
  private bloqueados(v: ViaticoGuardado): void {
    if (v.estado === DESEMBOLSADO) return;
    throw new ConflictException({
      error:
        v.estado === LEGALIZADO
          ? `${v.ref} ya está legalizado: revierte la legalización para cambiar los gastos.`
          : `Los gastos se registran cuando el viático está desembolsado; ${v.ref} no lo está.`,
    });
  }

  private delViatico(g: GastoGuardado | null, idViatico: number): GastoGuardado {
    if (!g || g.idViatico !== idViatico) {
      throw new NotFoundException({ error: 'No se encontró el gasto en este viático.' });
    }
    return g;
  }

  async gasto(
    actor: UsuarioAutenticado,
    idViatico: number,
    idGasto: number,
    tiene: TienePermisoViatico,
  ): Promise<GastoEdicion> {
    this.exigir(
      actor,
      tiene,
      'edit_gasto_viatico',
      'No tiene permiso para editar gastos viáticos.',
    );
    this.revisar(actor, tiene, await this.solicitudes.viatico(idViatico, actor.entity));
    const g = this.delViatico(await this.repositorio.gasto(idGasto), idViatico);
    return {
      id: g.id,
      idViatico: g.idViatico,
      concepto: g.concepto,
      fecha: g.fecha.slice(0, 10),
      valor: g.valor,
      base: g.base,
      cuenta: g.cuenta,
      cuentaNombre: g.cuentaNombre,
      idCentroCostos: g.idCentroCostos,
      centroCostos: g.centroCostos,
      tipoResponsable: g.tipoResponsable,
      idResponsable: g.idResponsable,
      responsable: g.responsable,
      sinSoporte: g.sinSoporte,
    };
  }

  /** Revisa la entrada y arma las columnas; `antes` es el gasto guardado al editar. */
  private async escritura(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    e: Entrada,
    antes: GastoGuardado | null,
  ): Promise<GastoEscritura> {
    if (BigInt(e.valor) === 0n) {
      throw new BadRequestException({ error: 'No se puede insertar un gasto con valor 0.' });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    if (e.fecha > ahora.slice(0, 10)) {
      throw new BadRequestException({ error: 'La fecha del gasto no puede ser futura.' });
    }
    const cuenta = await this.repositorio.cuenta(e.cuenta);
    if (!cuenta) {
      throw new BadRequestException({
        error: 'La cuenta contable no existe, está inactiva o tiene subcuentas.',
      });
    }
    const conBase = GRUPOS_CON_BASE.includes(cuenta.grupo);
    if (conBase && !tarifaPositiva(cuenta.porcentaje)) {
      throw new BadRequestException({
        error: 'La tarifa de la cuenta es 0 %. Cambia la tarifa de la cuenta.',
      });
    }
    // Centro de costos: solo lo cambia quien lo puede elegir; los demás conservan el guardado.
    let idCentro = antes?.idCentroCostos ?? 0;
    if (await this.centrosActivos(actor, tiene)) {
      idCentro = e.idCentroCostos ?? 0;
      if (!idCentro)
        throw new BadRequestException({ error: 'Debe seleccionar un centro de costos' });
      if (idCentro !== antes?.idCentroCostos && !(await this.repositorio.centroExiste(idCentro))) {
        throw new BadRequestException({ error: 'El centro de costos no existe.' });
      }
    }
    const idResp = e.idResponsable ?? 0;
    if (!idResp) {
      throw new BadRequestException({
        error:
          e.tipoResponsable === TERCERO
            ? 'Debe seleccionar un id tercero.'
            : 'Debe seleccionar un id usuario.',
      });
    }
    const mismo = antes?.tipoResponsable === e.tipoResponsable && antes.idResponsable === idResp;
    if (!mismo) {
      if (e.tipoResponsable === TERCERO) {
        if (!(await this.repositorio.terceroExiste(idResp))) {
          throw new BadRequestException({ error: 'El tercero no existe.' });
        }
      } else if (!(await this.usuarios(actor, tiene)).some((u) => u.id === idResp)) {
        throw new BadRequestException({ error: 'Elige un usuario válido.' });
      }
    }
    // Fecha: la del día elegido con la hora actual; si no cambió el día, se conserva la guardada.
    const fecha =
      antes && antes.fecha.slice(0, 10) === e.fecha ? antes.fecha : `${e.fecha} ${ahora.slice(11)}`;
    return {
      concepto: e.concepto,
      fecha,
      valor: String(BigInt(e.valor)),
      base: conBase && e.base ? String(BigInt(e.base)) : '0',
      ubicacion: antes?.ubicacion ?? 0,
      cuenta: cuenta.codigo,
      idCentroCostos: idCentro,
      tipoResponsable: e.tipoResponsable,
      idResponsable: idResp,
      sinSoporte: e.sinSoporte ?? antes?.sinSoporte ?? false,
      estado: antes?.estado ?? 1,
    };
  }

  /** Bloquea el viático (y luego el gasto): primero el viático, siempre en el mismo orden. */
  private async bloquear(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    idViatico: number,
  ): Promise<ViaticoGuardado> {
    const v = this.revisar(
      actor,
      tiene,
      await this.solicitudes.viatico(idViatico, actor.entity, tx),
    );
    this.bloqueados(v);
    return v;
  }

  async crear(
    actor: UsuarioAutenticado,
    idViatico: number,
    entrada: unknown,
    tiene: TienePermisoViatico,
  ): Promise<{ id: number; mensaje: string }> {
    this.exigir(
      actor,
      tiene,
      'save_gasto_viatico',
      'No tiene permiso para guardar gastos viáticos.',
    );
    const e = validar(entrada);
    // Revisión previa sin bloqueo (consultas de otras tablas fuera de la transacción).
    this.bloqueados(
      this.revisar(actor, tiene, await this.solicitudes.viatico(idViatico, actor.entity)),
    );
    const datos = await this.escritura(actor, tiene, e, null);
    return this.transacciones.ejecutar(async (tx) => {
      await this.bloquear(tx, actor, tiene, idViatico);
      const id = await this.repositorio.insertar(tx, idViatico, datos);
      await this.repositorio.recalcularMontos(tx, idViatico);
      return { id, mensaje: 'Gasto guardado correctamente' };
    });
  }

  async editar(
    actor: UsuarioAutenticado,
    idViatico: number,
    idGasto: number,
    entrada: unknown,
    tiene: TienePermisoViatico,
  ): Promise<{ id: number; mensaje: string }> {
    this.exigir(
      actor,
      tiene,
      'edit_gasto_viatico',
      'No tiene permiso para editar gastos viáticos.',
    );
    const e = validar(entrada);
    this.bloqueados(
      this.revisar(actor, tiene, await this.solicitudes.viatico(idViatico, actor.entity)),
    );
    const previo = this.delViatico(await this.repositorio.gasto(idGasto), idViatico);
    const datos = await this.escritura(actor, tiene, e, previo);
    return this.transacciones.ejecutar(async (tx) => {
      await this.bloquear(tx, actor, tiene, idViatico);
      const antes = this.delViatico(await this.repositorio.gasto(idGasto, tx), idViatico);
      // Lo que se conserva se toma de la fila bloqueada (pudo cambiar entre la lectura y el bloqueo).
      await this.repositorio.actualizar(tx, idGasto, {
        ...datos,
        fecha: antes.fecha.slice(0, 10) === e.fecha ? antes.fecha : datos.fecha,
        ubicacion: antes.ubicacion,
        estado: antes.estado,
      });
      await this.repositorio.recalcularMontos(tx, idViatico);
      return { id: idGasto, mensaje: 'Gasto actualizado correctamente.' };
    });
  }

  async eliminar(
    actor: UsuarioAutenticado,
    idViatico: number,
    idGasto: number,
    tiene: TienePermisoViatico,
  ): Promise<{ mensaje: string }> {
    this.exigir(
      actor,
      tiene,
      'delete_gasto_viatico',
      'No tiene permiso para eliminar gastos viáticos.',
    );
    const soportes = await this.transacciones.ejecutar(async (tx) => {
      await this.bloquear(tx, actor, tiene, idViatico);
      const g = this.delViatico(await this.repositorio.gasto(idGasto, tx), idViatico);
      await this.repositorio.borrar(tx, idGasto);
      await this.repositorio.recalcularMontos(tx, idViatico);
      return g.soportes;
    });
    // Después del commit: los archivos del gasto eliminado ya no los usa nadie.
    for (const nombre of soportes) await this.archivos.borrar(nombre);
    return { mensaje: 'Gasto eliminado correctamente.' };
  }

  // ── Soportes ─────────────────────────────────────────────────────────────────────────────

  private puedeSubir(actor: UsuarioAutenticado, tiene: TienePermisoViatico): boolean {
    return (
      this.puede(actor, tiene, 'edit_gasto_viatico') ||
      this.puede(actor, tiene, 'save_gasto_viatico')
    );
  }

  async soportes(
    actor: UsuarioAutenticado,
    idViatico: number,
    idGasto: number,
    tiene: TienePermisoViatico,
  ): Promise<SoportesDeGasto> {
    this.exigir(
      actor,
      tiene,
      'archivo_gasto_viatico',
      'No tiene permiso para ver archivos de gastos viáticos.',
    );
    const v = this.revisar(actor, tiene, await this.solicitudes.viatico(idViatico, actor.entity));
    const g = this.delViatico(await this.repositorio.gasto(idGasto), idViatico);
    const documentos: SoporteGasto[] = [];
    for (const nombre of g.soportes) {
      const i = await this.archivos.info(nombre);
      documentos.push({
        nombre,
        tamano: i?.tamano ?? 0,
        fecha: i ? formatearFechaHora(i.modificado) : '',
        autor: null,
      });
    }
    return {
      documentos,
      editable: v.estado === DESEMBOLSADO && this.puedeSubir(actor, tiene),
      maximoBytes: await this.documentos.maximoBytes(),
    };
  }

  async abrirSoporte(
    actor: UsuarioAutenticado,
    idViatico: number,
    idGasto: number,
    nombre: string,
    tiene: TienePermisoViatico,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    this.exigir(
      actor,
      tiene,
      'archivo_gasto_viatico',
      'No tiene permiso para ver archivos de gastos viáticos.',
    );
    this.revisar(actor, tiene, await this.solicitudes.viatico(idViatico, actor.entity));
    const g = this.delViatico(await this.repositorio.gasto(idGasto), idViatico);
    const a = g.soportes.includes(nombre) ? await this.archivos.abrir(nombre) : null;
    if (!a) throw new NotFoundException({ error: 'El documento no existe.' });
    return { flujo: a.flujo, nombre, tamano: a.tamano };
  }

  async subirSoporte(
    actor: UsuarioAutenticado,
    idViatico: number,
    idGasto: number,
    archivo: Archivo,
    tiene: TienePermisoViatico,
  ): Promise<SoportesDeGasto> {
    if (!this.puedeSubir(actor, tiene)) {
      throw new ForbiddenException({ error: 'No tiene permiso para guardar gastos viáticos.' });
    }
    if (!archivo || archivo.size === 0)
      throw new BadRequestException({ error: 'Falta el archivo.' });
    const maximo = await this.documentos.maximoBytes();
    if (archivo.size > maximo) {
      throw new PayloadTooLargeException({
        error: `El archivo supera el máximo permitido (${Math.round(maximo / 1024)} KB).`,
      });
    }
    // multer entrega el nombre en latin1: se recupera el UTF-8 original (tildes, ñ).
    const original = nombreArchivoSeguro(
      Buffer.from(archivo.originalname, 'latin1').toString('utf8'),
    );
    const extension = original?.split('.').pop()?.toLowerCase() ?? '';
    if (!original || !original.includes('.') || !EXTENSIONES_SOPORTE.includes(extension)) {
      throw new BadRequestException({
        error: 'Tipo de archivo no permitido. Solo se permiten: pdf, jpg, jpeg, png.',
      });
    }
    this.bloqueados(
      this.revisar(actor, tiene, await this.solicitudes.viatico(idViatico, actor.entity)),
    );
    this.delViatico(await this.repositorio.gasto(idGasto), idViatico);
    const ahora = this.reloj.ahora();
    const nombre = `${uniqidPhp(ahora, ahora.getMilliseconds() * 1000 + Math.floor(Math.random() * 1000))}_${original}`;
    await this.archivos.escribir(nombre, archivo.buffer);
    try {
      await this.transacciones.ejecutar(async (tx) => {
        await this.bloquear(tx, actor, tiene, idViatico);
        const g = this.delViatico(await this.repositorio.gasto(idGasto, tx), idViatico);
        await this.repositorio.fijarSoportes(tx, idGasto, [...g.soportes, nombre]);
      });
    } catch (e) {
      // Sin la referencia en el gasto el archivo quedaría huérfano: se deshace la subida.
      await this.archivos.borrar(nombre);
      throw e;
    }
    return this.soportes(actor, idViatico, idGasto, tiene);
  }

  async eliminarSoporte(
    actor: UsuarioAutenticado,
    idViatico: number,
    idGasto: number,
    nombre: string,
    tiene: TienePermisoViatico,
  ): Promise<SoportesDeGasto> {
    this.exigir(
      actor,
      tiene,
      'edit_gasto_viatico',
      'No tienes permiso para quitar soportes de gastos.',
    );
    await this.transacciones.ejecutar(async (tx) => {
      await this.bloquear(tx, actor, tiene, idViatico);
      const g = this.delViatico(await this.repositorio.gasto(idGasto, tx), idViatico);
      if (!g.soportes.includes(nombre)) {
        throw new NotFoundException({ error: 'Archivo no encontrado en la lista de evidencias.' });
      }
      await this.repositorio.fijarSoportes(
        tx,
        idGasto,
        g.soportes.filter((s) => s !== nombre),
      );
    });
    // Después del commit; si el archivo ya no estaba, igual sale de la lista.
    await this.archivos.borrar(nombre);
    return this.soportes(actor, idViatico, idGasto, tiene);
  }
}
