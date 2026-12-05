import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { PAISES_ES } from '@erp/dolibarr';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type CambioConfiguracion,
  ConfiguracionGeneralWebRepositorio,
} from './configuracion-general-web.repositorio.js';
import { ConstantesService } from './constantes.service.js';

const ENTIDAD = 1;
const CARD = '/custom/integros/src/configuracion/integros_global_conf.php';

export const SECCIONES_GENERAL = ['empresa', 'representante', 'contador', 'revisor'] as const;
export type SeccionGeneral = (typeof SECCIONES_GENERAL)[number];
const NUMERO_SECCION: Record<SeccionGeneral, number> = {
  empresa: 1,
  representante: 2,
  contador: 3,
  revisor: 4,
};

/** Etiquetas de la auditoría (integrosConfigTabsEtiqueta, textos propios de la configuración general). */
const ETIQUETAS: Record<string, string> = {
  MAIN_INFO_SOCIETE_NOM: 'Compañía: nombre de la empresa',
  MAIN_INFO_SOCIETE_ADDRESS: 'Compañía: dirección',
  MAIN_INFO_SOCIETE_COUNTRY: 'Compañía: país',
  MAIN_INFO_SOCIETE_STATE: 'Compañía: departamento',
  MAIN_INFO_SOCIETE_TOWN: 'Compañía: ciudad',
  MAIN_INFO_SOCIETE_TOWN_ID: 'Compañía: ciudad (DIAN)',
  MAIN_INFO_SOCIETE_ZIP: 'Compañía: código postal',
  MAIN_INFO_SOCIETE_TEL: 'Compañía: teléfono',
  MAIN_INFO_SOCIETE_FAX: 'Compañía: fax',
  MAIN_INFO_SOCIETE_MAIL: 'Compañía: email',
  MAIN_INFO_SOCIETE_WEB: 'Compañía: web',
  MAIN_INFO_SIRET: 'Compañía: tipo de identificación',
  MAIN_INFO_SIREN: 'Compañía: documento',
  MAIN_INFO_APE: 'Compañía: CIIU',
  MAIN_INFO_CLAS_TRIBUTARIA: 'Compañía: clasificación tributaria',
  MAIN_INFO_AUTORETENCION: 'Compañía: autorretención (art. 114-1 E.T)',
  MAIN_INFO_AUTORETENCION_BASE_UVT: 'Compañía: base mínima autorretención (UVT)',
  MAIN_INFO_AUTORETEFUENTE: 'Compañía: autorretenedor de ReteFuente',
  MAIN_INFO_AUTORETEICA: 'Compañía: autorretenedor de ReteICA',
  MAIN_INFO_COSTCENTER: 'Compañía: aplica centros de costos',
  MAIN_INFO_NOMBRE_RP: 'Representante legal: nombre',
  MAIN_INFO_TIPO_DOC_RP: 'Representante legal: tipo de identificación',
  MAIN_INFO_DOCUMENTO_RP: 'Representante legal: documento',
  MAIN_INFO_TELEFONO_RP: 'Representante legal: teléfono',
  MAIN_INFO_ACCOUNTANT_NAME: 'Contador: nombre',
  MAIN_INFO_ACCOUNTANT_TYPE_DOC: 'Contador: tipo de identificación',
  MMAIN_INFO_ACCOUNTANT_DOC: 'Contador: documento',
  MAIN_INFO_ACCOUNTANT_CODE: 'Contador: tarjeta profesional',
  MAIN_INFO_ACCOUNTANT_ADDRESS: 'Contador: dirección',
  MAIN_INFO_ACCOUNTANT_TOWN: 'Contador: ciudad',
  MAIN_INFO_ACCOUNTANT_COUNTRY: 'Contador: país',
  MAIN_INFO_ACCOUNTANT_STATE: 'Contador: departamento',
  MAIN_INFO_ACCOUNTANT_PHONE: 'Contador: teléfono',
  MAIN_INFO_ACCOUNTANT_MAIL: 'Contador: email',
  MAIN_INFO_REVISOR_NAME: 'Revisor fiscal: nombre',
  MAIN_INFO_REVISOR_TYPE_DOC: 'Revisor fiscal: tipo de identificación',
  MMAIN_INFO_REVISOR_DOC: 'Revisor fiscal: documento',
  MAIN_INFO_REVISOR_CARD: 'Revisor fiscal: tarjeta profesional',
  MAIN_INFO_REVISOR_ADDRESS: 'Revisor fiscal: dirección',
  MAIN_INFO_REVISOR_TOWN: 'Revisor fiscal: ciudad',
  MAIN_INFO_REVISOR_COUNTRY: 'Revisor fiscal: país',
  MAIN_INFO_REVISOR_STATE: 'Revisor fiscal: departamento',
  MAIN_INFO_REVISOR_PHONE: 'Revisor fiscal: teléfono',
  MAIN_INFO_REVISOR_MAIL: 'Revisor fiscal: email',
};
/** Constantes que muestra cada formulario (también las derivadas: ciudad, código postal, CIIU principal). */
const CONSTANTES: Record<SeccionGeneral, string[]> = {
  empresa: [
    'MAIN_INFO_SOCIETE_NOM',
    'MAIN_INFO_SOCIETE_ADDRESS',
    'MAIN_INFO_SOCIETE_COUNTRY',
    'MAIN_INFO_SOCIETE_STATE',
    'MAIN_INFO_SOCIETE_TOWN',
    'MAIN_INFO_SOCIETE_TOWN_ID',
    'MAIN_INFO_SOCIETE_ZIP',
    'MAIN_INFO_SOCIETE_TEL',
    'MAIN_INFO_SOCIETE_FAX',
    'MAIN_INFO_SOCIETE_MAIL',
    'MAIN_INFO_SOCIETE_WEB',
    'MAIN_INFO_SIRET',
    'MAIN_INFO_SIREN',
    'INTEGROS_CIIU_EMPRESA',
    'MAIN_INFO_APE',
    'MAIN_INFO_CLAS_TRIBUTARIA',
    'MAIN_INFO_AUTORETENCION',
    'MAIN_INFO_AUTORETENCION_BASE_UVT',
    'MAIN_INFO_AUTORETEFUENTE',
    'MAIN_INFO_AUTORETEICA',
    'MAIN_INFO_COSTCENTER',
  ],
  representante: [
    'MAIN_INFO_NOMBRE_RP',
    'MAIN_INFO_TIPO_DOC_RP',
    'MAIN_INFO_DOCUMENTO_RP',
    'MAIN_INFO_TELEFONO_RP',
  ],
  contador: [
    'MAIN_INFO_ACCOUNTANT_NAME',
    'MAIN_INFO_ACCOUNTANT_TYPE_DOC',
    'MMAIN_INFO_ACCOUNTANT_DOC',
    'MAIN_INFO_ACCOUNTANT_CODE',
    'MAIN_INFO_ACCOUNTANT_ADDRESS',
    'MAIN_INFO_ACCOUNTANT_TOWN',
    'MAIN_INFO_ACCOUNTANT_COUNTRY',
    'MAIN_INFO_ACCOUNTANT_STATE',
    'MAIN_INFO_ACCOUNTANT_PHONE',
    'MAIN_INFO_ACCOUNTANT_MAIL',
  ],
  revisor: [
    'MAIN_INFO_REVISOR_NAME',
    'MAIN_INFO_REVISOR_TYPE_DOC',
    'MMAIN_INFO_REVISOR_DOC',
    'MAIN_INFO_REVISOR_CARD',
    'MAIN_INFO_REVISOR_ADDRESS',
    'MAIN_INFO_REVISOR_TOWN',
    'MAIN_INFO_REVISOR_COUNTRY',
    'MAIN_INFO_REVISOR_STATE',
    'MAIN_INFO_REVISOR_PHONE',
    'MAIN_INFO_REVISOR_MAIL',
  ],
};
/** Campos de texto que se guardan tal cual, por sección (nombre de la constante = nombre del campo). */
const TEXTOS: Record<SeccionGeneral, string[]> = {
  empresa: [
    'MAIN_INFO_SOCIETE_NOM',
    'MAIN_INFO_SOCIETE_ADDRESS',
    'MAIN_INFO_SOCIETE_TEL',
    'MAIN_INFO_SOCIETE_FAX',
    'MAIN_INFO_SOCIETE_MAIL',
    'MAIN_INFO_SOCIETE_WEB',
    'MAIN_INFO_SIREN',
    'MAIN_INFO_SIRET',
    'MAIN_INFO_CLAS_TRIBUTARIA',
    'MAIN_INFO_AUTORETENCION',
    'MAIN_INFO_AUTORETEFUENTE',
    'MAIN_INFO_AUTORETEICA',
  ],
  representante: CONSTANTES.representante,
  contador: CONSTANTES.contador.filter((c) => !/_(COUNTRY|STATE)$/.test(c)),
  revisor: CONSTANTES.revisor.filter((c) => !/_(COUNTRY|STATE)$/.test(c)),
};
const CORREOS = ['MAIN_INFO_SOCIETE_MAIL', 'MAIN_INFO_ACCOUNTANT_MAIL', 'MAIN_INFO_REVISOR_MAIL'];
const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TIPOS_DOCUMENTO = ['', 'CC', 'NIT', 'CE'];
const PREFIJO_PAIS: Record<Exclude<SeccionGeneral, 'representante'>, string> = {
  empresa: 'MAIN_INFO_SOCIETE',
  contador: 'MAIN_INFO_ACCOUNTANT',
  revisor: 'MAIN_INFO_REVISOR',
};

