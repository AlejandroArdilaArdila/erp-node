import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { AvisosPosService } from '@erp/domain/tiempo-real';
import { AppConfig, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  ActualizacionPosWebRepositorio,
  type PublicacionPos,
} from './actualizacion-pos-web.repositorio.js';
import {
  type CambioConfiguracionPos,
  ConfiguracionPosWebRepositorio,
} from './configuracion-pos-web.repositorio.js';
import { sinHtml } from './turnos-pos-web.service.js';

const ENTIDAD = 1;
const CARD = '/custom/integrospos/admin/actualizacionPos.php';
const POR_PAGINA = 10;
const CONSTANTES = [
  'POS_UPDATE_BUILD',
  'POS_UPDATE_CHANGELOG',
  'POS_UPDATE_FORZAR',
  'POS_UPDATE_VERSION',
];
const ETIQUETAS: Record<string, string> = {
  POS_UPDATE_VERSION: 'Actualización POS: versión',
  POS_UPDATE_BUILD: 'Actualización POS: número de versión',
  POS_UPDATE_CHANGELOG: 'Actualización POS: cambios',
  POS_UPDATE_FORZAR: 'Actualización POS: forzar',
};

export interface PantallaActualizacionPos {
  version: string;
  build: string;
  changelog: string;
  forzar: boolean;
  /** Donde el POS de escritorio descarga los instaladores (POS_ACTUALIZACION_URL_BASE). */
  instaladores: { windows: string; linux: string };
  historial: {
    pagina: number;
    paginas: number;
    total: number;
    /** De la más nueva a la más vieja; `anterior` = la publicación previa, para ver qué cambió. */
    filas: Array<PublicacionPos & { anterior: PublicacionPos | null; ultima: boolean }>;
  };
}

const esquema = z.object({
  version: z.union([z.string(), z.number()]).transform((v) => String(v)),
  build: z.union([z.string(), z.number()]).transform((v) => String(v)),
  changelog: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  forzar: z.boolean().optional().default(false),
});

/** dol_print_date(…, 'dayhour') en es_CO: "27/11/2026 07:27 PM". */
function fechaDolibarr(t: string): string {
  const [d, h = '00:00:00'] = t.split(' ');
  const [a, m, dia] = d.split('-');
  const [hh, mm] = h.split(':').map(Number);
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${dia}/${m}/${a} ${String(h12).padStart(2, '0')}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
}

/**
 * Actualización del POS de escritorio (custom/integrospos/admin/actualizacionPos.php): la versión
 * vigente (POS_UPDATE_VERSION, _BUILD, _CHANGELOG, _FORZAR) con su historial de publicaciones. Al
 * guardar, las cajas actualizan su base local (ActualizacionPosCambiada); "Notificar" les avisa que
 * hay una actualización (ActualizacionPOSDisponible) y marca la última publicación como notificada.
 * Solo administradores; auditoría config_pos (pestaña actualizacion).
 *
 * Corrige integrospos: sin API key del usuario no se avisaba a las cajas; ahora el aviso sale con el
 * receptor configurado (INTEGROSPOS_WSS_API_KEY), como todos los avisos de erp-node.
 * Pendiente: subir los instaladores (.exe / .deb) sigue en el ERP actual (ver docs/pendientes-equipo.md).
 */
