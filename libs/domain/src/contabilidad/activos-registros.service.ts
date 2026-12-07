import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, type LegacyEjecutor } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  claveRepetida,
  DEF_REGISTRO,
  fotoRegistro,
  type RegistroActivo,
  type TipoRegistro,
  vigenciaPoliza,
} from './activos-registros.reglas.js';
import {
  type ActivoAsociado,
  ActivosRegistrosRepositorio,
  type RegistroEscritura,
  type RegistroLista,
} from './activos-registros.repositorio.js';
import { diferencias, type Foto } from './informacion-tributaria.reglas.js';

/** Fila de la lista (la póliza con su vigencia de hoy). */
export type RegistroActivoVista = RegistroLista & { estadoTexto: string; vigencia: string };

export interface FichaRegistroActivo {
  registro: RegistroActivo;
  /** Activos fijos que lo tienen asociado. */
  activos: ActivoAsociado[];
}

const textoLibre = (campo: string, max: number) =>
  z.preprocess(
    (v) => (v === null || v === undefined ? '' : v),
    z
      .string({ error: `${campo}: texto inválido` })
      .trim()
      .max(max, `${campo}: máximo ${max} caracteres`),
  );
const fecha = (campo: string) =>
  z
    .string({ error: `${campo}: fecha inválida` })
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${campo}: fecha inválida`)
    .refine((f) => {
      const d = new Date(`${f}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
    }, `${campo}: fecha inválida`);
const fechaOpcional = (campo: string) =>
  z.preprocess((v) => (v === '' || v === undefined ? null : v), fecha(campo).nullable());
const ref = (mensaje: string, max: number) =>
  z.preprocess(
    (v) => (v === null || v === undefined ? '' : v),
    z.string({ error: mensaje }).trim().min(1, mensaje).max(max, `Máximo ${max} caracteres`),
  );
const comunes = {
  activo: z.boolean().default(true),
};

const ESQUEMAS = {
  inmuebles: z.strictObject({
    ...comunes,
    ref: ref('La referencia es requerida', DEF_REGISTRO.inmuebles.largoRef),
    notaria: textoLibre('Notaría', 255),
    direccion: textoLibre('Dirección', 255),
    descripcion: textoLibre('Descripción', 10000),
  }),
  vehiculos: z.strictObject({
    ...comunes,
    ref: ref('La placa es requerida', DEF_REGISTRO.vehiculos.largoRef),
    marca: textoLibre('Marca', 255),
    // Corrige integros: el modelo (SMALLINT) llegaba como texto; vacío o con letras el INSERT
    // fallaba («Error creando el vehículo»). Aquí es el año, opcional.
    modelo: z.preprocess(
      (v) => (v === '' || v === undefined ? null : typeof v === 'string' ? Number(v) : v),
      z
        .number({ error: 'Modelo: escriba el año (4 dígitos)' })
        .int('Modelo: escriba el año (4 dígitos)')
        .min(1900, 'Modelo: escriba el año (4 dígitos)')
        .max(2100, 'Modelo: escriba el año (4 dígitos)')
        .nullable(),
    ),
    cilindraje: textoLibre('Cilindraje', 50),
    color: textoLibre('Color', 50),
    numeroMatricula: textoLibre('Número de matrícula', 80),
    fechaMatricula: fechaOpcional('Fecha de matrícula'),
    fechaLicencia: fechaOpcional('Fecha de la licencia de tránsito'),
  }),
  polizas: z.strictObject({
    ...comunes,
    ref: ref('La referencia es requerida', DEF_REGISTRO.polizas.largoRef),
    aseguradora: textoLibre('Aseguradora', 255),
    montoAsegurado: z.preprocess(
      (v) => (typeof v === 'number' ? String(v) : v === null || v === undefined ? '' : v),
      z
        .string()
        .trim()
        .min(1, 'El monto asegurado es requerido')
        .regex(/^\d{1,13}(\.\d{1,2})?$/, 'Monto asegurado: use números con hasta 2 decimales')
        .refine((m) => Number(m) > 0, 'El monto asegurado es requerido'),
    ),
    descripcion: textoLibre('Descripción', 10000),
    // Corrige integros: sin fechas guardaba la de hoy como inicio y fin de la vigencia.
    fechaInicial: fecha('Inicio de la vigencia'),
    fechaFinal: fecha('Fin de la vigencia'),
  }),
} as const;

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({ error: p ? `${p.message}.` : 'Datos inválidos.' });
  }
  return r.data;
}

/** Textos de integros (saveXxxSF). */
const MENSAJES: Record<TipoRegistro, { creado: string; actualizado: string; repetido: string }> = {
  inmuebles: {
    creado: 'Inmueble creado correctamente',
    actualizado: 'Inmueble actualizado correctamente',
    repetido: 'Ya hay un inmueble con esa referencia',
  },
  vehiculos: {
    creado: 'Vehículo creado correctamente',
    actualizado: 'Vehículo actualizado correctamente',
    repetido: 'Ya hay un vehículo con esa placa',
  },
  polizas: {
    creado: 'Póliza creada correctamente',
    actualizado: 'Póliza actualizada correctamente',
    repetido: 'Ya hay una póliza con esa referencia en la misma aseguradora',
  },
};

/**
 * Inmuebles, vehículos y pólizas de los activos fijos (listInmuebles.js, listVehiculos.js y
 * listPolizas.js de integros): lista, ficha con los activos que lo usan, crear y editar con la
 * auditoría de integros (integrosAuditoriaTabsIniciar con la pestaña 'ficha').
 */