const valor = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((v) => String(v ?? ''));

export interface PantallaConfiguracionGeneral {
  valores: Record<string, string>;
  catalogos: {
    paises: Array<{ id: number; code: string; label: string }>;
    departamentos: Array<{ id: number; code: string; nombre: string; idPais: number }>;
    ciudades: Array<{ id: number; ciudad: string; depto: string }>;
    ciiu: Array<{ codigo: string; descripcion: string }>;
    clasificaciones: Array<{ code: string; label: string }>;
    autorretenciones: Array<{ id: number; porcentaje: string }>;
    autorretencionesIca: Array<{ id: number; label: string }>;
  };
}

/**
 * Configuración general de integros (custom/integros/src/configuracion/integros_global_conf.php y
 * api_integrosconf: save-conf-empresa, -representante, -contador y -revisor): datos de la compañía,
 * representante legal, contador y revisor fiscal, guardados en llx_const como dolibarr_set_const. El
 * país y el departamento se guardan "id:código:nombre" (getCountry / getState, con el país traducido).
 * Auditoría config_integros (pestaña global_*).
 *
 * Corrige integros:
 *  - La API no exigía ningún permiso: cualquier usuario con API key podía cambiar los datos de la
 *    empresa. Ahora solo administradores.
 *  - Un correo mal escrito o un tipo de documento fuera de CC / NIT / CE se guardaban.
 *  - La base de autorretención en UVT que no es número se guardaba como 0.
 *  - Reescribía todas las constantes en cada guardado: ahora solo las que cambian.
 * Pendiente: "aplica centros de costos" se cambia en el ERP actual (al activarlo integros crea los
 * centros de costos de los almacenes; se porta con el módulo de centros de costos).
 */
