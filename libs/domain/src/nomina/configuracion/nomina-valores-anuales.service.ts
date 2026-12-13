import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { diferencias } from './auditoria-nomina.js';
import { NominaConfiguracionAuditoriaRepositorio } from './nomina-configuracion-auditoria.repositorio.js';
import {
  type DatosAnio,
  NominaValoresAnualesRepositorio,
  type ValoresAnio,
} from './nomina-valores-anuales.repositorio.js';

const ENTIDAD = 1;
/** Máximo de una columna INT de MySQL. */
const MAX_INT = 2147483647n;

/** Pesos enteros (columna INT): número o texto sin decimales. */
const pesos = (campo: string) =>
  z.union([z.number(), z.string()]).transform((v, ctx) => {
    const s = (typeof v === 'number' ? String(v) : v).trim();
    if (!/^\d{1,10}$/.test(s) || BigInt(s) > MAX_INT) {
      ctx.addIssue({ code: 'custom', message: `${campo} debe ser un valor entero en pesos` });
      return z.NEVER;
    }
    return s.replace(/^0+(?=\d)/, '');
  });

const ESQUEMA = z
  .object({
    anio: z.coerce.number().int().min(2000).max(2100),
    salarioMinimo: pesos('el salario mínimo'),
    auxilioTransporte: pesos('el auxilio de transporte'),
    uvt: pesos('la UVT'),
    uvtRetencion: pesos('las UVT de retención'),
  })
  .strict();

/**
 * Valores anuales de nómina: el diccionario "Nomina Año Fiscal" (llx_c_nomina_configuracion: salario
 * mínimo, auxilio de transporte, UVT y UVT mínimas de retención de cada año) que Dolibarr edita en
 * admin/dict.php (solo administradores): listar, crear, modificar, activar / desactivar y eliminar.
 *
 * Corrige Dolibarr:
 *  - dict.php aceptaba años repetidos (el liquidador toma uno cualquiera) y cualquier año: aquí uno
 *    por año, entre 2000 y 2100 (el rango del selector del liquidador, nomina-config-anio).
 *  - Aceptaba decimales o texto en columnas enteras (MySQL los redondeaba o fallaba): aquí pesos
 *    enteros.
 *  - El id nuevo era MAX(rowid) + 1 (dos altas a la vez chocaban): aquí autoincremento.
 *  - dict.php no dejaba auditoría: aquí cada cambio queda en la auditoría de integros como los
 *    "Valores del año" del liquidador (nomina_configuracion, pestaña anio).
 */
@Injectable()
export class NominaValoresAnualesService {
  constructor(
    private readonly repositorio: NominaValoresAnualesRepositorio,
    private readonly configuracion: NominaConfiguracionAuditoriaRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo un administrador cambia los valores anuales de nómina.',
      });
    }
  }

  private validar(entrada: unknown): DatosAnio {
    const r = ESQUEMA.safeParse(entrada ?? {});
    if (!r.success) {
      const p = r.error.issues[0];
      throw new BadRequestException({
        error: p ? `${p.path.join('.') || 'Datos'}: ${p.message}.` : 'Datos inválidos.',
      });
    }
    return r.data;
  }

  async listar(actor: UsuarioAutenticado): Promise<ValoresAnio[]> {
    this.exigirAdmin(actor);
    return this.repositorio.listar();
  }

  /** Escribe con la foto de la auditoría (nomina_configuracion / anio) antes y después. */
  private async conAuditoria(
    actor: UsuarioAutenticado,
    escribir: (tx: LegacyEjecutor) => Promise<void>,
  ): Promise<void> {
    await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.configuracion.fotoAnios(tx);
      await escribir(tx);
      await this.configuracion.registrarAuditoria(tx, {
        modulo: 'nomina_configuracion',
        card: '/custom/nomina/liquidador_list.php#anio',
        elementtype: 'nomina_configuracion',
        idElemento: ENTIDAD,
        idUsuario: actor.id,
        ahora: formatearFechaHora(this.reloj.ahora()),
        cambios: diferencias(antes, await this.configuracion.fotoAnios(tx)),
      });
    });
  }

  private async existente(tx: LegacyEjecutor, id: number): Promise<ValoresAnio> {
    const fila = await this.repositorio.paraActualizar(tx, id);
    if (!fila) throw new NotFoundException({ error: 'Los valores de ese año no existen.' });
    return fila;
  }

  private async exigirAnioLibre(tx: LegacyEjecutor, anio: number, excepto = 0): Promise<void> {
    if (await this.repositorio.anioOcupado(tx, anio, excepto)) {
      throw new ConflictException({ error: `Ya existen los valores del año ${anio}.` });
    }
  }

  async crear(actor: UsuarioAutenticado, entrada: unknown): Promise<ValoresAnio[]> {
    this.exigirAdmin(actor);
    const datos = this.validar(entrada);
    await this.conAuditoria(actor, async (tx) => {
      await this.exigirAnioLibre(tx, datos.anio);
      await this.repositorio.crear(tx, datos);
    });
    return this.repositorio.listar();
  }

  async modificar(actor: UsuarioAutenticado, id: number, entrada: unknown): Promise<ValoresAnio[]> {
    this.exigirAdmin(actor);
    const datos = this.validar(entrada);
    await this.conAuditoria(actor, async (tx) => {
      await this.existente(tx, id);
      await this.exigirAnioLibre(tx, datos.anio, id);
      await this.repositorio.modificar(tx, id, datos);
    });
    return this.repositorio.listar();
  }

  async cambiarActivo(
    actor: UsuarioAutenticado,
    id: number,
    activo: unknown,
  ): Promise<ValoresAnio[]> {
    this.exigirAdmin(actor);
    if (typeof activo !== 'boolean') {
      throw new BadRequestException({ error: 'activo: debe ser true o false.' });
    }
    await this.conAuditoria(actor, async (tx) => {
      await this.existente(tx, id);
      await this.repositorio.cambiarActivo(tx, id, activo);
    });
    return this.repositorio.listar();
  }

  async eliminar(actor: UsuarioAutenticado, id: number): Promise<ValoresAnio[]> {
    this.exigirAdmin(actor);
    await this.conAuditoria(actor, async (tx) => {
      await this.existente(tx, id);
      await this.repositorio.eliminar(tx, id);
    });
    return this.repositorio.listar();
  }
}
