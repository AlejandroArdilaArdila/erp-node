import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { diferencias } from './informacion-tributaria.reglas.js';
import {
  CAMPOS_HISTORIAL_PLANTILLA,
  CAMPOS_PLANTILLA,
  type CatalogosPlantilla,
  type HistorialPlantillaFila,
  type Plantilla,
  type PlantillaFila,
  PlantillasContablesRepositorio,
  type ValoresLinea,
} from './plantillas-contables.repositorio.js';
import {
  cambiosLinea,
  cuentaLegible,
  fotoPlantilla,
  resumenLinea,
} from './plantillas-contables.reglas.js';

type Tx = Parameters<Parameters<TransaccionesLegado['ejecutar']>[0]>[0];

/** La columna cuenta es INT: un código más grande no cabe. */
const CUENTA_MAXIMA = 2_147_483_647;

const sinVacio = (v: unknown) => (v === '' || v === null ? undefined : v);

const ESQUEMA_REF = z
  .object({
    ref: z
      .string({ error: 'Escriba la referencia' })
      .trim()
      .min(1, 'Escriba la referencia')
      .max(128, 'Máximo 128 caracteres'),
  })
  .strict();

const BASE_LINEA = {
  tipoDocumento: z.coerce.number().int().positive('Elija el tipo de documento'),
  cuenta: z
    .string()
    .trim()
    .regex(/^\d{1,10}$/, 'Elija una cuenta del plan de cuentas'),
  naturaleza: z.enum(['D', 'C'], { error: 'Elija la naturaleza' }),
  /** Rol contable: vacío = el grupo de la cuenta en el PUC. */
  idGrupo: z.preprocess(sinVacio, z.coerce.number().int().positive().nullable().default(null)),
};

const ESQUEMA_NUEVAS = z
  .object({
    ...BASE_LINEA,
    /** Una línea por cada tipo de contribuyente elegido. */
    tiposContribuyente: z
      .array(z.coerce.number().int().positive())
      .min(1, 'Elija al menos un tipo de contribuyente')
      .max(50),
  })
  .strict();

