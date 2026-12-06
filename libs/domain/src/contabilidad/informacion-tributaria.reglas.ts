import type { CambioTributario, TablaTributaria } from './informacion-tributaria.repositorio.js';

const PAGINA = '/custom/integros/src/configuracion/integros_global_conf_tributaria.php';

/** Pestañas de la auditoría de integros (integrosConfigTributariaPestanas) → tarjeta. */
export const TARJETAS_TRIBUTARIA = {
  periodicidad: `${PAGINA}#1`,
  uvt_smmlv: `${PAGINA}#2`,
  actividad: `${PAGINA}#3`,
  actividad_ica: `${PAGINA}#4`,
  retenciones: `${PAGINA}#5`,
  reteica_ciudad: `${PAGINA}#7`,
} as const;

export const PERIODICIDAD_IVA: Record<string, string> = { '1': 'Bimestral', '2': 'Cuatrimestral' };
export const PERIODICIDAD_ICA: Record<string, string> = { '1': 'Bimestral', '2': 'Anual' };

/** Foto de un registro para la auditoría: campo → etiqueta y valor legible. */
export type Foto = Map<string, { etiqueta: string; valor: string }>;

/** integrosConfigContablePesos: pesos sin decimales con punto de miles. */
export function pesosAuditoria(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  const n = Math.round(Number(v));
  const s = Math.abs(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return n < 0 ? `-${s}` : s;
}

/** integrosAuditoriaNumero: el número sin ceros de más ("4.14", "15"). */
export function numeroAuditoria(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  return String(Number(v));
}

const textoDe = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v.trim() : `${v as number}`.trim();
const truncar = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 3)}...` : s);

/** Nombres legibles que la foto necesita (cuentas "código - nombre" y ciudades). */
export interface Legibles {
  cuenta: (codigo: string) => string;
  ciudad: (id: number) => string | null;
}

/** integrosConfigTributariaFotoFila: campos legibles de un registro. */
export function fotoFila(tabla: TablaTributaria, o: Record<string, unknown>, leg: Legibles): Foto {
  const f: Foto = new Map();
  const k = `${tabla}_${textoDe(o.rowid)}_`;
  const poner = (campo: string, etiqueta: string, valor: string) =>
    f.set(k + campo, { etiqueta, valor: valor.trim() });
  switch (tabla) {
    case 'c_salario_minimo_legal_vigente': {
      const pre = `SMMLV ${textoDe(o.anio)}: `;
      poner('anio', `${pre}Año`, textoDe(o.anio));
      poner('smmlv', `${pre}SMMLV`, pesosAuditoria(o.smmlv));
      poner(
        'auxilio_transportes',
        `${pre}Auxilio de transporte`,
        pesosAuditoria(o.auxilio_transportes),
      );
      poner('total_smmlv', `${pre}Total SMMLV`, pesosAuditoria(o.total_smmlv));
      break;
    }
    case 'c_uvt': {
      const pre = `UVT ${textoDe(o.anio)}: `;
      poner('anio', `${pre}Año`, textoDe(o.anio));
      poner('valor', `${pre}Valor`, pesosAuditoria(o.valor));
      break;
    }
    case 'c_codigos_ciiu': {
      const pre = `Actividad económica ${textoDe(o.codigo)}: `;
      poner('codigo', `${pre}Código`, textoDe(o.codigo));
      poner('descripcion', `${pre}Descripción`, textoDe(o.descripcion));
      poner('agrupacion', `${pre}Agrupación`, textoDe(o.agrupacion));
      break;
    }
    case 'c_actividad_economica_ica': {
      const pre = `Actividad ICA ${truncar(textoDe(o.actividad), 40)}: `;
      poner('actividad', `${pre}Actividad`, textoDe(o.actividad));
      poner('agrupacion', `${pre}Agrupación`, textoDe(o.agrupacion));
      poner('tarifa', `${pre}Tarifa`, numeroAuditoria(o.tarifa));
      poner(
        'cuenta_contable',
        `${pre}Cuenta contable ventas`,
        leg.cuenta(textoDe(o.cuenta_contable)),
      );
      poner(
        'cuenta_contable_compra',
        `${pre}Cuenta contable compras`,
        leg.cuenta(textoDe(o.cuenta_contable_compra)),
      );
      poner('base_imponible', `${pre}Base imponible`, pesosAuditoria(o.base_imponible));
      break;
    }
    case 'c_reteica_ciudad': {
      const ciudad = leg.ciudad(Number(o.fk_ciudad)) ?? `ciudad ${textoDe(o.fk_ciudad)}`;
      const agr = Number(o.agrupacion);
      const pre = `ReteICA ${ciudad} / ${agr ? `agrupación ${agr}` : 'todas las actividades'}: `;
      poner('tarifa', `${pre}Tarifa`, numeroAuditoria(o.tarifa));
      poner(
        'base_imponible',
        `${pre}Base mínima (UVT)`,
        o.base_imponible === null ? 'La de la actividad' : numeroAuditoria(o.base_imponible),
      );
      poner(
        'cuenta_contable',
        `${pre}Cuenta contable ventas`,
        textoDe(o.cuenta_contable) ? leg.cuenta(textoDe(o.cuenta_contable)) : 'La de la plantilla',
      );
      poner(
        'cuenta_contable_compra',
        `${pre}Cuenta contable compras`,
        textoDe(o.cuenta_contable_compra)
          ? leg.cuenta(textoDe(o.cuenta_contable_compra))
          : 'La de la plantilla',
      );
      break;
    }
    case 'retenciones_conf': {
      const pre = `Concepto de retención ${truncar(textoDe(o.concepto), 40)}: `;
      poner('concepto', `${pre}Concepto`, textoDe(o.concepto));
      poner('porcentaje', `${pre}Tarifa de retención`, numeroAuditoria(o.porcentaje));
      poner('base_uvt', `${pre}Base imponible UVT`, numeroAuditoria(o.base_uvt));
      poner('base_imponible', `${pre}Base imponible pesos`, pesosAuditoria(o.base_imponible));
      poner('tipo', `${pre}Tipo`, Number(o.tipo) === 2 ? 'Rete-IVA' : textoDe(o.tipo));
      poner('accion', `${pre}Acción`, Number(o.accion) === 1 ? 'Descontable' : 'Generado');
      poner('anio', `${pre}Año`, textoDe(o['año']));
      // Las cuentas no estaban en la foto de integros; aquí se editan, así que se auditan.
      poner(
        'cuenta_contable_default',
        `${pre}Cuenta contable ventas`,
        leg.cuenta(textoDe(o.cuenta_contable_default)),
      );
      poner(
        'cuenta_contable_compra',
        `${pre}Cuenta contable compras`,
        leg.cuenta(textoDe(o.cuenta_contable_compra)),
      );
      break;
    }
  }
  return f;
}

/** integrosAuditoriaDiff: lo que cambió entre dos fotos. */
export function diferencias(antes: Foto, despues: Foto): CambioTributario[] {
  const cambios: CambioTributario[] = [];
  for (const campo of new Set([...antes.keys(), ...despues.keys()])) {
    const a = antes.get(campo)?.valor ?? '';
    const d = despues.get(campo)?.valor ?? '';
    if (a === d) continue;
    cambios.push({
      campo,
      etiqueta: despues.get(campo)?.etiqueta ?? antes.get(campo)?.etiqueta ?? campo,
      antes: a,
      despues: d,
    });
  }
  return cambios;
}

/**
 * Base de un concepto de retención en pesos: UVT del año × base en UVT, redondeada a miles (como
 * round(x, -3) de PHP, mitades lejos de cero); sin base (0 UVT) integros guarda 100.
 */
export function basePesosRetencion(valorUvt: number, baseUvt: number): number {
  if (baseUvt === 0) return 100;
  const x = valorUvt * baseUvt;
  return Math.sign(x) * Math.round(Math.abs(x) / 1000) * 1000;
}

/** Limpia un texto como integros: sin caracteres de control y sin espacios a los lados. */
export function limpiarTexto(v: string): string {
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\x00-\x1F\x7F]/g, '').trim();
}
