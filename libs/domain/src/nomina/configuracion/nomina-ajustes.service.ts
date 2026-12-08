import { createHash } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import type { CambioAuditoria } from './auditoria-nomina.js';
import { NominaAjustesRepositorio, type OpcionAjuste } from './nomina-ajustes.repositorio.js';
import { alphaDolibarr, nohtmlDolibarr, restrictHtmlDolibarr } from './sanear-dolibarr.js';

const ENTIDAD = 1;

/** Secciones de la página de Ajustes (acciones update, updateprov, updateprovseg, updateprovfis, updatenom y updatecert). */
export const SECCIONES_AJUSTES = {
  general: [
    'SALARIO_MINIMO',
    'AUXILIO_TRANSPORTE',
    'AUXILIO_TRANSPORTE_ANT',
    'HEREGULAR',
    'HENOCTURNA',
    'HENEXOCTURNA',
    'HEDFREGULAR',
    'HEDFNOCTURNA',
    'HEDFEXREGULAR',
    'HEDFEXNOCTURNA',
    'DIAS_MES',
    'HORAS_MES',
    'PORC_FS',
    'SM_FS',
    'SM_TRANSPORTE',
    'TIPO_NOMINA',
    'ARL',
    'CAJACOMPENSACION',
    'UVT',
    'exempt_from_payment',
    'DEPARTAMENTO',
    'MUNICIPIO',
    'CEO',
    'HORA_NOCTURNA_INICIO',
    'HORA_NOCTURNA_FIN',
    'JORNADA_MAXIMA_DIARIA',
    'JORNADA_MAXIMA_SEMANAL',
    'HORAS_EXTRA_MAX_DIARIA',
    'HORAS_EXTRA_MAX_SEMANAL',
    'RETENCION_MODO_QUINCENAL',
    'RETENCION_QUINCENA_COMPLETA',
    'NOMINA_TURNOS_EXIGIR_CONFIRMACION_FICHAJE',
    'NOMINA_TIPO_NOTA_CAUSACION',
  ],
  provisiones: ['CESANTIAS', 'INTERES', 'VACACIONES', 'PRIMA'],
  'seguridad-social': [
    'SALUD',
    'SALUD_EMPRESA',
    'PENSION',
    'PENSION_EMPRESA',
    'PORC_ARL',
    'UVT_RETENCION',
  ],
  parafiscales: ['SENA', 'ICBF', 'CAJA'],
  'nomina-electronica': [
    'dian_softwareId',
    'dian_Code',
    'dian_Ambiente',
    'dian_testid',
    'dian_cert_path',
    'dian_cert_pass',
  ],
  certificado: ['NOMINA_CERT_TEMPLATE'],
} as const;
export type SeccionAjustes = keyof typeof SECCIONES_AJUSTES;

/** Clave del certificado de la nómina electrónica: nunca se devuelve. */
const CLAVE_CERTIFICADO = 'dian_cert_pass';

/**
 * Etiquetas de la auditoría (integrosConfigTabsEtiqueta con los idiomas de la página: main, admin,
 * nomina, integros e integrospos en es_CO), generadas con el PHP real (nomina-configuracion-copia.php).
 */
