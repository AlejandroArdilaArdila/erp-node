import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConfiguracionAppPosService } from '@erp/domain/configuracion';
import { AvisosPosService } from '@erp/domain/tiempo-real';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { ComisionesMetodoWebRepositorio } from './comisiones-metodo-web.repositorio.js';
import { ConfiguracionPosWebRepositorio } from './configuracion-pos-web.repositorio.js';
import {
  DomiciliosPosWebRepositorio,
  type FilaTipoDomicilio,
} from './domicilios-pos-web.repositorio.js';

const ENTIDAD = 1;
const CARD = '/custom/integrospos/admin/domicilios.php';

export interface TipoDomicilioWeb {
  id: number;
  tipo: string;
  descripcion: string;
  idServicio: number | null;
  servicio: string;
  activo: boolean;
  usos: number;
}
export interface PantallaDomicilios {
  tipos: TipoDomicilioWeb[];
  servicios: Array<{ id: number; label: string }>;
}

const esquema = z.object({
  tipo: z
    .string()
    .transform((v) => v.trim())
    .refine((v) => v !== '', 'El campo Tipo es obligatorio')
    .refine((v) => v.length <= 100, 'El tipo admite máximo 100 caracteres'),
  descripcion: z
    .string()
    .nullish()
    .transform((v) => (v ?? '').trim())
    .refine((v) => v.length <= 255, 'La descripción admite máximo 255 caracteres'),
  fkProduct: z.coerce
    .number()
    .int()
    .nullish()
    .transform((v) => (v && v > 0 ? v : null)),
});

/** trim($texto, ' -') de PHP. */
const recortar = (v: string) => v.replace(/^[ -]+|[ -]+$/g, '');

/** Texto de la auditoría (integrosConfigPosTabsFoto, sección Domicilios). */
function textoAuditoria(d: FilaTipoDomicilio): string {
  const producto = d.fk_product ? recortar(`${d.ref ?? ''} - ${d.label ?? ''}`) : '(ninguno)';
  return (
    `${d.tipo}${d.descripcion ? ` - ${d.descripcion}` : ''} · producto: ${producto} · ` +
    `${d.active === 1 ? 'activo' : 'inactivo'}`
  ).trim();
}

/**
 * Tipos de domicilio del POS (custom/integrospos/admin/domicilios.php): nombre, descripción y el
 * servicio que el POS cobra. Solo administradores. Auditoría config_pos (pestaña domicilios) y aviso
 * ConfiguracionPOSCambiada con config.domicilios (integrospos_wss_emit_domicilios).
 *
 * Corrige integrospos:
 *  - Un tipo de más de 100 caracteres era un error de base de datos.
 *  - El servicio no se validaba (cualquier id, también un producto que no es servicio).
 *  - Editar o eliminar un tipo que no existe respondía "correctamente" y avisaba a las cajas: ahora 404.
 *  - Eliminar un tipo usado en domicilios los dejaba apuntando a nada: ahora se pide desactivarlo
 *    (activar / desactivar no existía en la pantalla; los inactivos no llegan al POS).
 *  - El aviso repetía un tipo si su servicio tenía varias filas de extrafields (LEFT JOIN): ahora se
 *    arma igual que la configuración inicial del POS, una vez por tipo.
 */
