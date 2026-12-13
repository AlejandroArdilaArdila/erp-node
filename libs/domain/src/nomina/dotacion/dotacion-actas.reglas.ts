import { Decimal, phpTrim } from '@erp/shared';
import { en, ESTADOS_ENTREGA, fechaCorta, fechaLarga, pesos, TIPOS_ELEMENTO } from './dotacion.js';

/** Entregas guardadas: datos del acta, resumen de paz y salvo y avisos al empleado. */

/* ─────────────────────────── Entregas ─────────────────────────── */
export interface DetalleEntrega {
  rowid: number;
  label: string;
  tipo: string | null;
  tipo_medida: string | null;
  tipo_medida_label: string;
  medida: string;
  cantidad: number;
  entregado: number;
  fk_elemento: number | null;
  fk_product: number | null;
  producto_ref: string;
  devuelto: number;
}

export interface Entrega {
  rowid: number;
  fk_periodo: number;
  fk_user: number;
  nombre: string;
  cedula: string;
  cargo: string | null;
  fk_grupo: number | null;
  grupo: string | null;
  forma_entrega: string;
  forma_label: string;
  estado: string;
  estado_label: string;
  fecha_entrega: string | null;
  entregado_por: string;
  fk_emisor: number | null;
  emisor: string | null;
  referencia: string | null;
  /** Texto decimal. */
  valor: string;
  motivo: string | null;
  observaciones: string | null;
  elementos: string;
  sin_medida: number;
  tiene_acta: number;
  acta_firmada: number;
  devoluciones: string;
  fk_entrepot: number | null;
  bodega: string;
}

export interface Periodo {
  rowid: number;
  fecha_limite: string;
  label: string;
  estado: string;
  valor_defecto: string;
  note: string | null;
  total: number;
  entregadas: number;
  pendientes: number;
  no_entregadas: number;
}

/** Variables y filas del acta de una entrega (datosActa). */
export function datosActa(
  e: Entrega,
  detalle: readonly DetalleEntrega[],
  periodo: { label: string; fecha_limite: string | null } | null,
) {
  const valor = Decimal.desdeTexto(e.valor);
  const conValor = valor.mayorQue(Decimal.CERO);
  const detalleTxt =
    e.forma_entrega === 'FISICA'
      ? 'Física (elementos de la tabla)'
      : e.forma_label +
        (e.emisor ? ` ${e.emisor}` : '') +
        (e.referencia ? ` No. ${e.referencia}` : '') +
        (conValor ? ` por ${pesos(valor)}` : '');
  const vars: Record<string, string> = {
    '[PERIODO]': periodo?.label ?? '',
    '[FECHA_LIMITE]': fechaCorta(periodo?.fecha_limite ?? null),
    '[FECHA_ENTREGA]': fechaCorta(e.fecha_entrega),
    '[FECHA_ENTREGA_LARGA]': fechaLarga(e.fecha_entrega),
    '[FORMA_ENTREGA]': e.forma_label,
    '[DETALLE_ENTREGA]': detalleTxt,
    '[GRUPO_DOTACION]': e.grupo ?? '',
    '[EMISOR]': e.emisor ?? '',
    '[REFERENCIA]': e.referencia ?? '',
    '[VALOR]': conValor ? pesos(valor) : '',
    '[ENTREGADO_POR]': e.entregado_por,
    '[OBSERVACIONES]': e.observaciones ?? '',
  };
  const filas = detalle
    .filter((d) => e.forma_entrega !== 'FISICA' || d.entregado)
    .map((d) => ({
      '[EL_ELEMENTO]': d.label,
      '[EL_CANTIDAD]': String(d.cantidad),
      '[EL_MEDIDA]': d.medida || '—',
      '[EL_TIPO]': en(TIPOS_ELEMENTO, d.tipo) ? TIPOS_ELEMENTO[d.tipo] : '',
    }));
  return {
    vars,
    listas: [{ claves: ['[EL_ELEMENTO]', '[EL_CANTIDAD]', '[EL_MEDIDA]', '[EL_TIPO]'], filas }],
    datos: { entrega: e.rowid, periodo: periodo?.label ?? '' },
  };
}

const CLAVES_PAZ_Y_SALVO = [
  '[DT_PERIODO]',
  '[DT_FORMA]',
  '[DT_FECHA]',
  '[DT_ESTADO]',
  '[DT_DETALLE]',
];

/**
 * Estado de la dotación del empleado para el paz y salvo (resumenEmpleado): un resumen en texto y
 * una fila por periodo (ordenadas por fecha límite). Con la dotación apagada, todo vacío.
 */
