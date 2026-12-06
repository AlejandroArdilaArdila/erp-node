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
import { diferencias, type Foto } from './informacion-tributaria.reglas.js';
import {
  CAMPOS_PUC,
  type CatalogosPuc,
  type CuentaPuc,
  type CuentaPucFila,
  PucRepositorio,
  type ValoresCuenta,
} from './puc.repositorio.js';
import { codigoPadre, esNivelValido, fotoCuenta } from './puc.reglas.js';

const sinVacio = (v: unknown) => (v === '' || v === null ? undefined : v);
const idOpcional = z.preprocess(sinVacio, z.coerce.number().int().positive().optional());

const ESQUEMA = z
  .object({
    codigo: z.string().trim().regex(/^\d+$/, 'El código solo lleva números'),
    nombre: z.string().trim().min(1, 'Escriba el nombre').max(100),
    idTipo: z.coerce.number().int().positive('Elija el tipo de cuenta'),
    idGrupo: z.coerce.number().int().positive('Elija el grupo'),
    idClasificacion: z.coerce.number().int().positive('Elija la clasificación'),
    /** UVT (la columna es entera). */
    base: z.preprocess(sinVacio, z.coerce.number().int().min(0).max(1_000_000).default(0)),
    /** Porcentaje (2,5 = 2,5 %); se guarda /100. */
    porcentaje: z.preprocess(sinVacio, z.coerce.number().finite().min(0).max(100).default(0)),
    impuesto: z.preprocess(sinVacio, z.coerce.number().int().min(1).max(3).optional()),
    idTercero: idOpcional,
    conceptoAutorretencion: z.preprocess(
      sinVacio,
      z.coerce.number().int().min(1).max(3).optional(),
    ),
    oculta: z.boolean().default(false),
    manejaTercero: z.boolean().default(false),
    inflacion: z.boolean().default(false),
    monedaExtranjera: z.boolean().default(false),
    activa: z.boolean().default(true),
  })
  .strict();

/**
 * Plan de cuentas (PUC) de la aplicación web (reemplaza puc_conf.php y su API integrosconf):
 * listado, ficha, crear, editar, activar o inactivar y eliminar, con la auditoría de integros
 * (módulo puc). Permisos: integros.configuracion.write (el menú de integros) y, para eliminar,
 * integros.puc.delete (el controlador).
 *
 * Corrige integros: valida en el servidor el código (solo números, niveles 1/2/4/6/8/10), que el
 * padre exista y sea el prefijo del código, y que tipo, grupo y clasificación existan; no deja
 * cambiar el código de una cuenta en uso ni borrar una cuenta con hijas o usada en bancos,
 * actividades, retenciones o parámetros (integros solo miraba movimientos y plantillas y dejaba
 * referencias rotas); "activar" ya no responde "inactivada".
 */