export const ETIQUETAS_AJUSTES: Record<string, string> = {
  SALARIO_MINIMO: 'Salario Mínimo (SALARIO_MINIMO)',
  AUXILIO_TRANSPORTE: 'Auxilio Transporte (AUXILIO_TRANSPORTE)',
  AUXILIO_TRANSPORTE_ANT: 'Aux. de transporte del año anterior (AUXILIO_TRANSPORTE_ANT)',
  HEREGULAR: 'Hora Extra Diurna (HEREGULAR)',
  HENOCTURNA: 'Hora Nocturna (HENOCTURNA)',
  HENEXOCTURNA: 'Hora Extra Nocturna (HENEXOCTURNA)',
  HEDFREGULAR: 'Hora Dominical Diurna (HEDFREGULAR)',
  HEDFNOCTURNA: 'Hora Dominical Nocturna (HEDFNOCTURNA)',
  HEDFEXREGULAR: 'Hora Dominical Extra Diurna (HEDFEXREGULAR)',
  HEDFEXNOCTURNA: 'Hora Dominical Extra Nocturna (HEDFEXNOCTURNA)',
  DIAS_MES: 'Días Del Mes (DIAS_MES)',
  HORAS_MES: 'Horas Del Mes (HORAS_MES)',
  PORC_FS: 'Fondo de Solidaridad (PORC_FS)',
  SM_FS: 'Salarios F. Solidaridad (SM_FS)',
  SM_TRANSPORTE: 'Salarios Auxilio Transporte (SM_TRANSPORTE)',
  TIPO_NOMINA: 'Tipo De Nomina (TIPO_NOMINA)',
  ARL: 'ARL',
  CAJACOMPENSACION: 'Caja Compensación (CAJACOMPENSACION)',
  UVT: 'UVT',
  exempt_from_payment: '¿Está exonerado del pago de aportes? (exempt_from_payment)',
  DEPARTAMENTO: 'DEPARTAMENTO',
  MUNICIPIO: 'MUNICIPIO',
  CEO: 'CEO',
  HORA_NOCTURNA_INICIO: 'Hora Inicio Recargo Nocturno (HORA_NOCTURNA_INICIO)',
  HORA_NOCTURNA_FIN: 'Hora Fin Recargo Nocturno (HORA_NOCTURNA_FIN)',
  JORNADA_MAXIMA_DIARIA: 'Jornada Ordinaria Máxima Diaria (JORNADA_MAXIMA_DIARIA)',
  JORNADA_MAXIMA_SEMANAL: 'Jornada Ordinaria Máxima Semanal (JORNADA_MAXIMA_SEMANAL)',
  HORAS_EXTRA_MAX_DIARIA: 'Tope Horas Extra Diarias (HORAS_EXTRA_MAX_DIARIA)',
  HORAS_EXTRA_MAX_SEMANAL: 'Tope Horas Extra Semanales (HORAS_EXTRA_MAX_SEMANAL)',
  RETENCION_MODO_QUINCENAL: 'Modo Retención Quincenal (RETENCION_MODO_QUINCENAL)',
  RETENCION_QUINCENA_COMPLETA: 'Quincena Retención Completa (RETENCION_QUINCENA_COMPLETA)',
  NOMINA_TURNOS_EXIGIR_CONFIRMACION_FICHAJE:
    'Exigir confirmación de días sin fichaje (NOMINA_TURNOS_EXIGIR_CONFIRMACION_FICHAJE)',
  NOMINA_TIPO_NOTA_CAUSACION:
    'Tipo de nota contable de las causaciones (NOMINA_TIPO_NOTA_CAUSACION)',
  CESANTIAS: 'Cesantías (CESANTIAS)',
  INTERES: 'Interes Sobre Cesantías (INTERES)',
  VACACIONES: 'Vacaciones (VACACIONES)',
  PRIMA: 'Prima (PRIMA)',
  SALUD: 'Aporte Salud Empleado (SALUD)',
  SALUD_EMPRESA: 'Aporte Salud Empresa (SALUD_EMPRESA)',
  PENSION: 'Aporte Pensión Empleado (PENSION)',
  PENSION_EMPRESA: 'Aporte Pensión Empresa (PENSION_EMPRESA)',
  PORC_ARL: 'ARL Empresa (PORC_ARL)',
  UVT_RETENCION: 'UVT mínimos para aplicar Retención (UVT_RETENCION)',
  SENA: 'SENA',
  ICBF: 'ICBF',
  CAJA: 'Caja Compensación (CAJA)',
  dian_softwareId: 'dian_softwareId',
  dian_Code: 'dian_Code',
  dian_Ambiente: 'dian_Ambiente',
  dian_testid: 'dian_testid',
  dian_cert_path: 'dian_cert_path',
  dian_cert_pass: 'dian_cert_pass',
  NOMINA_CERT_TEMPLATE: 'NOMINA_CERT_TEMPLATE',
  NOMINA_CIUDAD_EMPRESA: 'Ciudad de la empresa (NOMINA_CIUDAD_EMPRESA)',
};

