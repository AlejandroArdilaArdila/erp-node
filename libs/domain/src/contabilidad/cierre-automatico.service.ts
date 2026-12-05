import { HttpException, Injectable } from '@nestjs/common';
import { DirectorioUsuariosService } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { type Aviso, NotificacionesService } from '@erp/domain/informes';
import { formatearFecha, Reloj } from '@erp/shared';
import { BloqueosPeriodosRepositorio } from './bloqueos-periodos.repositorio.js';
import { describirRango, type Revision } from './bloqueos-periodos.reglas.js';
import { InformesCierreRepositorio } from './informes-cierre.repositorio.js';
import { OperacionBloqueosService } from './operacion-bloqueos.service.js';
import { revisionGuardada } from './acta-cierre.service.js';
import { RevisionCierreService } from './revision-cierre.service.js';
import { correrMes, limitesMes, TardiosService } from './tardios.service.js';

const ENTIDAD = 1;
/** La pantalla de bloqueos que abre la campana de Dolibarr (ruta relativa a Dolibarr). */
const URL_BLOQUEOS = '/custom/integros/src/configuracion/bloqueos_conf.php';
const VERDE = '#3bbfa8';
const AMBAR = '#e0a800';
const C = {
  activo: 'INTEGROS_BLOQUEO_AUTO_ACTIVO',
  dia: 'INTEGROS_BLOQUEO_AUTO_DIA',
  aviso: 'INTEGROS_BLOQUEO_AUTO_AVISO_DIAS',
  usuarios: 'INTEGROS_BLOQUEO_AUTO_USUARIOS',
} as const;

/** "3 facturas en borrador: 3; …" con los bloqueantes y los documentos de la DIAN sin causar. */
export function listaPendientes(r: Revision): string {
  const partes = r.bloqueantes.map((h) => `${h.titulo}: ${h.cantidad}`);
  // No impiden cerrar, pero son documentos por registrar: también van en el aviso
  for (const h of r.alertas) {
    if (h.codigo === 'documentos_dian') partes.push(`${h.titulo}: ${h.cantidad}`);
  }
  return partes.join('; ');
}

/** Días entre dos fechas 'AAAA-MM-DD' (b − a). */
function diasEntre(a: string, b: string): number {
  const ts = (f: string) =>
    Date.UTC(Number(f.slice(0, 4)), Number(f.slice(5, 7)) - 1, Number(f.slice(8, 10)));
  return Math.round((ts(b) - ts(a)) / 86_400_000);
}

/** Resultado de una vuelta: el resumen para el registro y si algo falló. */
export interface ResultadoCierreAutomatico {
  salida: string;
  errores: number;
}

/**
 * Cierre automático del mes anterior y sus avisos (PeriodoBloqueoCron::cierreAutomatico de
 * integros, que corría una vez al día y en este servidor nunca corrió). Lo llama
 * TrabajosBloqueosService una vez al día.
 *
 * - Día 1: avisa lo que falta para cerrar el mes anterior (si la empresa usa los cierres).
 * - El día de cierre: avisa al responsable de cada área con demasiados documentos tardíos.
 * - Faltando los días de aviso: avisa que el mes se va a cerrar y qué falta.
 * - Desde el día configurado, si el mes anterior no está cerrado, lo intenta cerrar. Con
 *   pendientes no cierra: avisa qué falta (una vez por día) y vuelve a intentar al día siguiente.
 *
 * Los avisos van a la campana del inicio, una sola vez por clave y usuario.
 */