@Injectable()
export class PucService {
  constructor(
    private readonly repositorio: PucRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  consultar(entrada: unknown): Promise<{ filas: CuentaPucFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_PUC, entrada));
  }

  catalogos(): Promise<CatalogosPuc> {
    return this.repositorio.catalogos();
  }

  async ficha(
    id: number,
  ): Promise<CuentaPuc & { usos: Array<{ donde: string; cantidad: number }> }> {
    const c = await this.repositorio.ficha(id);
    if (!c) throw new NotFoundException({ error: 'La cuenta no existe.' });
    return { ...c, usos: await this.repositorio.usos(c.codigo) };
  }

  /** Padre que tendría un código (para mostrarlo mientras se escribe). */
  async padre(codigo: unknown): Promise<{ codigo: string; nombre: string | null } | null> {
    const c = typeof codigo === 'string' ? codigo.trim() : '';
    if (!esNivelValido(c)) return null;
    const p = codigoPadre(c);
    if (p === null) return null;
    const cuenta = await this.repositorio.porCodigo(p);
    return { codigo: p, nombre: cuenta?.nombre ?? null };
  }

  buscarTerceros(q: unknown) {
    const texto = typeof q === 'string' ? q.trim() : '';
    return texto.length < 2 ? Promise.resolve([]) : this.repositorio.buscarTerceros(texto);
  }

  private async valores(entrada: unknown): Promise<ValoresCuenta> {
    const r = ESQUEMA.safeParse(entrada ?? {});
    if (!r.success) {
      const p = r.error.issues[0];
      throw new BadRequestException({
        error: p ? `${p.path.join('.') || 'Datos'}: ${p.message}.` : 'Datos inválidos.',
      });
    }
    const d = r.data;
    if (!esNivelValido(d.codigo)) {
      throw new BadRequestException({
        error:
          'El código debe tener 1, 2, 4, 6, 8 o 10 dígitos (clase, grupo, cuenta, subcuenta, auxiliar).',
      });
    }
    const padre = codigoPadre(d.codigo);
    if (padre !== null && !(await this.repositorio.porCodigo(padre))) {
      throw new BadRequestException({
        error: `Primero cree la cuenta padre ${padre}.`,
      });
    }
    const catalogos: Array<[Parameters<PucRepositorio['existeEnCatalogo']>[0], number, string]> = [
      ['c_tipos_cuentas', d.idTipo, 'El tipo de cuenta no existe.'],
      ['c_accounting_category', d.idGrupo, 'El grupo no existe.'],
      ['c_clasificaciones', d.idClasificacion, 'La clasificación no existe.'],
    ];
    for (const [tabla, id, mensaje] of catalogos) {
      if (!(await this.repositorio.existeEnCatalogo(tabla, id))) {
        throw new BadRequestException({ error: mensaje });
      }
    }
    if (d.idTercero !== undefined && !(await this.repositorio.terceroExiste(d.idTercero))) {
      throw new BadRequestException({ error: 'El tercero asociado no existe.' });
    }
    return {
      codigo: d.codigo,
      nombre: d.nombre,
      fk_cuenta_padre: padre,
      fk_tipo_cuenta: d.idTipo,
      fk_grupo_cuenta: d.idGrupo,
      fk_clasificacion: d.idClasificacion,
      tercero: d.manejaTercero ? 1 : 0,
      inflacion: d.inflacion ? 1 : 0,
      oculto: d.oculta ? 1 : 0,
      moneda_extranjera: d.monedaExtranjera ? 1 : 0,
      fk_impuesto: d.impuesto ?? null,
      fk_tercero: d.idTercero ?? null,
      base: d.base,
      // Como integros: el porcentaje se guarda como fracción (2,5 % → 0.025).
      porcentaje: Math.round((d.porcentaje / 100) * 1e7) / 1e7,
      estado: d.activa ? 1 : 0,
      concepto_autorretencion: d.conceptoAutorretencion ?? null,
    };
  }

  /** Escribe y deja en la auditoría lo que cambió (en la misma transacción). */
  private async escribir(
    actor: UsuarioAutenticado,
    id: number | null,
    accion: (tx: Parameters<Parameters<TransaccionesLegado['ejecutar']>[0]>[0]) => Promise<number>,
  ): Promise<number> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const antes = id === null ? null : await this.repositorio.ficha(id, tx);
      if (id !== null && !antes) throw new NotFoundException({ error: 'La cuenta no existe.' });
      const nuevoId = await accion(tx);
      const despues = await this.repositorio.ficha(nuevoId, tx);
      const nombrePadre = async (c: CuentaPuc | null) =>
        c?.codigoPadre
          ? ((await this.repositorio.porCodigo(c.codigoPadre, tx))?.nombre ?? null)
          : null;
      const cambios = diferencias(
        antes ? fotoCuenta(antes, await nombrePadre(antes)) : (new Map() as Foto),
        despues ? fotoCuenta(despues, await nombrePadre(despues)) : (new Map() as Foto),
      );
      if (cambios.length > 0) {
        await this.repositorio.registrarAuditoria(tx, {
          id: nuevoId,
          idUsuario: actor.id,
          ahora,
          cambios,
        });
      }
      return nuevoId;
    });
  }

  async crear(actor: UsuarioAutenticado, entrada: unknown): Promise<CuentaPuc> {
    const v = await this.valores(entrada);
    const id = await this.escribir(actor, null, async (tx) => {
      if (await this.repositorio.codigoRepetido(v.codigo, null, tx)) {
        throw new ConflictException({ error: `La cuenta ${v.codigo} ya se encuentra registrada.` });
      }
      return this.repositorio.insertar(tx, v);
    });
    return this.ficha(id);
  }

  async editar(actor: UsuarioAutenticado, id: number, entrada: unknown): Promise<CuentaPuc> {
    const v = await this.valores(entrada);
    const actual = await this.repositorio.ficha(id);
    if (!actual) throw new NotFoundException({ error: 'La cuenta no existe.' });
    if (actual.codigo !== v.codigo) {
      const usos = await this.repositorio.usos(actual.codigo);
      if (usos.length > 0) {
        throw new ConflictException({
          error: `No se puede cambiar el código ${actual.codigo}: lo usan ${usos
            .map((u) => `${u.cantidad} ${u.donde}`)
            .join(', ')}. Cree una cuenta nueva.`,
        });
      }
    }
    await this.escribir(actor, id, async (tx) => {
      if (await this.repositorio.codigoRepetido(v.codigo, id, tx)) {
        throw new ConflictException({ error: `Ya existe otra cuenta con el código ${v.codigo}.` });
      }
      await this.repositorio.actualizar(tx, id, v);
      return id;
    });
    return this.ficha(id);
  }

  async cambiarEstado(actor: UsuarioAutenticado, id: number, activa: unknown): Promise<CuentaPuc> {
    if (typeof activa !== 'boolean') {
      throw new BadRequestException({ error: 'Indique si la cuenta queda activa.' });
    }
    await this.escribir(actor, id, async (tx) => {
      await this.repositorio.actualizar(tx, id, { estado: activa ? 1 : 0 });
      return id;
    });
    return this.ficha(id);
  }

  async eliminar(actor: UsuarioAutenticado, id: number): Promise<void> {
    const actual = await this.repositorio.ficha(id);
    if (!actual) throw new NotFoundException({ error: 'La cuenta no existe.' });
    const usos = await this.repositorio.usos(actual.codigo);
    if (usos.length > 0) {
      throw new ConflictException({
        error: `No se puede eliminar: la cuenta tiene ${usos
          .map((u) => `${u.cantidad} ${u.donde}`)
          .join(', ')}. Puede inactivarla.`,
        usos,
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const nombrePadre = actual.codigoPadre
        ? ((await this.repositorio.porCodigo(actual.codigoPadre, tx))?.nombre ?? null)
        : null;
      await this.repositorio.borrar(tx, id);
      await this.repositorio.registrarAuditoria(tx, {
        id,
        idUsuario: actor.id,
        ahora,
        cambios: diferencias(fotoCuenta(actual, nombrePadre), new Map() as Foto),
      });
    });
  }
}