/** Nombre que ve el usuario: la etiqueta sin el "(NOMBRE)" final. */
const etiquetaPantalla = (k: string) => (ETIQUETAS_AJUSTES[k] ?? k).replace(` (${k})`, '');

/** Opciones fijas de las listas de la página. */
const LISTAS_FIJAS: Record<string, OpcionAjuste[]> = {
  TIPO_NOMINA: [
    { valor: '1', label: 'Semanal' },
    { valor: '2', label: 'Quincenal' },
    { valor: '3', label: 'Mensual' },
  ],
  exempt_from_payment: [
    { valor: '0', label: 'No' },
    { valor: '1', label: 'Si' },
  ],
  NOMINA_TURNOS_EXIGIR_CONFIRMACION_FICHAJE: [
    { valor: '0', label: 'No — solo avisa, el día programado siempre cuenta' },
    { valor: '1', label: 'Sí — un día sin fichar no cuenta hasta que alguien lo confirme' },
  ],
  RETENCION_MODO_QUINCENAL: [
    { valor: 'dividida', label: 'Dividida (mitad en cada quincena)' },
    { valor: 'completa', label: 'Completa (todo en una sola quincena)' },
  ],
  RETENCION_QUINCENA_COMPLETA: [
    { valor: '1', label: 'Primera quincena' },
    { valor: '2', label: 'Segunda quincena' },
  ],
  dian_Ambiente: [
    { valor: '1', label: 'Producción' },
    { valor: '2', label: 'Pruebas' },
  ],
};

/** integrosConfigTabsValor: las constantes con secretos se muestran ocultas con su huella. */
const SECRETA = /PASS|SECRET|TOKEN|APIKEY|API_KEY|_KEY$|CLAVE|CERTIFICADO|PRIVATE/i;
const valorAuditoria = (nombre: string, v: string) =>
  v !== '' && SECRETA.test(nombre)
    ? `(oculto, huella ${createHash('md5').update(v, 'utf8').digest('hex').slice(0, 6)})`
    : v;

/** Orden de MySQL (utf8mb4_general_ci) para nombres ASCII: sin distinguir mayúsculas. */
const ordenCi = (a: string, b: string) => {
  const x = a.toUpperCase();
  const y = b.toUpperCase();
  return x < y ? -1 : x > y ? 1 : 0;
};

export interface PantallaAjustes {
  /** Valor de cada constante por sección (la clave del certificado nunca se devuelve). */
  secciones: Record<SeccionAjustes, Record<string, string>>;
  /** ¿Hay clave del certificado de la nómina electrónica guardada? */
  claveCertificadoGuardada: boolean;
  /** Ciudad de la empresa: DEPARTAMENTO + MUNICIPIO (5 dígitos). */
  ciudad: string;
  etiquetas: Record<string, string>;
  catalogos: {
    ciudades: OpcionAjuste[];
    tiposNota: OpcionAjuste[];
    arl: OpcionAjuste[];
    cajas: OpcionAjuste[];
    riesgosArl: OpcionAjuste[];
    usuarios: OpcionAjuste[];
    listas: Record<string, OpcionAjuste[]>;
  };
}

/**
 * Ajustes del módulo de nómina (custom/nomina/admin/setup.php): constantes de llx_const por
 * secciones, guardadas como dolibarr_set_const (con GETPOST 'alpha', 'nohtml' para la clave y
 * 'restricthtml' para la plantilla del certificado laboral). Solo administradores, como la página.
 * Auditoría config_nomina (pestaña Ajustes) como integrosConfigModulosDesdePagina.
 *
 * Corrige Dolibarr:
 *  - La página escribía en el HTML la clave del certificado de la nómina electrónica (value del
 *    input de tipo password); aquí nunca se devuelve y, si no se envía, se conserva.
 *  - El selector de ambiente DIAN no marcaba el valor guardado: guardar la sección sin tocarlo lo
 *    volvía a "Producción" (1). Aquí se devuelve y se guarda el valor real.
 *  - Las listas (tipo de nómina, ARL, caja, riesgo ARL, tipo de nota, retención, sí/no) aceptaban
 *    cualquier texto enviado a mano; ahora solo sus opciones.
 *  - Solo se reescriben las constantes que cambian (Dolibarr borraba y recreaba todas las enviadas).
 * No se portan los borrados masivos por URL (?eraseAll, ?eraseAllVacations, ?eraseAllcesantias):
 * borraban toda la nómina, vacaciones o cesantías con un GET, sin confirmación, y la página ya no
 * los ofrece.
 */