@Injectable()
export class CierreAutomaticoService {
  constructor(
    private readonly operacion: OperacionBloqueosService,
    private readonly revision: RevisionCierreService,
    private readonly tardios: TardiosService,
    private readonly bloqueos: BloqueosPeriodosRepositorio,
    private readonly informes: InformesCierreRepositorio,
    private readonly notificaciones: NotificacionesService,
    private readonly directorio: DirectorioUsuariosService,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  async ejecutar(): Promise<ResultadoCierreAutomatico> {
    const v = await this.constantes.valores(Object.values(C));
    const activo = Number.parseInt(v.get(C.activo) ?? '0', 10) === 1;
    // Corrige integros: "hoy" en hora local (el PHP sin date.timezone lo tomaba en UTC)
    const hoy = formatearFecha(this.reloj.ahora());
    const diaHoy = Number(hoy.slice(8, 10));
    const dia = Number.parseInt(v.get(C.dia) ?? '8', 10);
    const usuarios = v.get(C.usuarios) ?? '';

    // Avisos que no dependen del cierre automático (cada uno decide si aplica)
    const previos = [
      await this.avisoPendientesDiaUno(hoy, activo, usuarios),
      await this.avisoTardios(hoy, dia),
    ].filter((x) => x !== '');

    if (!activo) {
      return { salida: [...previos, 'Cierre automático: desactivado.'].join(' '), errores: 0 };
    }
    if (!(dia >= 1 && dia <= 28)) {
      return {
        salida:
          'Cierre automático: el día del mes configurado no es válido (debe estar entre 1 y 28).',
        errores: 1,
      };
    }
    let avisoDias = Number.parseInt(v.get(C.aviso) ?? '3', 10);
    if (!(avisoDias >= 0 && avisoDias <= 10)) avisoDias = 0;

    let errores = 0;
    const salida: string[] = [];

    // Desde el día de cierre: el mes anterior a este
    if (diaHoy >= dia) {
      const { desde, hasta } = limitesMes(correrMes(hoy.slice(0, 7), -1));
      const periodo = describirRango(desde, hasta);
      if (await this.operacion.bloqueoQueCubre(desde, hasta)) {
        if (diaHoy === dia) salida.push(`Cierre automático: ${periodo} ya estaba bloqueado.`);
      } else {
        try {
          const { ids } = await this.operacion.crear(null, {
            modo: 'mes',
            desde,
            hasta,
            alcance: 'todo',
            grupos: [],
            motivo: 'Cierre automático del mes',
          });
          salida.push(`Cierre automático: se bloqueó ${periodo}.`);
          const avisos = ids[0] ? await this.resumenAvisos(ids[0]) : '';
          salida.push(
            await this.avisar(
              usuarios,
              {
                titulo: 'Cierre contable hecho',
                mensaje: `Se cerró la contabilidad de ${periodo}.${avisos}`,
                url: URL_BLOQUEOS,
                icono: 'fa-lock',
                color: VERDE,
              },
              `bloqueo_auto_hecho|${desde}`,
            ),
          );
        } catch (err) {
          const r = err instanceof HttpException ? err.getResponse() : null;
          const cuerpo = r && typeof r === 'object' ? (r as Record<string, unknown>) : {};
          const msg = typeof cuerpo.error === 'string' ? cuerpo.error : (err as Error).message;
          if (cuerpo.revision) {
            // Con pendientes: no cierra y avisa qué falta (una vez por día)
            salida.push(`Cierre automático: ${periodo} no se cerró por pendientes. ${msg}`);
            salida.push(
              await this.avisar(
                usuarios,
                {
                  titulo: `No se pudo cerrar ${periodo}`,
                  mensaje: `${msg} Corrígelos para que el cierre se haga solo.`,
                  url: URL_BLOQUEOS,
                  icono: 'fa-triangle-exclamation',
                  color: AMBAR,
                },
                `bloqueo_auto_pend|${desde}|${hoy}`,
              ),
            );
          } else {
            salida.push(`Cierre automático: no se pudo bloquear ${periodo}. ${msg}`);
            errores++;
          }
        }
      }
    }

    // Aviso previo: faltan exactamente los días configurados para el próximo cierre
    if (avisoDias > 0) {
      const mesCierre = diaHoy > dia ? correrMes(hoy.slice(0, 7), 1) : hoy.slice(0, 7);
      const fechaCierre = `${mesCierre}-${String(dia).padStart(2, '0')}`;
      if (diasEntre(hoy, fechaCierre) === avisoDias) {
        const { desde, hasta } = limitesMes(correrMes(mesCierre, -1));
        const periodo = describirRango(desde, hasta);
        const lista = listaPendientes(await this.revision.revisarCierre(desde, hasta, null));
        const pendientes = lista === '' ? '' : ` Hoy faltan: ${lista}.`;
        salida.push(
          await this.avisar(
            usuarios,
            {
              titulo: 'Cierre contable programado',
              mensaje: `El día ${dia} se cerrará la contabilidad de ${periodo}. Termina de contabilizar lo pendiente antes de esa fecha.${pendientes}`,
              url: URL_BLOQUEOS,
              icono: 'fa-lock',
              color: VERDE,
            },
            `bloqueo_auto|${fechaCierre}`,
          ),
        );
      }
    }

    const todo = [...previos, ...salida];
    return {
      salida: todo.length
        ? todo.join(' ')
        : 'Cierre automático: no correspondía cerrar ni avisar hoy.',
      errores,
    };
  }

  /**
   * Día 1 del mes: lo que falta para cerrar el mes anterior (decisión del contador: planear el
   * cierre y actuar con tiempo). Solo en empresas que usan los cierres: con algún periodo
   * cerrado o con el cierre automático activo.
   */
  private async avisoPendientesDiaUno(
    hoy: string,
    activo: boolean,
    usuarios: string,
  ): Promise<string> {
    if (hoy.slice(8, 10) !== '01') return '';
    if (!activo && !(await this.bloqueos.rangos(ENTIDAD)).length) return '';
    const { desde, hasta } = limitesMes(correrMes(hoy.slice(0, 7), -1));
    if (await this.operacion.bloqueoQueCubre(desde, hasta)) return '';
    const periodo = describirRango(desde, hasta);
    const pendientes = listaPendientes(await this.revision.revisarCierre(desde, hasta, null));
    if (pendientes === '') return `Pendientes del día 1: ${periodo} no tiene pendientes.`;
    return this.avisar(
      usuarios,
      {
        titulo: `Pendientes para cerrar ${periodo}`,
        mensaje: `Para cerrar ${periodo} falta: ${pendientes}. Revísalos en Bloqueos de periodos › Nuevo bloqueo › Ver resumen.`,
        url: URL_BLOQUEOS,
        icono: 'fa-list-check',
        color: AMBAR,
      },
      `bloqueo_pend_dia1|${desde}`,
    );
  }

  /**
   * El día de cierre avisa al responsable de cada área cuyos documentos tardíos del mes anterior
   * superaron el umbral. Solo a los responsables configurados (sin responsables no avisa).
   */
  private async avisoTardios(hoy: string, dia: number): Promise<string> {
    if (Number(hoy.slice(8, 10)) !== dia || !(await this.tardios.hayResponsables())) return '';
    const mes = correrMes(hoy.slice(0, 7), -1);
    const { desde, hasta } = limitesMes(mes);
    const periodo = describirRango(desde, hasta);
    const salida: string[] = [];
    for (const a of await this.tardios.excedidos(mes)) {
      if (!a.responsables.length) continue;
      salida.push(
        await this.avisar(
          a.responsables.join(','),
          {
            titulo: `Documentos tardíos en ${a.etiqueta}`,
            mensaje: `En ${a.etiqueta} se registraron ${a.actual} documentos de ${periodo} después de terminado el mes; lo normal son ${a.promedio} (umbral ${a.umbral}). Revisa si hay atraso y toma medidas.`,
            url: URL_BLOQUEOS,
            icono: 'fa-hourglass-half',
            color: AMBAR,
          },
          `bloqueo_tardios|${mes}|${a.clave}`,
        ),
      );
    }
    return salida.join(' ');
  }

  /** Avisos guardados con el bloqueo (inventario negativo, saldos contrarios), en una frase. */
  private async resumenAvisos(idBloqueo: number): Promise<string> {
    const r = revisionGuardada(await this.informes.revisionJson(idBloqueo));
    const partes = (r?.alertas ?? []).map((h) => `${h.titulo}: ${h.cantidad}`);
    return partes.length
      ? ` Quedó con avisos: ${partes.join('; ')}. El detalle está en el acta.`
      : '';
  }

  /**
   * A quién avisar: los usuarios configurados (ids separados por coma) que sigan activos o, si no
   * hay, quienes pueden ver los bloqueos.
   */
  private async destinatarios(configurados: string): Promise<number[]> {
    const ids = configurados
      .split(',')
      .map((x) => Number.parseInt(x, 10))
      .filter((x) => Number.isInteger(x) && x !== 0);
    if (ids.length) return this.directorio.idsActivosEntre(ids);
    return this.directorio.idsConPermiso(ENTIDAD, 'integros.bloqueoperiodos.leer');
  }

  private async avisar(usuarios: string, aviso: Aviso, clave: string): Promise<string> {
    const ids = await this.destinatarios(usuarios);
    if (!ids.length) return 'Cierre automático: no hay usuarios a quienes avisar.';
    const enviados = await this.notificaciones.avisarUnaVez(ids, aviso, clave);
    return `Aviso «${aviso.titulo}» enviado a ${enviados} usuario(s).`;
  }
}
