import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, validarConsulta } from '@erp/database';
import { GruposPermisosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  CAMPOS_PUESTO_TRABAJO,
  type DatosPuesto,
  type PuestoLeido,
  type PuestoTrabajoFila,
  PuestosTrabajoRepositorio,
  type UsosPuesto,
} from './puestos-trabajo.repositorio.js';

/** Grupo o recurso del puesto; `nombre` null si ya no existe. */
export interface ElementoPuesto {
  id: number;
  nombre: string | null;
}

export interface FichaPuestoTrabajo extends PuestoLeido {
  /** Grupos de usuarios (operarios). El ERP clásico no los muestra en puestos de tipo máquina. */
  grupos: ElementoPuesto[];
  /** Recursos (máquinas). El ERP clásico no los muestra en puestos de tipo humano. */
  recursos: ElementoPuesto[];
}

/** Lo que necesita el formulario: grupos y recursos elegibles y la ref que tomaría uno nuevo. */
export interface OpcionesPuestoTrabajo {
  grupos: Array<{ id: number; nombre: string }>;
  recursos: Array<{ id: number; nombre: string }>;
  /** null si la numeración configurada no es la estándar (hay que escribir la ref). */
  siguienteRef: string | null;
}

/** Candado de la numeración y de la ref única de los puestos. */
const CANDADO = 'puestos-trabajo';
/** mod_workstation_standard. */
const PREFIJO = 'WKSTATION';
const NUMERACION_ESTANDAR = 'mod_workstation_standard';
/** Caracteres que dol_string_nospecial cambia por '_' en la ref (createCommon / updateCommon). */
const ESPECIALES_REF = /['/\\:*?"<>|[\],;=°$ ]/g;
/** Tarifa por hora: hasta 15 enteros y 8 decimales (DOUBLE de la base, leída como DECIMAL(24,8)). */
const TARIFA = /^\d{1,15}([.,]\d{1,8})?$/;

const ids = z
  .array(z.number().int().positive('Id inválido'))
  .max(200, 'Máximo 200 elementos')
  .transform((v) => [...new Set(v)]);

const tarifa = (nombre: string) =>
  z
    .union([z.string(), z.number()])
    .nullish()
    .transform((v, ctx) => {
      const s = v === null || v === undefined ? '' : String(v).trim();
      if (s === '') return null;
      // Corrige Dolibarr: el clásico guarda tarifas negativas o cualquier texto (price2num).
      if (!TARIFA.test(s)) {
        ctx.addIssue({
          code: 'custom',
          message: `${nombre}: número mayor o igual a 0, con hasta 8 decimales`,
        });
        return z.NEVER;
      }
      return Decimal.desdeTexto(s.replace(',', '.')).toString();
    });

const esquemaDatos = z.object({
  ref: z
    .string()
    .trim()
    .max(128, 'Referencia: máximo 128 caracteres')
    .nullish()
    .transform((v) => (v ? v.replace(ESPECIALES_REF, '_') : '')),
  etiqueta: z
    .string()
    .trim()
    .min(1, 'La etiqueta es obligatoria')
    .max(255, 'Etiqueta: máximo 255 caracteres'),
  tipo: z.enum(['HUMAN', 'MACHINE', 'BOTH'], {
    error: 'Tipo: HUMAN (humano), MACHINE (máquina) o BOTH (humano y máquina)',
  }),
  // Corrige Dolibarr: el clásico acepta operarios negativos o con decimales (los trunca).
  operarios: z
    .number()
    .int('Operarios requeridos: número entero')
    .min(0, 'Operarios requeridos: número mayor o igual a 0')
    .max(1_000_000, 'Operarios requeridos: número demasiado grande')
    .nullish()
    .transform((v) => v ?? null),
  tarifaOperario: tarifa('Tarifa por hora del operario'),
  tarifaMaquina: tarifa('Tarifa por hora de la máquina'),
  /** Omitidos: se conservan (como Workstation::update llamado fuera de la ficha). */
  grupos: ids.optional(),
  recursos: ids.optional(),
});

const esquemaCrear = esquemaDatos
  .extend({ estado: z.union([z.literal(0), z.literal(1)]).default(1) })
  .strict();
const esquemaEditar = esquemaDatos.strict();
const esquemaEstado = z.object({ activo: z.boolean() }).strict();

function validar<T extends z.ZodType>(esquema: T, entrada: unknown): z.output<T> {
  const r = esquema.safeParse(entrada ?? {});
  if (r.success) return r.data;
  const p = r.error.issues[0];
  const campo = p?.path.join('.') || 'cuerpo';
  const mensaje =
    // Zod 4 informa .int() como invalid_type: se usa el mensaje propio si lo hay.
    !p ||
    (p.code === 'invalid_type' && p.message.startsWith('Invalid')) ||
    p.code === 'unrecognized_keys'
      ? `Dato inválido (${p?.code === 'unrecognized_keys' ? p.keys.join(', ') : campo})`
      : p.message;
  throw new BadRequestException({ error: `${mensaje}.` });
}

/** Texto de los usos que impiden eliminar ("2 líneas de listas de materiales y 1 producto"). */
export function textoUsos(u: UsosPuesto): string {
  const partes = [
    [u.lineasLista, 'línea de lista de materiales', 'líneas de listas de materiales'],
    [u.lineasOrden, 'línea de orden de fabricación', 'líneas de órdenes de fabricación'],
    [
      u.productos,
      'producto o servicio (puesto por defecto)',
      'productos o servicios (puesto por defecto)',
    ],
  ] as const;
  const textos = partes
    .filter(([n]) => n > 0)
    .map(([n, uno, varios]) => `${n} ${n === 1 ? uno : varios}`);
  return textos.length <= 1
    ? (textos[0] ?? '')
    : `${textos.slice(0, -1).join(', ')} y ${textos[textos.length - 1]}`;
}

/**
 * Puestos de trabajo de la aplicación web (reemplaza workstation/workstation_list.php y
 * workstation_card.php del ERP clásico): listado, ficha, crear, editar, activar / desactivar y
 * eliminar, con sus grupos de usuarios y recursos. El clásico no registra eventos de agenda ni
 * auditoría de integros para los puestos (no hay WORKSTATION_* en llx_c_action_trigger), así que
 * aquí tampoco.
 *
 * Corrige Dolibarr (docs/pendientes-equipo.md):
 *  - ref obligatoria y única en la entidad (la tabla no tiene índice único y el clásico acepta
 *    refs repetidas o vacías); si no se escribe, la siguiente de la numeración estándar.
 *  - la ref se calcula y se revisa bajo un candado (el clásico la calcula al abrir el formulario:
 *    dos personas creando a la vez obtienen la misma).
 *  - tarifas y operarios no negativos; operarios entero.
 *  - eliminar revisa las listas de materiales y las órdenes de fabricación aunque el módulo esté
 *    apagado (las filas siguen ahí).
 */
@Injectable()
export class PuestosTrabajoService {
  constructor(
    private readonly repositorio: PuestosTrabajoRepositorio,
    private readonly grupos: GruposPermisosService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  consultar(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: PuestoTrabajoFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_PUESTO_TRABAJO, entrada), entity);
  }

  async ficha(entity: number, id: number): Promise<FichaPuestoTrabajo> {
    const ej = this.repositorio.ejecutorLectura();
    const puesto = await this.repositorio.puesto(ej, id, entity);
    if (!puesto) throw new NotFoundException({ error: 'El puesto de trabajo no existe.' });
    const [grupos, recursos] = await Promise.all([
      this.repositorio.grupos(ej, id),
      this.repositorio.recursos(ej, id),
    ]);
    return { ...puesto, grupos, recursos };
  }

  async opciones(actor: UsuarioAutenticado): Promise<OpcionesPuestoTrabajo> {
    const [grupos, recursos, estandar] = await Promise.all([
      this.grupos.listarGrupos(actor),
      this.repositorio.recursosDisponibles(actor.entity),
      this.numeracionEstandar(),
    ]);
    return {
      grupos: grupos.map((g) => ({ id: g.id, nombre: g.nombre })),
      recursos,
      siguienteRef: estandar
        ? await this.repositorio.siguienteRef(this.repositorio.ejecutorLectura(), PREFIJO)
        : null,
    };
  }

  async crear(actor: UsuarioAutenticado, entrada: unknown): Promise<FichaPuestoTrabajo> {
    const datos = validar(esquemaCrear, entrada);
    await this.exigirElementos(actor, datos.grupos ?? [], datos.recursos ?? []);
    const estandar = await this.numeracionEstandar();
    if (!datos.ref && !estandar) {
      throw new BadRequestException({
        error:
          'La numeración de puestos configurada en el ERP clásico no está disponible en la aplicación web: escriba la referencia.',
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const id = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const ref = datos.ref || (await this.repositorio.siguienteRef(tx, PREFIJO));
      await this.exigirRefLibre(tx, ref, actor.entity, null);
      const nuevo = await this.repositorio.crear(tx, {
        ...this.aDatos(datos),
        ref,
        estado: datos.estado,
        entity: actor.entity,
        idUsuario: actor.id,
        ahora,
      });
      await this.repositorio.reemplazarGrupos(tx, nuevo, datos.grupos ?? []);
      await this.repositorio.reemplazarRecursos(tx, nuevo, datos.recursos ?? []);
      return nuevo;
    });
    return this.ficha(actor.entity, id);
  }

  async editar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<FichaPuestoTrabajo> {
    const datos = validar(esquemaEditar, entrada);
    // Corrige Dolibarr: el clásico guarda la ref vacía si se borra en el formulario de edición.
    if (!datos.ref) throw new BadRequestException({ error: 'La referencia es obligatoria.' });
    await this.exigirElementos(actor, datos.grupos ?? [], datos.recursos ?? []);
    await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      await this.repositorio.bloquear(tx, id);
      if (!(await this.repositorio.puesto(tx, id, actor.entity))) {
        throw new NotFoundException({ error: 'El puesto de trabajo no existe.' });
      }
      await this.exigirRefLibre(tx, datos.ref, actor.entity, id);
      await this.repositorio.actualizar(tx, id, {
        ...this.aDatos(datos),
        ref: datos.ref,
        idUsuario: actor.id,
      });
      if (datos.grupos) await this.repositorio.reemplazarGrupos(tx, id, datos.grupos);
      if (datos.recursos) await this.repositorio.reemplazarRecursos(tx, id, datos.recursos);
    });
    return this.ficha(actor.entity, id);
  }

  /** Activar (status 1) o desactivar (0), como Workstation::setStatus. */
  async cambiarEstado(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<FichaPuestoTrabajo> {
    const { activo } = validar(esquemaEstado, entrada);
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      if (!(await this.repositorio.puesto(tx, id, actor.entity))) {
        throw new NotFoundException({ error: 'El puesto de trabajo no existe.' });
      }
      await this.repositorio.cambiarEstado(tx, id, activo ? 1 : 0);
    });
    return this.ficha(actor.entity, id);
  }

  /** Workstation::delete: no si lo usa un producto, una línea de lista o de orden de fabricación. */
  async eliminar(actor: UsuarioAutenticado, id: number): Promise<void> {
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const puesto = await this.repositorio.puesto(tx, id, actor.entity);
      if (!puesto) throw new NotFoundException({ error: 'El puesto de trabajo no existe.' });
      const usos = await this.repositorio.usos(tx, id);
      if (usos.productos + usos.lineasLista + usos.lineasOrden > 0) {
        throw new ConflictException({
          error: `No se puede eliminar el puesto ${puesto.ref}: lo usan ${textoUsos(usos)}. Desactívelo o quítelo de allí primero.`,
          usos,
        });
      }
      await this.repositorio.eliminar(tx, id);
    });
  }

  private aDatos(d: z.output<typeof esquemaDatos>): Omit<DatosPuesto, 'ref'> {
    return {
      etiqueta: d.etiqueta,
      tipo: d.tipo,
      operarios: d.operarios,
      tarifaOperario: d.tarifaOperario,
      tarifaMaquina: d.tarifaMaquina,
    };
  }

  /** WORKSTATION_WORKSTATION_ADDON vacío o mod_workstation_standard (Workstation::getNextNumRef). */
  private async numeracionEstandar(): Promise<boolean> {
    const v = (await this.constantes.valores(['WORKSTATION_WORKSTATION_ADDON']))
      .get('WORKSTATION_WORKSTATION_ADDON')
      ?.trim();
    return !v || v === NUMERACION_ESTANDAR;
  }

  private async exigirRefLibre(
    tx: Parameters<PuestosTrabajoRepositorio['refEnUso']>[0],
    ref: string,
    entity: number,
    excepto: number | null,
  ): Promise<void> {
    if (await this.repositorio.refEnUso(tx, ref, entity, excepto)) {
      throw new ConflictException({
        error: `Ya existe un puesto de trabajo con la referencia ${ref}.`,
      });
    }
  }

  /** Los grupos y recursos elegidos existen en la entidad (el clásico no lo revisa). */
  private async exigirElementos(
    actor: UsuarioAutenticado,
    grupos: number[],
    recursos: number[],
  ): Promise<void> {
    if (grupos.length > 0) {
      const existentes = new Set((await this.grupos.listarGrupos(actor)).map((g) => g.id));
      const faltan = grupos.filter((g) => !existentes.has(g));
      if (faltan.length > 0) {
        throw new BadRequestException({ error: `El grupo de usuarios #${faltan[0]} no existe.` });
      }
    }
    if (recursos.length > 0) {
      const existentes = new Set(
        await this.repositorio.recursosExistentes(
          this.repositorio.ejecutorLectura(),
          recursos,
          actor.entity,
        ),
      );
      const faltan = recursos.filter((r) => !existentes.has(r));
      if (faltan.length > 0) {
        throw new BadRequestException({ error: `El recurso #${faltan[0]} no existe.` });
      }
    }
  }
}