@Injectable()
export class NominaAjustesService {
  constructor(
    private readonly repositorio: NominaAjustesRepositorio,
    private readonly constantes: ConstantesService,
    private readonly usuarios: DirectorioUsuariosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo un administrador cambia los ajustes de nómina.',
      });
    }
  }

  private todas(): string[] {
    return Object.values(SECCIONES_AJUSTES).flat();
  }

  private async catalogos(): Promise<PantallaAjustes['catalogos']> {
    const [ciudades, tiposNota, arl, cajas, riesgosArl, usuarios] = await Promise.all([
      this.repositorio.ciudades(),
      this.repositorio.tiposNota(),
      this.repositorio.seguridadSocial('ARL'),
      this.repositorio.seguridadSocial('CAJA'),
      this.repositorio.seguridadSocial('RIESGO_ARL'),
      this.usuarios.activos(ENTIDAD),
    ]);
    return {
      ciudades,
      tiposNota,
      arl,
      cajas,
      riesgosArl,
      usuarios: usuarios.map((u) => ({
        valor: String(u.id),
        label: `${u.nombre ?? ''} ${u.apellido ?? ''}`.trim() || u.login,
      })),
      listas: LISTAS_FIJAS,
    };
  }

  async pantalla(actor: UsuarioAutenticado): Promise<PantallaAjustes> {
    this.exigirAdmin(actor);
    const [valores, catalogos] = await Promise.all([
      this.constantes.valores(this.todas()),
      this.catalogos(),
    ]);
    const secciones = Object.fromEntries(
      Object.entries(SECCIONES_AJUSTES).map(([s, claves]) => [
        s,
        Object.fromEntries(
          claves.filter((k) => k !== CLAVE_CERTIFICADO).map((k) => [k, valores.get(k) ?? '']),
        ),
      ]),
    ) as PantallaAjustes['secciones'];
    return {
      secciones,
      claveCertificadoGuardada: (valores.get(CLAVE_CERTIFICADO) ?? '') !== '',
      ciudad: (valores.get('DEPARTAMENTO') ?? '') + (valores.get('MUNICIPIO') ?? ''),
      etiquetas: Object.fromEntries(
        [...this.todas(), 'NOMINA_CIUDAD_EMPRESA'].map((k) => [k, etiquetaPantalla(k)]),
      ),
      catalogos,
    };
  }

  /** Valores nuevos de la sección: solo las claves que llegan (GETPOSTISSET), saneadas como Dolibarr. */
  private async nuevos(
    seccion: SeccionAjustes,
    entrada: Record<string, unknown>,
  ): Promise<Map<string, string>> {
    const leer = (k: string): string => {
      const v = entrada[k];
      if (v === null || v === undefined) return '';
      if (typeof v === 'string' || typeof v === 'number') return String(v);
      throw new BadRequestException({ error: `${k}: debe ser un texto.` });
    };
    const nuevos = new Map<string, string>();
    if (seccion === 'certificado') {
      if (Object.hasOwn(entrada, 'NOMINA_CERT_TEMPLATE')) {
        nuevos.set('NOMINA_CERT_TEMPLATE', restrictHtmlDolibarr(leer('NOMINA_CERT_TEMPLATE')));
      }
      return nuevos;
    }
    if (seccion === 'general' && Object.hasOwn(entrada, 'NOMINA_CIUDAD_EMPRESA')) {
      const ciudad = alphaDolibarr(leer('NOMINA_CIUDAD_EMPRESA'));
      if (/^\d{5}$/.test(ciudad)) {
        nuevos.set('DEPARTAMENTO', ciudad.slice(0, 2));
        nuevos.set('MUNICIPIO', ciudad.slice(2));
      }
    }
    for (const k of SECCIONES_AJUSTES[seccion]) {
      if (!Object.hasOwn(entrada, k)) continue;
      nuevos.set(k, k === CLAVE_CERTIFICADO ? nohtmlDolibarr(leer(k)) : alphaDolibarr(leer(k)));
    }
    await this.validarListas(nuevos);
    return nuevos;
  }

  private async validarListas(nuevos: Map<string, string>): Promise<void> {
    const opciones = async (k: string): Promise<string[] | null> => {
      if (LISTAS_FIJAS[k]) return LISTAS_FIJAS[k].map((o) => o.valor);
      if (k === 'ARL') return (await this.repositorio.seguridadSocial('ARL')).map((o) => o.valor);
      if (k === 'CAJACOMPENSACION')
        return (await this.repositorio.seguridadSocial('CAJA')).map((o) => o.valor);
      if (k === 'PORC_ARL')
        return (await this.repositorio.seguridadSocial('RIESGO_ARL')).map((o) => o.valor);
      if (k === 'NOMINA_TIPO_NOTA_CAUSACION')
        return ['-1', ...(await this.repositorio.tiposNota()).map((o) => o.valor)];
      if (k === 'CEO')
        return ['-1', ...(await this.usuarios.activos(ENTIDAD)).map((u) => String(u.id))];
      return null;
    };
    for (const [k, v] of nuevos) {
      if (v === '') continue;
      const validas = await opciones(k);
      if (validas && !validas.includes(v)) {
        throw new BadRequestException({
          error: `${etiquetaPantalla(k)}: "${v}" no es una opción válida.`,
        });
      }
    }
  }

  async guardar(
    actor: UsuarioAutenticado,
    seccion: string,
    cuerpo: unknown,
  ): Promise<PantallaAjustes> {
    this.exigirAdmin(actor);
    if (!Object.hasOwn(SECCIONES_AJUSTES, seccion)) {
      throw new BadRequestException({ error: 'Sección desconocida.' });
    }
    if (typeof cuerpo !== 'object' || cuerpo === null || Array.isArray(cuerpo)) {
      throw new BadRequestException({ error: 'Datos inválidos.' });
    }
    const nuevos = await this.nuevos(seccion as SeccionAjustes, cuerpo as Record<string, unknown>);
    const actuales = new Map(
      (await this.constantes.deEntidad([...nuevos.keys()], ENTIDAD)).map((c) => [
        c.nombre,
        c.valor,
      ]),
    );
    const cambiados = [...nuevos].filter(([k, v]) => (actuales.get(k) ?? '') !== v);
    if (cambiados.length > 0) {
      const cambios = this.cambios(cambiados, actuales);
      await this.transacciones.ejecutar(async (tx) => {
        for (const [k, v] of cambiados) await this.constantes.guardar(tx, k, v, ENTIDAD);
        if (cambios.length > 0) {
          await this.repositorio.registrarAuditoria(tx, {
            entidad: ENTIDAD,
            idUsuario: actor.id,
            ahora: formatearFechaHora(this.reloj.ahora()),
            cambios,
          });
        }
      });
    }
    return this.pantalla(actor);
  }

  /**
   * Cambios como la foto de integrosConfigModulosFoto: primero las que ya existían en la entidad y
   * después las nuevas (cada grupo en el orden de la base); "vacío" y "0" son lo mismo.
   */
  private cambios(
    cambiados: Array<[string, string]>,
    actuales: Map<string, string>,
  ): CambioAuditoria[] {
    const existentes = cambiados.filter(([k]) => actuales.has(k)).sort(([a], [b]) => ordenCi(a, b));
    const nuevas = cambiados.filter(([k]) => !actuales.has(k)).sort(([a], [b]) => ordenCi(a, b));
    const salida: CambioAuditoria[] = [];
    for (const [k, v] of [...existentes, ...nuevas]) {
      const antes = valorAuditoria(k, actuales.get(k) ?? '').trim();
      const despues = valorAuditoria(k, v).trim();
      if (antes === despues || (['', '0'].includes(antes) && ['', '0'].includes(despues))) continue;
      salida.push({ campo: `const_${k}`, etiqueta: ETIQUETAS_AJUSTES[k] ?? k, antes, despues });
    }
    return salida;
  }
}