@Injectable()
export class ConfiguracionGeneralWebService {
  constructor(
    private readonly repositorio: ConfiguracionGeneralWebRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin)
      throw new ForbiddenException({
        error: 'Solo un administrador cambia la configuración general.',
      });
  }

  private todas(): string[] {
    return Object.values(CONSTANTES).flat();
  }

  async pantalla(actor: UsuarioAutenticado): Promise<PantallaConfiguracionGeneral> {
    this.exigirAdmin(actor);
    const [
      v,
      paises,
      departamentos,
      ciudades,
      ciiu,
      clasificaciones,
      autorretenciones,
      autorretencionesIca,
    ] = await Promise.all([
      this.constantes.valores(this.todas()),
      this.repositorio.paises(),
      this.repositorio.departamentos(),
      this.repositorio.ciudades(),
      this.repositorio.ciiu(),
      this.repositorio.clasificacionesTributarias(),
      this.repositorio.autorretenciones(),
      this.repositorio.autorretencionesIca(),
    ]);
    return {
      valores: Object.fromEntries(this.todas().map((k) => [k, v.get(k) ?? ''])),
      catalogos: {
        paises: paises
          .map((p) => ({ ...p, label: PAISES_ES[p.code] ?? p.label }))
          .sort((a, b) => a.label.localeCompare(b.label, 'es')),
        departamentos,
        ciudades: ciudades.map(({ zip: _z, ...c }) => c),
        ciiu,
        clasificaciones,
        autorretenciones,
        autorretencionesIca,
      },
    };
  }

  async guardar(
    actor: UsuarioAutenticado,
    seccion: string,
    cuerpo: unknown,
  ): Promise<PantallaConfiguracionGeneral> {
    this.exigirAdmin(actor);
    if (!(SECCIONES_GENERAL as readonly string[]).includes(seccion)) {
      throw new BadRequestException({ error: 'Sección desconocida.' });
    }
    const sec = seccion as SeccionGeneral;
    const entrada = (cuerpo ?? {}) as Record<string, unknown>;
    const leer = (k: string) => valor.parse(entrada[k]);
    const nuevos = new Map<string, string>();
    for (const k of TEXTOS[sec]) nuevos.set(k, leer(k));
    // Validaciones
    for (const k of CORREOS) {
      const c = nuevos.get(k);
      if (c && !CORREO.test(c.trim()))
        throw new BadRequestException({ error: `El correo "${c}" no es válido.` });
    }
    for (const k of [
      'MAIN_INFO_SIRET',
      'MAIN_INFO_TIPO_DOC_RP',
      'MAIN_INFO_ACCOUNTANT_TYPE_DOC',
      'MAIN_INFO_REVISOR_TYPE_DOC',
    ]) {
      if (nuevos.has(k) && !TIPOS_DOCUMENTO.includes(nuevos.get(k)!)) {
        throw new BadRequestException({
          error: 'El tipo de identificación debe ser CC, NIT o CE.',
        });
      }
    }
    const actuales = await this.constantes.valores(this.todas());
    const borrar = new Set<string>();
    if (sec === 'empresa') {
      // Ciudad DIAN: el id, su nombre y su código postal (obtenerNameCiudad / obtenerZipCiudad).
      const idCiudad = leer('MAIN_INFO_SOCIETE_TOWN');
      const ciudad = /^\d+$/.test(idCiudad)
        ? await this.repositorio.ciudad(Number(idCiudad))
        : null;
      nuevos.set('MAIN_INFO_SOCIETE_ZIP', ciudad?.zip ?? '');
      nuevos.set('MAIN_INFO_SOCIETE_TOWN', ciudad?.ciudad ?? '');
      nuevos.set('MAIN_INFO_SOCIETE_TOWN_ID', idCiudad);
      // CIIU: la lista y el principal (se conserva si sigue en la lista; si no, el primero).
      const lista = entrada.INTEGROS_CIIU_EMPRESA;
      const ciiu = [
        ...new Set(
          (Array.isArray(lista) ? lista : [])
            .map((c) => String(c).trim())
            .filter((c) => c !== '' && c !== '-1'),
        ),
      ];
      const principal = actuales.get('MAIN_INFO_APE') ?? '';
      nuevos.set('INTEGROS_CIIU_EMPRESA', ciiu.join(','));
      nuevos.set('MAIN_INFO_APE', ciiu.includes(principal) ? principal : (ciiu[0] ?? ''));
      if (entrada.MAIN_INFO_AUTORETENCION_BASE_UVT !== undefined) {
        const base = leer('MAIN_INFO_AUTORETENCION_BASE_UVT').trim().replace(',', '.');
        if (base !== '' && !Number.isFinite(Number(base))) {
          throw new BadRequestException({
            error: 'La base mínima de autorretención (UVT) debe ser un número.',
          });
        }
        nuevos.set(
          'MAIN_INFO_AUTORETENCION_BASE_UVT',
          base === '' ? '10' : String(Math.max(0, Number(base))),
        );
      }
    }
    if (sec !== 'representante') {
      const pre = PREFIJO_PAIS[sec];
      const pais = /^\d+$/.test(leer('country_id'))
        ? await this.repositorio.pais(Number(leer('country_id')))
        : null;
      if (pais)
        nuevos.set(
          `${pre}_COUNTRY`,
          `${pais.id}:${pais.code}:${PAISES_ES[pais.code] ?? pais.label}`,
        );
      const depto = /^\d+$/.test(leer('state_id'))
        ? await this.repositorio.departamento(Number(leer('state_id')))
        : null;
      if (depto) nuevos.set(`${pre}_STATE`, `${depto.id}:${depto.code}:${depto.nombre}`);
      else borrar.add(`${pre}_STATE`);
    }
    for (const k of borrar) nuevos.set(k, '');

    const cambiados = [...nuevos].filter(([k, v]) => (actuales.get(k) ?? '') !== v);
    if (cambiados.length > 0) {
      const ahora = formatearFechaHora(this.reloj.ahora());
      const antesEntidad = new Map(
        (
          await this.constantes.deEntidad(
            cambiados.map(([k]) => k),
            ENTIDAD,
          )
        ).map((c) => [c.nombre, c.valor]),
      );
      const cambios = await this.cambios(cambiados, antesEntidad);
      await this.transacciones.ejecutar(async (tx) => {
        for (const [k, v] of cambiados) await this.constantes.guardar(tx, k, v, ENTIDAD);
        if (cambios.length > 0) {
          await this.repositorio.registrarAuditoria(tx, {
            entidad: ENTIDAD,
            idUsuario: actor.id,
            ahora,
            cambios,
            card: `${CARD}#${NUMERO_SECCION[sec]}`,
          });
        }
      });
    }
    return this.pantalla(actor);
  }

  /**
   * Cambios en el orden del diff de integros: primero las que ya existían en la entidad (por nombre)
   * y después las nuevas (por nombre); el valor, legible (país, CIIU, tarifas…).
   */
  private async cambios(
    cambiados: Array<[string, string]>,
    antes: Map<string, string>,
  ): Promise<CambioConfiguracion[]> {
    const legible = async (k: string, v: string) => {
      if (v === '') return '';
      if (/^MAIN_INFO_(SOCIETE|ACCOUNTANT|REVISOR)_(COUNTRY|STATE)$/.test(k)) {
        const p = v.split(':');
        return p.length >= 3 ? p[2] : v;
      }
      if (k === 'MAIN_INFO_COSTCENTER') return ['', '0'].includes(v) ? 'No' : 'Sí';
      if (v === '-1' && k.startsWith('MAIN_INFO_AUTORETE')) return 'No aplica';
      return this.repositorio.legible(k, v);
    };
    const orden = (l: Array<[string, string]>) =>
      [...l].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const existentes = orden(cambiados.filter(([k]) => antes.has(k)));
    const nuevas = orden(cambiados.filter(([k]) => !antes.has(k)));
    const salida: CambioConfiguracion[] = [];
    for (const [k, v] of [...existentes, ...nuevas]) {
      const a = (await legible(k, antes.get(k) ?? '')).trim();
      const d = (await legible(k, v)).trim();
      if (a === d || (['', '0'].includes(a) && ['', '0'].includes(d))) continue;
      salida.push({ campo: `const_${k}`, etiqueta: ETIQUETAS[k] ?? k, antes: a, despues: d });
    }
    return salida;
  }
}