export function resumenPazYSalvo(
  activa: boolean,
  entregas: ReadonlyArray<{ periodo: string; entrega: Entrega }>,
) {
  const vacio = {
    vars: {
      '[DOTACION_RESUMEN]': '',
      '[DOTACION_ESTADO]': '',
      '[DOTACION_PENDIENTES]': '',
      '[DOTACION_RECIBIDAS]': '',
    },
    listas: [{ claves: CLAVES_PAZ_Y_SALVO, filas: [] as Array<Record<string, string>> }],
  };
  if (!activa) return vacio;
  const recibidas: string[] = [];
  const pendientes: string[] = [];
  const noEntregadas: string[] = [];
  const filas: Array<Record<string, string>> = [];
  for (const { periodo, entrega: e } of entregas) {
    const valor = Decimal.desdeTexto(e.valor);
    const detalle =
      e.forma_entrega === 'FISICA'
        ? e.elementos
        : phpTrim(
            `${e.forma_label} ${e.emisor ?? ''}${valor.mayorQue(Decimal.CERO) ? ` por ${pesos(valor)}` : ''}`,
          );
    if (e.estado === 'ENTREGADO') {
      recibidas.push(`${periodo} (${e.forma_label.toLowerCase()}, ${fechaCorta(e.fecha_entrega)})`);
    } else if (e.estado === 'PENDIENTE') pendientes.push(periodo);
    else noEntregadas.push(periodo + (e.motivo ? ` (${e.motivo})` : ''));
    const etiqueta = en(ESTADOS_ENTREGA, e.estado) ? ESTADOS_ENTREGA[e.estado] : e.estado;
    filas.push({
      '[DT_PERIODO]': periodo,
      '[DT_FORMA]': e.forma_label,
      '[DT_FECHA]': e.fecha_entrega ? fechaCorta(e.fecha_entrega) : '—',
      '[DT_ESTADO]':
        e.estado === 'NO_ENTREGADO' && e.motivo ? `${etiqueta}: ${e.motivo}` : etiqueta,
      '[DT_DETALLE]': e.estado === 'ENTREGADO' ? detalle : '',
    });
  }
  let resumen: string;
  if (filas.length === 0) {
    resumen = 'Dotación: no tiene entregas de dotación registradas en el sistema.';
  } else {
    const partes: string[] = [];
    if (recibidas.length) partes.push(`recibió la dotación de ${recibidas.join('; ')}`);
    if (pendientes.length) partes.push(`queda pendiente la de ${pendientes.join(', ')}`);
    if (noEntregadas.length) partes.push(`no se entregó la de ${noEntregadas.join('; ')}`);
    resumen = `Dotación: ${partes.join('; ')}.`;
  }
  return {
    vars: {
      '[DOTACION_RESUMEN]': resumen,
      '[DOTACION_RECIBIDAS]': String(recibidas.length),
      '[DOTACION_PENDIENTES]': pendientes.length ? pendientes.join(', ') : 'Ninguna',
      '[DOTACION_ESTADO]': pendientes.length
        ? 'Tiene dotación pendiente'
        : 'A paz y salvo en dotación',
    },
    listas: [{ claves: CLAVES_PAZ_Y_SALVO, filas }],
  };
}

/* ─────────────────────────── Avisos ─────────────────────────── */
export interface MensajeAviso {
  titulo: string;
  mensaje: string;
}

/** Periodo recién abierto: a quienes entregan. */
export function avisoPeriodoAbierto(
  periodo: { label: string; fecha_limite: string },
  cuantos: number,
): MensajeAviso {
  return {
    titulo: `Dotación: se abrió ${periodo.label}`,
    mensaje: `Hay ${cuantos} ${cuantos === 1 ? 'persona' : 'personas'} con derecho a dotación. La fecha límite de entrega es el ${fechaCorta(periodo.fecha_limite)}.`,
  };
}

/** Entrega registrada: al empleado. */
export function avisoEntregaRegistrada(e: Entrega, periodo: string): MensajeAviso {
  const valor = Decimal.desdeTexto(e.valor);
  const v = valor.mayorQue(Decimal.CERO) ? pesos(valor) : '';
  const num = e.referencia ? ` No. ${e.referencia}` : '';
  const uso = ' Solo sirve para comprar tu dotación de trabajo y no se cambia por dinero.';
  const tarjeta = phpTrim((e.emisor ?? '') + num);
  if (e.forma_entrega === 'TARJETA') {
    return {
      titulo: 'Se recargó tu tarjeta de dotación',
      mensaje: `Se cargaron ${v} en tu tarjeta ${tarjeta} (${periodo}).${uso}`,
    };
  }
  if (e.forma_entrega === 'VALE') {
    return {
      titulo: 'Recibiste tu vale de dotación',
      mensaje: `Se te entregó un vale ${tarjeta} por ${v} (${periodo}).${uso}`,
    };
  }
  return {
    titulo: 'Se registró la entrega de tu dotación',
    mensaje: `${periodo}: ${e.elementos}. Si falta algo o una talla no es la correcta, avísale a quien te la entregó.`,
  };
}

/** Tipo de archivo del acta firmada por sus primeros bytes (PDF, JPG o PNG); null si otro. */
export function extensionActa(b: Buffer): 'pdf' | 'jpg' | 'png' | null {
  if (b.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG') return 'png';
  return null;
}