@Injectable()
export class ActivosRegistrosService {
  constructor(
    private readonly repositorio: ActivosRegistrosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  async lista(actor: UsuarioAutenticado, tipo: TipoRegistro): Promise<RegistroActivoVista[]> {
    const hoy = this.ahora().slice(0, 10);
    return (await this.repositorio.lista(tipo, actor.entity)).map((r) => ({
      ...r,
      estadoTexto: r.estado === 1 ? 'Activo' : 'Inactivo',
      vigencia: vigenciaPoliza(r.fechaInicial, r.fechaFinal, hoy),
    }));
  }

  async ficha(
    actor: UsuarioAutenticado,
    tipo: TipoRegistro,
    id: number,
  ): Promise<FichaRegistroActivo> {
    const registro = await this.repositorio.uno(tipo, actor.entity, id);
    if (!registro) {
      throw new NotFoundException({ error: `${DEF_REGISTRO[tipo].nombre} no encontrado.` });
    }
    return { registro, activos: await this.repositorio.activos(tipo, id) };
  }

  /** Lo que se escribe, ya validado. */
  private escritura(tipo: TipoRegistro, entrada: unknown): RegistroEscritura {
    const vacio: RegistroEscritura = {
      tipo,
      ref: '',
      estado: 1,
      descripcion: null,
      notaria: null,
      direccion: null,
      marca: null,
      modelo: null,
      cilindraje: null,
      color: null,
      numeroMatricula: null,
      fechaMatricula: null,
      fechaLicencia: null,
      aseguradora: null,
      montoAsegurado: null,
      fechaInicial: null,
      fechaFinal: null,
    };
    if (tipo === 'inmuebles') {
      const d = validar(ESQUEMAS.inmuebles, entrada);
      return { ...vacio, ...d, estado: d.activo ? 1 : 0 };
    }
    if (tipo === 'vehiculos') {
      const d = validar(ESQUEMAS.vehiculos, entrada);
      return { ...vacio, ...d, estado: d.activo ? 1 : 0 };
    }
    const d = validar(ESQUEMAS.polizas, entrada);
    if (d.fechaFinal < d.fechaInicial) {
      throw new BadRequestException({
        error: 'El fin de la vigencia no puede ser anterior al inicio.',
      });
    }
    return { ...vacio, ...d, estado: d.activo ? 1 : 0 };
  }

  /**
   * Corrige integros: no revisaba si ya existía; dos vehículos con la misma placa (o la misma
   * póliza dos veces) terminaban asociados a activos distintos. Se revisa bajo el candado del tipo.
   */
  private async sinRepetir(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    r: RegistroEscritura,
    excepto: number | null,
  ): Promise<void> {
    const clave = claveRepetida(r.tipo, r);
    const otros = await this.repositorio.todos(tx, r.tipo, actor.entity);
    if (otros.some((o) => o.id !== excepto && claveRepetida(r.tipo, o) === clave)) {
      throw new ConflictException({ error: `${MENSAJES[r.tipo].repetido}.` });
    }
  }

  private async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    tipo: TipoRegistro,
    id: number,
    antes: RegistroActivo | null,
    ahora: string,
  ): Promise<void> {
    const despues = await this.repositorio.uno(tipo, actor.entity, id, tx);
    const vacia: Foto = new Map();
    const cambios = diferencias(
      antes ? fotoRegistro(antes) : vacia,
      despues ? fotoRegistro(despues) : vacia,
    );
    if (cambios.length === 0) return;
    await this.repositorio.auditoria(tx, { tipo, id, idUsuario: actor.id, ahora, cambios });
  }

  /** saveXxxSF con rowid 0. */
  async crear(
    actor: UsuarioAutenticado,
    tipo: TipoRegistro,
    entrada: unknown,
  ): Promise<FichaRegistroActivo & { mensaje: string }> {
    const ahora = this.ahora();
    const r = this.escritura(tipo, entrada);
    const id = await this.transacciones.ejecutarConBloqueo(`activos-${tipo}`, async (tx) => {
      await this.sinRepetir(tx, actor, r, null);
      const nuevo = await this.repositorio.insertar(tx, {
        ...r,
        entidad: actor.entity,
        idUsuario: actor.id,
        ahora,
      });
      await this.auditar(tx, actor, tipo, nuevo, null, ahora);
      return nuevo;
    });
    return { ...(await this.ficha(actor, tipo, id)), mensaje: `${MENSAJES[tipo].creado}.` };
  }

  /** saveXxxSF con rowid. */
  async actualizar(
    actor: UsuarioAutenticado,
    tipo: TipoRegistro,
    id: number,
    entrada: unknown,
  ): Promise<FichaRegistroActivo & { mensaje: string }> {
    const ahora = this.ahora();
    const r = this.escritura(tipo, entrada);
    await this.transacciones.ejecutarConBloqueo(`activos-${tipo}`, async (tx) => {
      // Corrige integros: con un id que no existe respondía «actualizado correctamente».
      const antes = await this.repositorio.uno(tipo, actor.entity, id, tx, true);
      if (!antes) {
        throw new NotFoundException({ error: `${DEF_REGISTRO[tipo].nombre} no encontrado.` });
      }
      await this.sinRepetir(tx, actor, r, id);
      await this.repositorio.actualizar(tx, id, { ...r, idUsuario: actor.id });
      await this.auditar(tx, actor, tipo, id, antes, ahora);
    });
    return { ...(await this.ficha(actor, tipo, id)), mensaje: `${MENSAJES[tipo].actualizado}.` };
  }
}
