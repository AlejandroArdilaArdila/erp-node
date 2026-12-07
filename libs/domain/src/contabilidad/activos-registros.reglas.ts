import { textoAuditoria } from '@erp/dolibarr';
import type { Foto } from './informacion-tributaria.reglas.js';
import { fechaAuditoria, valorAuditoria } from './notas-contables.reglas.js';

/**
 * Registros que se asocian a un activo fijo (api_activosfijos de integros: getInmueblesSF,
 * getVehiculosSF, getPolizasSF y sus saveXxxSF).
 */
export const TIPOS_REGISTRO = ['inmuebles', 'vehiculos', 'polizas'] as const;
export type TipoRegistro = (typeof TIPOS_REGISTRO)[number];

/** Tabla, permisos y auditoría de cada tipo (modIntegros y auditoria_modulos/contabilidad.php). */
export const DEF_REGISTRO: Record<
  TipoRegistro,
  {
    tabla: 'integros_activosfijosinmuebles' | 'integros_activosfijosvehiculos' | 'integros_polizas';
    permiso: string;
    modulo: string;
    elementtype: string;
    /** integrosAuditoriaTabsIniciar(modulo, id, 'ficha') → la pestaña de la lista. */
    card: string;
    /** Columna del usuario que crea (pólizas usa fk_user_create). */
    columnaCreador: 'fk_user_creat' | 'fk_user_create';
    /** Largo de la columna ref. */
    largoRef: number;
    nombre: string;
    femenino: boolean;
  }
> = {
  inmuebles: {
    tabla: 'integros_activosfijosinmuebles',
    permiso: 'activosfijosinmuebles',
    modulo: 'activos_inmuebles',
    elementtype: 'integros_activofijo_inmueble',
    card: '/custom/integros/src/activosFijos/activosfijos_list.php#inmuebles',
    columnaCreador: 'fk_user_creat',
    largoRef: 125,
    nombre: 'Inmueble',
    femenino: false,
  },
  vehiculos: {
    tabla: 'integros_activosfijosvehiculos',
    permiso: 'activosfijosvehiculos',
    modulo: 'activos_vehiculos',
    elementtype: 'integros_activofijo_vehiculo',
    card: '/custom/integros/src/activosFijos/activosfijos_list.php#vehiculos',
    columnaCreador: 'fk_user_creat',
    largoRef: 60,
    nombre: 'Vehículo',
    femenino: false,
  },
  polizas: {
    tabla: 'integros_polizas',
    permiso: 'polizas',
    modulo: 'activos_polizas',
    elementtype: 'integros_poliza',
    card: '/custom/integros/src/activosFijos/activosfijos_list.php#polizas',
    columnaCreador: 'fk_user_create',
    largoRef: 128,
    nombre: 'Póliza',
    femenino: true,
  },
};

/** Un registro como se guarda (columnas de su tabla; las que no tiene el tipo, null). */
export interface RegistroActivo {
  id: number;
  tipo: TipoRegistro;
  ref: string;
  estado: number;
  descripcion: string | null;
  /** Inmueble. */
  notaria: string | null;
  direccion: string | null;
  /** Vehículo. */
  marca: string | null;
  modelo: number | null;
  cilindraje: string | null;
  color: string | null;
  numeroMatricula: string | null;
  fechaMatricula: string | null;
  fechaLicencia: string | null;
  /** Póliza. */
  aseguradora: string | null;
  montoAsegurado: string | null;
  fechaInicial: string | null;
  fechaFinal: string | null;
}

const estadoTexto = (v: number) => (v === 1 ? 'Activo' : 'Inactivo');

/**
 * integrosActivoInmuebleTabsFoto, integrosActivoVehiculoTabsFoto e integrosPolizaTabsFoto (mismos
 * campos, etiquetas y orden).
 */
export function fotoRegistro(r: RegistroActivo): Foto {
  const f: Foto = new Map();
  const poner = (campo: string, etiqueta: string, valor: string | null) =>
    f.set(campo, { etiqueta, valor: (valor ?? '').trim() });
  if (r.tipo === 'inmuebles') {
    poner('ref', 'Referencia', r.ref);
    poner('notaria', 'Notaría', r.notaria);
    poner('direccion', 'Dirección', r.direccion);
    poner('descripcion', 'Descripción', textoAuditoria(r.descripcion ?? ''));
  } else if (r.tipo === 'vehiculos') {
    poner('ref', 'Placa', r.ref);
    poner('marca', 'Marca', r.marca);
    poner('modelo', 'Modelo', r.modelo !== null && r.modelo > 0 ? String(r.modelo) : '');
    poner('cilindraje', 'Cilindraje', r.cilindraje);
    poner('color', 'Color', r.color);
    poner('numero_matricula', 'Número de matrícula', r.numeroMatricula);
    poner('fecha_matricula', 'Fecha de matrícula', fechaAuditoria(r.fechaMatricula));
    poner('fecha_licencia_transito', 'Fecha licencia de tránsito', fechaAuditoria(r.fechaLicencia));
  } else {
    poner('ref', 'Referencia', r.ref);
    poner('aseguradora', 'Aseguradora', r.aseguradora);
    poner('monto_asegurado', 'Monto asegurado', valorAuditoria(r.montoAsegurado));
    poner('fecha_inicial', 'Fecha inicial', fechaAuditoria(r.fechaInicial));
    poner('fecha_final', 'Fecha final', fechaAuditoria(r.fechaFinal));
    poner('descripcion', 'Descripción', textoAuditoria(r.descripcion ?? ''));
  }
  poner('status', 'Estado', estadoTexto(r.estado));
  return f;
}

/** Clave para no repetir un registro: placa, referencia del inmueble, o póliza y aseguradora. */
export function claveRepetida(
  tipo: TipoRegistro,
  r: { ref: string; aseguradora?: string | null },
): string {
  const norm = (s: string | null | undefined) =>
    (s ?? '')
      .normalize('NFKC')
      .replace(/[\s.-]+/g, '')
      .toLowerCase();
  return tipo === 'polizas' ? `${norm(r.ref)}|${norm(r.aseguradora)}` : norm(r.ref);
}

/** Vigencia de la póliza (hoy entre la fecha inicial y la final). */
export function vigenciaPoliza(
  inicial: string | null,
  final: string | null,
  hoy: string,
): 'Vigente' | 'Vencida' | 'Por iniciar' | '' {
  if (!inicial || !final) return '';
  if (hoy < inicial) return 'Por iniciar';
  return hoy > final ? 'Vencida' : 'Vigente';
}