@Injectable()
export class DomiciliosPosWebService {
  constructor(
    private readonly repositorio: DomiciliosPosWebRepositorio,
    private readonly catalogos: ComisionesMetodoWebRepositorio,
    private readonly auditoria: ConfiguracionPosWebRepositorio,
    private readonly configuracionPos: ConfiguracionAppPosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly avisos: AvisosPosService,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({ error: 'Solo un administrador configura los domicilios.' });
    }
  }

  async pantalla(actor: UsuarioAutenticado): Promise<PantallaDomicilios> {
    this.exigirAdmin(actor);
    const [tipos, servicios] = await Promise.all([
      this.repositorio.listar(ENTIDAD),
      this.catalogos.servicios(ENTIDAD),
    ]);
    return {
      tipos: tipos.map((d) => ({
        id: d.rowid,
        tipo: d.tipo,
        descripcion: d.descripcion ?? '',
        idServicio: d.fk_product,
        servicio: d.fk_product ? `${d.ref ?? ''} - ${d.label ?? ''}` : '',
        activo: d.active === 1,
        usos: d.usos,
      })),
      servicios,
    };
  }

  async guardar(
    actor: UsuarioAutenticado,
    id: number | null,
    cuerpo: unknown,
  ): Promise<PantallaDomicilios & { mensaje: string }> {
    this.exigirAdmin(actor);
    const p = esquema.safeParse(cuerpo ?? {});
    if (!p.success) {
      const e = p.error.issues[0];
      throw new BadRequestException({
        error: e?.code === 'custom' ? `${e.message}.` : 'Datos incompletos.',
      });
    }
    const d = p.data;
    if (d.fkProduct !== null) {
      const servicios = await this.catalogos.servicios(ENTIDAD);
      if (!servicios.some((x) => x.id === d.fkProduct)) {
        throw new BadRequestException({ error: 'Seleccione un servicio a la venta.' });
      }
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      let antes: FilaTipoDomicilio | null = null;
      let nuevoId = id ?? 0;
      if (id === null) {
        nuevoId = await this.repositorio.crear(tx, { entidad: ENTIDAD, ...d });
      } else {
        antes = await this.repositorio.unoParaCambiar(tx, ENTIDAD, id);
        if (!antes) throw new NotFoundException({ error: 'El tipo de domicilio ya no existe.' });
        await this.repositorio.actualizar(tx, { id, ...d });
      }
      await this.auditar(tx, actor, ahora, antes, nuevoId);
    });
    await this.avisarCajas(
      id === null ? 'create' : 'modify',
      id === null ? 'Tipo de domicilio agregado.' : 'Tipo de domicilio actualizado.',
    );
    return {
      ...(await this.pantalla(actor)),
      mensaje:
        id === null
          ? 'Tipo de domicilio agregado correctamente.'
          : 'Tipo de domicilio actualizado correctamente.',
    };
  }

  async activar(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<PantallaDomicilios & { mensaje: string }> {
    this.exigirAdmin(actor);
    const p = z.object({ activo: z.boolean() }).safeParse(cuerpo);
    if (!p.success) throw new BadRequestException({ error: 'Datos incompletos.' });
    const activo = p.data.activo;
    const ahora = formatearFechaHora(this.reloj.ahora());
    const cambio = await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.repositorio.unoParaCambiar(tx, ENTIDAD, id);
      if (!antes) throw new NotFoundException({ error: 'El tipo de domicilio ya no existe.' });
      if ((antes.active === 1) === activo) return false;
      await this.repositorio.ponerActivo(tx, id, activo);
      await this.auditar(tx, actor, ahora, antes, id);
      return true;
    });
    const mensaje = activo ? 'Tipo de domicilio activado.' : 'Tipo de domicilio desactivado.';
    if (cambio) await this.avisarCajas('modify', mensaje);
    return { ...(await this.pantalla(actor)), mensaje };
  }

  async eliminar(
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<PantallaDomicilios & { mensaje: string }> {
    this.exigirAdmin(actor);
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.repositorio.unoParaCambiar(tx, ENTIDAD, id);
      if (!antes) throw new NotFoundException({ error: 'El tipo de domicilio ya no existe.' });
      if (antes.usos > 0) {
        throw new ConflictException({
          error: `El tipo "${antes.tipo}" está en ${antes.usos} domicilio(s): desactívelo en lugar de eliminarlo.`,
        });
      }
      await this.repositorio.eliminar(tx, id);
      await this.auditar(tx, actor, ahora, antes, null);
    });
    await this.avisarCajas('delete', 'Tipo de domicilio eliminado.');
    return { ...(await this.pantalla(actor)), mensaje: 'Tipo de domicilio eliminado.' };
  }

  private async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    ahora: string,
    antes: FilaTipoDomicilio | null,
    idDespues: number | null,
  ): Promise<void> {
    const despues =
      idDespues === null
        ? null
        : ((await this.repositorio.listar(ENTIDAD, tx)).find((d) => d.rowid === idDespues) ?? null);
    const fila = despues ?? antes;
    if (!fila) return;
    const a = antes ? textoAuditoria(antes) : '';
    const d = despues ? textoAuditoria(despues) : '';
    if (a === d) return;
    await this.auditoria.registrarAuditoria(tx, {
      entidad: ENTIDAD,
      idUsuario: actor.id,
      ahora,
      cambios: [
        {
          campo: `domicilio_${fila.rowid}`,
          etiqueta: `Tipo de domicilio #${fila.rowid}`,
          antes: a,
          despues: d,
        },
      ],
      card: CARD,
    });
  }

  /** integrospos_wss_emit_domicilios: los tipos activos como los recibe el POS. */
  private async avisarCajas(tipo: string, mensaje: string): Promise<void> {
    const domicilios = await this.configuracionPos.tiposDomicilioPos();
    this.avisos.avisar({
      evento: 'ConfiguracionPOSCambiada',
      tipo,
      entidad: 'config',
      datos: { type: tipo, mensaje, config: { domicilios } },
    });
  }
}