const ESQUEMA_LINEA = z
  .object({
    ...BASE_LINEA,
    tipoContribuyente: z.coerce.number().int().positive('Elija el tipo de contribuyente'),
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

/**
 * Plantillas contables de la aplicación web (reemplaza plantillas_conf.php, plantillas_form.php y
 * services/plantillas.services.php): listado, ficha con sus líneas, crear, renombrar, agregar,
 * editar y quitar líneas, clonar, eliminar e historial. Cada cambio deja su fila en el historial
 * de plantillas y en la auditoría global (módulo plantillas_contables), en la misma transacción.
 * Permisos (controlador): ver con integros.configuracion.write; escribir con
 * integros.plantillacontable.write; clonar con .clonar; eliminar con .delete.
 *
 * Corrige integros: la referencia se valida en el servidor y sin inyección SQL; clonar copia la
 * forma de pago de cada línea (integros la perdía); editar una línea no la deja igual a otra
 * (integros solo lo revisaba al agregar); agregar varias líneas es todo o nada; la cuenta debe
 * existir en el PUC y los catálogos deben existir; los cambios de líneas también marcan quién y
 * cuándo modificó la plantilla.
 */
@Injectable()
export class PlantillasContablesService {
  constructor(
    private readonly repositorio: PlantillasContablesRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  consultar(entrada: unknown): Promise<{ filas: PlantillaFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_PLANTILLA, entrada));
  }

  historial(
    entrada: unknown,
    idPlantilla: number | null,
  ): Promise<{ filas: HistorialPlantillaFila[]; total: number }> {
    return this.repositorio.historial(
      validarConsulta(CAMPOS_HISTORIAL_PLANTILLA, entrada),
      idPlantilla,
    );
  }

  catalogos(): Promise<CatalogosPlantilla> {
    return this.repositorio.catalogos();
  }

  async ficha(id: number): Promise<Plantilla> {
    const p = await this.repositorio.ficha(id);
    if (!p) throw new NotFoundException({ error: 'La plantilla no existe.' });
    return { ...p, lineas: await this.repositorio.lineas(id) };
  }

  /**
   * Cambio con historial y auditoría: bloquea la plantilla, toma la foto, aplica el cambio, marca
   * la modificación y deja la auditoría si algo cambió.
   */
  private async cambiar(
    actor: UsuarioAutenticado,
    id: number,
    accion: (tx: Tx, h: (entrada: Historial) => Promise<void>) => Promise<void>,
    ref?: string,
  ): Promise<void> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      if (!(await this.repositorio.bloquear(tx, id))) {
        throw new NotFoundException({ error: 'La plantilla no existe.' });
      }
      const antes = fotoPlantilla(
        await this.repositorio.cabecera(id, tx),
        await this.repositorio.lineas(id, tx),
      );
      await accion(tx, (e) =>
        this.repositorio.registrarHistorial(tx, {
          idUsuario: actor.id,
          ahora,
          idPlantilla: id,
          accion: e.accion,
          referencia: e.referencia,
          descripcion: e.descripcion,
          detalle: e.detalle ?? null,
        }),
      );
      await this.repositorio.tocarPlantilla(tx, id, actor.id, ahora, ref);
      const despues = fotoPlantilla(
        await this.repositorio.cabecera(id, tx),
        await this.repositorio.lineas(id, tx),
      );
      const cambios = diferencias(antes, despues);
      if (cambios.length > 0) {
        await this.repositorio.registrarAuditoria(tx, {
          id,
          idUsuario: actor.id,
          ahora,
          pestana: 'ficha',
          cambios,
        });
      }
    });
  }

  async crear(actor: UsuarioAutenticado, entrada: unknown): Promise<Plantilla> {
    const { ref } = validar(ESQUEMA_REF, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const id = await this.transacciones.ejecutar(async (tx) => {
      if (await this.repositorio.refRepetida(ref, null, tx)) {
        throw new ConflictException({ error: 'La referencia digitada ya está en uso.' });
      }
      const id = await this.repositorio.insertarPlantilla(tx, ref, actor.id, ahora);
      await this.repositorio.registrarHistorial(tx, {
        idUsuario: actor.id,
        ahora,
        accion: 'crear',
        idPlantilla: id,
        referencia: ref,
        descripcion: 'Creó la plantilla',
        detalle: null,
      });
      await this.repositorio.registrarAuditoria(tx, {
        id,
        idUsuario: actor.id,
        ahora,
        pestana: 'ficha',
        cambios: diferencias(new Map(), fotoPlantilla(await this.repositorio.cabecera(id, tx), [])),
      });
      return id;
    });
    return this.ficha(id);
  }

  async renombrar(actor: UsuarioAutenticado, id: number, entrada: unknown): Promise<Plantilla> {
    const { ref } = validar(ESQUEMA_REF, entrada);
    await this.cambiar(
      actor,
      id,
      async (tx, historial) => {
        if (await this.repositorio.refRepetida(ref, id, tx)) {
          throw new ConflictException({ error: 'La referencia digitada ya está en uso.' });
        }
        const anterior = (await this.repositorio.cabecera(id, tx))?.ref ?? '';
        if (anterior !== ref) {
          await historial({
            accion: 'editar',
            referencia: ref,
            descripcion: 'Cambió la referencia',
            detalle: `Referencia: ${anterior} → ${ref}`,
          });
        }
      },
      ref,
    );
    return this.ficha(id);
  }

  /** Valida la línea contra los catálogos y el PUC. */
  private async valoresLinea(
    d: z.infer<typeof ESQUEMA_LINEA> | z.infer<typeof ESQUEMA_NUEVAS>,
    tiposContribuyente: number[],
    cuentaActual: string | null = null,
  ): Promise<Omit<ValoresLinea, 'tipo_contribuyente'>> {
    const cuenta = Number(d.cuenta);
    if (cuenta > CUENTA_MAXIMA) {
      throw new BadRequestException({
        error: `La cuenta ${d.cuenta} es muy larga para una plantilla.`,
      });
    }
    // Al editar se puede conservar una cuenta que ya no está en el PUC (hay líneas así).
    if (d.cuenta !== cuentaActual && (await this.repositorio.nombreCuenta(d.cuenta)) === null) {
      throw new BadRequestException({
        error: `La cuenta ${d.cuenta} no existe en el plan de cuentas.`,
      });
    }
    if (!(await this.repositorio.existeEnCatalogo('c_tipos_documentos', d.tipoDocumento))) {
      throw new BadRequestException({ error: 'El tipo de documento no existe.' });
    }
    for (const tc of new Set(tiposContribuyente)) {
      if (!(await this.repositorio.existeEnCatalogo('c_clasificacion_tributaria', tc))) {
        throw new BadRequestException({ error: 'El tipo de contribuyente no existe.' });
      }
    }
    if (
      d.idGrupo !== null &&
      !(await this.repositorio.existeEnCatalogo('c_accounting_category', d.idGrupo))
    ) {
      throw new BadRequestException({ error: 'El rol contable no existe.' });
    }
    return {
      tipo_doc: d.tipoDocumento,
      cuenta,
      naturaleza: d.naturaleza,
      fk_grupo_cuenta_override: d.idGrupo,
    };
  }

  /** Agrega una línea por cada tipo de contribuyente (todo o nada). */
  async agregarLineas(actor: UsuarioAutenticado, id: number, entrada: unknown): Promise<Plantilla> {
    const d = validar(ESQUEMA_NUEVAS, entrada);
    const tipos = [...new Set(d.tiposContribuyente)];
    const base = await this.valoresLinea(d, tipos);
    await this.cambiar(actor, id, async (tx, historial) => {
      const ref = (await this.repositorio.cabecera(id, tx))?.ref ?? null;
      const repetidas: string[] = [];
      for (const tc of tipos) {
        const v = { ...base, tipo_contribuyente: tc };
        if (await this.repositorio.lineaRepetida(tx, id, v, null)) {
          repetidas.push(String(tc));
          continue;
        }
        const idLinea = await this.repositorio.insertarLinea(tx, id, v);
        const [l] = await this.repositorio.lineas(id, tx, idLinea);
        if (l) {
          await historial({
            accion: 'cuenta_agregar',
            referencia: ref,
            descripcion: `Agregó la cuenta ${cuentaLegible(l)}`,
            detalle: resumenLinea(l),
          });
        }
      }
      if (repetidas.length > 0) {
        throw new ConflictException({
          error:
            repetidas.length === tipos.length
              ? 'La cuenta ya se encuentra registrada en esta plantilla.'
              : 'La cuenta ya está registrada para algunos de los tipos de contribuyente elegidos; quítelos e intente de nuevo.',
        });
      }
    });
    return this.ficha(id);
  }

  async editarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
    entrada: unknown,
  ): Promise<Plantilla> {
    const d = validar(ESQUEMA_LINEA, entrada);
    const [actual] = await this.repositorio.lineas(id, undefined, idLinea);
    const v = {
      ...(await this.valoresLinea(d, [d.tipoContribuyente], actual?.cuenta ?? null)),
      tipo_contribuyente: d.tipoContribuyente,
    };
    await this.cambiar(actor, id, async (tx, historial) => {
      const [antes] = await this.repositorio.lineas(id, tx, idLinea);
      if (!antes || (await this.repositorio.plantillaDeLinea(idLinea, tx)) !== id) {
        throw new NotFoundException({ error: 'La línea no existe en esta plantilla.' });
      }
      if (await this.repositorio.lineaRepetida(tx, id, v, idLinea)) {
        throw new ConflictException({
          error: 'Ya hay otra línea igual en esta plantilla.',
        });
      }
      await this.repositorio.actualizarLinea(tx, idLinea, v);
      const [despues] = await this.repositorio.lineas(id, tx, idLinea);
      const cambios = despues ? cambiosLinea(antes, despues) : [];
      if (despues && cambios.length > 0) {
        await historial({
          accion: 'cuenta_editar',
          referencia: (await this.repositorio.cabecera(id, tx))?.ref ?? null,
          descripcion: `Editó la cuenta ${cuentaLegible(despues)}`,
          detalle: cambios.join('\n'),
        });
      }
    });
    return this.ficha(id);
  }

  async quitarLinea(actor: UsuarioAutenticado, id: number, idLinea: number): Promise<Plantilla> {
    await this.cambiar(actor, id, async (tx, historial) => {
      const [l] = await this.repositorio.lineas(id, tx, idLinea);
      if (!l || (await this.repositorio.plantillaDeLinea(idLinea, tx)) !== id) {
        throw new NotFoundException({ error: 'La línea no existe en esta plantilla.' });
      }
      await this.repositorio.borrarLinea(tx, idLinea);
      await historial({
        accion: 'cuenta_eliminar',
        referencia: (await this.repositorio.cabecera(id, tx))?.ref ?? null,
        descripcion: `Eliminó la cuenta ${cuentaLegible(l)}`,
        detalle: resumenLinea(l),
      });
    });
    return this.ficha(id);
  }

  async clonar(actor: UsuarioAutenticado, id: number, entrada: unknown): Promise<Plantilla> {
    const { ref } = validar(ESQUEMA_REF, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const nuevo = await this.transacciones.ejecutar(async (tx) => {
      const origen = await this.repositorio.cabecera(id, tx);
      if (!origen) throw new NotFoundException({ error: 'La plantilla no existe.' });
      if (await this.repositorio.refRepetida(ref, null, tx)) {
        throw new ConflictException({ error: 'La referencia digitada ya está en uso.' });
      }
      const nuevo = await this.repositorio.insertarPlantilla(tx, ref, actor.id, ahora);
      const copiadas = await this.repositorio.copiarLineas(tx, id, nuevo);
      // Una sola fila 'clonar' en el historial, como integros.
      await this.repositorio.registrarHistorial(tx, {
        idUsuario: actor.id,
        ahora,
        accion: 'clonar',
        idPlantilla: nuevo,
        referencia: ref,
        descripcion: `Clonó desde la plantilla '${origen.ref}'`,
        detalle: `${copiadas} cuenta(s) copiada(s)`,
      });
      await this.repositorio.registrarAuditoria(tx, {
        id: nuevo,
        idUsuario: actor.id,
        ahora,
        pestana: 'listado',
        cambios: diferencias(
          new Map(),
          fotoPlantilla(
            await this.repositorio.cabecera(nuevo, tx),
            await this.repositorio.lineas(nuevo, tx),
          ),
        ),
      });
      return nuevo;
    });
    return this.ficha(nuevo);
  }

  async eliminar(actor: UsuarioAutenticado, id: number): Promise<void> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      if (!(await this.repositorio.bloquear(tx, id))) {
        throw new NotFoundException({ error: 'La plantilla no existe.' });
      }
      const productos = await this.repositorio.productosQueUsan(id, tx);
      if (productos > 0) {
        throw new ConflictException({
          error: `La plantilla no se puede eliminar: la usan ${productos} producto(s).`,
        });
      }
      const cabecera = await this.repositorio.cabecera(id, tx);
      const lineas = await this.repositorio.lineas(id, tx);
      await this.repositorio.borrarPlantilla(tx, id);
      await this.repositorio.registrarHistorial(tx, {
        idUsuario: actor.id,
        ahora,
        accion: 'eliminar',
        idPlantilla: id,
        referencia: cabecera?.ref ?? null,
        descripcion: `Eliminó la plantilla con ${lineas.length} cuenta(s)`,
        detalle: lineas.map(resumenLinea).join('\n'),
      });
      await this.repositorio.registrarAuditoria(tx, {
        id,
        idUsuario: actor.id,
        ahora,
        pestana: 'listado',
        cambios: diferencias(fotoPlantilla(cabecera, lineas), new Map()),
      });
    });
  }
}

interface Historial {
  accion: string;
  referencia: string | null;
  descripcion: string;
  detalle?: string | null;
}