@Injectable()
export class ActualizacionPosWebService {
  constructor(
    private readonly repositorio: ActualizacionPosWebRepositorio,
    private readonly auditoria: ConfiguracionPosWebRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly avisos: AvisosPosService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo un administrador publica actualizaciones del POS.',
      });
    }
  }

  async pantalla(actor: UsuarioAutenticado, pagina = 1): Promise<PantallaActualizacionPos> {
    this.exigirAdmin(actor);
    const v = await this.constantes.valores(CONSTANTES);
    const total = await this.repositorio.contar(ENTIDAD);
    const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
    const p = Math.min(Math.max(1, Math.trunc(pagina) || 1), paginas);
    const h = await this.repositorio.historial(ENTIDAD, (p - 1) * POR_PAGINA, POR_PAGINA);
    const visibles = h.filas.slice(0, POR_PAGINA);
    const base = this.config.urlBaseActualizacionPos.replace(/\/+$/, '');
    const forzar = v.get('POS_UPDATE_FORZAR');
    return {
      version: v.get('POS_UPDATE_VERSION') ?? '',
      build: v.get('POS_UPDATE_BUILD') ?? '',
      changelog: v.get('POS_UPDATE_CHANGELOG') ?? '',
      // Sin guardar, integros muestra "forzar" marcado.
      forzar: forzar === undefined ? true : !['', '0'].includes(forzar),
      instaladores: { windows: `${base}/pos.exe`, linux: `${base}/pos.deb` },
      historial: {
        pagina: p,
        paginas,
        total,
        filas: visibles.map((f, i) => ({
          ...f,
          anterior: h.filas[i + 1] ?? null,
          ultima: p === 1 && i === 0,
        })),
      },
    };
  }

  async guardar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<PantallaActualizacionPos> {
    this.exigirAdmin(actor);
    const p = esquema.safeParse(cuerpo ?? {});
    const obligatorio = 'El campo Versión / Nro de Versión es obligatorio';
    if (!p.success) throw new BadRequestException({ error: obligatorio });
    const version = sinHtml(p.data.version);
    // GETPOST 'int': solo un entero.
    const build = /^\s*-?\d+\s*$/.test(p.data.build) ? Number.parseInt(p.data.build, 10) : 0;
    if (version === '' || build <= 0) throw new BadRequestException({ error: obligatorio });
    const changelog = p.data.changelog;
    const forzar = p.data.forzar;
    const ahora = formatearFechaHora(this.reloj.ahora());
    const actuales = await this.constantes.valores(CONSTANTES);
    const valores: Record<string, string> = {
      POS_UPDATE_VERSION: version,
      POS_UPDATE_BUILD: String(build),
      POS_UPDATE_CHANGELOG: changelog,
      POS_UPDATE_FORZAR: forzar ? '1' : '0',
    };
    // dolibarr_set_const con valor vacío borra la constante.
    const nuevas = new Map(Object.entries(valores).filter(([, val]) => val !== ''));
    await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.foto(tx, actuales);
      for (const [k, val] of Object.entries(valores))
        await this.constantes.guardar(tx, k, val, ENTIDAD);
      await this.repositorio.publicar(tx, {
        entidad: ENTIDAD,
        version,
        build,
        changelog,
        forzar,
        idUsuario: actor.id,
        ahora,
      });
      await this.auditar(tx, actor, ahora, antes, nuevas);
    });
    // Las cajas actualizan su base local; la notificación de actualización es aparte.
    this.avisar('ActualizacionPosCambiada', { version, build, changelog, forzar });
    return this.pantalla(actor);
  }

  async notificar(actor: UsuarioAutenticado): Promise<PantallaActualizacionPos> {
    this.exigirAdmin(actor);
    const v = await this.constantes.valores(CONSTANTES);
    const version = v.get('POS_UPDATE_VERSION') ?? '';
    const build = Number.parseInt(v.get('POS_UPDATE_BUILD') ?? '0', 10) || 0;
    if (version === '' || build <= 0) {
      throw new BadRequestException({
        error: 'Debe guardar una versión y build antes de notificar.',
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.foto(tx, v);
      await this.repositorio.marcarNotificada(tx, ENTIDAD, ahora);
      await this.auditar(tx, actor, ahora, antes, v);
    });
    this.avisar('ActualizacionPOSDisponible', {
      version,
      build,
      changelog: v.get('POS_UPDATE_CHANGELOG') ?? '',
      forzar: !['', '0'].includes(v.get('POS_UPDATE_FORZAR') ?? ''),
    });
    return this.pantalla(actor);
  }

  /** integrospos_wss_emit_actualizacion_pos: datos con el usuario destino (el receptor). */
  private avisar(
    evento: string,
    d: { version: string; build: number; changelog: string; forzar: boolean },
  ): void {
    this.avisos.avisar(async () => {
      const r = await this.avisos.receptor();
      return {
        evento,
        tipo: 'update',
        entidad: 'actualizacion_pos',
        datos: { ...d, idusuario: r.usuario?.id ?? null },
      };
    });
  }

  /**
   * Campos de la foto de integros que toca esta pestaña: las constantes (con los valores dados: dentro
   * de la transacción ConstantesService no ve lo recién guardado) y el historial.
   */
  private async foto(
    tx: LegacyEjecutor,
    v: Map<string, string>,
  ): Promise<Array<{ campo: string; etiqueta: string; valor: string }>> {
    const f: Array<{ campo: string; etiqueta: string; valor: string }> = [];
    for (const k of CONSTANTES) {
      const val = v.get(k);
      // POS_UPDATE_FORZAR es un sí/no: sin guardar cuenta como "No".
      if (k === 'POS_UPDATE_FORZAR') {
        f.push({
          campo: `const_${k}`,
          etiqueta: `${ETIQUETAS[k]} (${k})`,
          valor: ['', '0', undefined].includes(val) ? 'No' : 'Sí',
        });
      } else if (val !== undefined) {
        f.push({ campo: `const_${k}`, etiqueta: `${ETIQUETAS[k]} (${k})`, valor: val.trim() });
      }
    }
    for (const o of await this.repositorio.todas(tx, ENTIDAD)) {
      f.push({
        campo: `actualizacion_${o.id}`,
        etiqueta: `Actualización POS #${o.id}`,
        valor:
          `versión ${o.version} (build ${o.build})${o.forzar ? ' · forzada' : ''}` +
          `${o.archivos ? ` · archivos: ${o.archivos}` : ''}` +
          `${o.notificada ? ` · notificada ${fechaDolibarr(o.notificada)}` : ''}`,
      });
    }
    return f;
  }

  private async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    ahora: string,
    antes: Array<{ campo: string; etiqueta: string; valor: string }>,
    constantes: Map<string, string>,
  ): Promise<void> {
    const despues = await this.foto(tx, constantes);
    const fa = new Map(antes.map((x) => [x.campo, x]));
    const fd = new Map(despues.map((x) => [x.campo, x]));
    const cambios: CambioConfiguracionPos[] = [];
    for (const campo of new Set([...fa.keys(), ...fd.keys()])) {
      const a = fa.get(campo)?.valor ?? '';
      const d = fd.get(campo)?.valor ?? '';
      if (a === d || (['', '0'].includes(a) && ['', '0'].includes(d))) continue;
      cambios.push({
        campo,
        etiqueta: (fd.get(campo) ?? fa.get(campo))!.etiqueta,
        antes: a,
        despues: d,
      });
    }
    if (cambios.length === 0) return;
    await this.auditoria.registrarAuditoria(tx, {
      entidad: ENTIDAD,
      idUsuario: actor.id,
      ahora,
      cambios,
      card: CARD,
    });
  }
}
