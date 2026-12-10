/**
 * Reglas de edición de las listas de materiales (port de Bom / BOMLine y bom_card.php del ERP
 * clásico), sin base de datos: estados, numeración, posiciones de las líneas, textos de los eventos
 * de la agenda y la foto de la auditoría de integros. El servicio las usa dentro de la transacción.
 */

import {
  type CambioAuditoria,
  diferenciasAuditoria,
  type FotoAuditoria,
  numeroAuditoria,
  ponerEnFoto,
  textoAuditoria,
} from '@erp/dolibarr';

export const BORRADOR = 0;
export const VALIDADA = 1;
export const CANCELADA = 9;

/** Acciones de estado de la ficha (botones del clásico). */
export type AccionEstado = 'validar' | 'borrador' | 'desactivar' | 'reabrir';

/** Código del trigger de cada acción (el evento de la agenda es 'AC_' + código). */
export type CodigoEvento =
  'BOM_VALIDATE' | 'BOM_UNVALIDATE' | 'BOM_CLOSE' | 'BOM_REOPEN' | 'BOM_DELETE';

interface Transicion {
  desde: number;
  hasta: number;
  codigo: CodigoEvento;
  /** Mensaje si la lista no está en `desde`. */
  error: string;
}

/**
 * Bom::validate / setDraft / cancel / reopen, con los estados en que la ficha del clásico muestra
 * cada botón: validar un borrador, volver a borrador una validada, desactivar (cerrar) una
 * validada y reabrir una desactivada. (Las funciones del clásico son más laxas: validate acepta
 * una cancelada y setDraft una cancelada; la ficha no ofrece esos botones.)
 */
export const TRANSICIONES: Record<AccionEstado, Transicion> = {
  validar: {
    desde: BORRADOR,
    hasta: VALIDADA,
    codigo: 'BOM_VALIDATE',
    error: 'Solo se puede validar una lista en borrador.',
  },
  borrador: {
    desde: VALIDADA,
    hasta: BORRADOR,
    codigo: 'BOM_UNVALIDATE',
    error: 'Solo una lista validada puede volver a borrador.',
  },
  desactivar: {
    desde: VALIDADA,
    hasta: CANCELADA,
    codigo: 'BOM_CLOSE',
    error: 'Solo se puede desactivar una lista validada.',
  },
  reabrir: {
    desde: CANCELADA,
    hasta: VALIDADA,
    codigo: 'BOM_REOPEN',
    error: 'Solo se puede reabrir una lista desactivada.',
  },
};

/**
 * Título (y nota) del evento automático de la agenda: `<código>InDolibarr` de agenda.lang en
 * es_CO (idioma de la instalación), y en es_ES lo que es_CO no traduce. Sin la ref: estas
 * traducciones no la llevan.
 */
export const TITULOS_EVENTO: Record<CodigoEvento, string> = {
  BOM_VALIDATE: 'Lista de materiales validada',
  BOM_UNVALIDATE: 'Lista de materiales no validada',
  BOM_CLOSE: 'Lista de materiales deshabilitada',
  BOM_REOPEN: 'Reabrir lista de materiales',
  BOM_DELETE: 'Lista de materiales eliminada',
};

/** Ref provisional (createCommon con ref '(PROV)' por defecto): '(PROV' + id + ')'. */
export const refProvisional = (id: number) => `(PROV${id})`;

/** Bom::validate: la ref es provisional (o vacía) y toma la siguiente de la numeración. */
export const esRefProvisional = (ref: string | null) => !ref || /^\(?PROV/i.test(ref);

/** Prefijo de mod_bom_standard. */
export const PREFIJO_REF = 'BOM';

/**
 * mod_bom_standard::getNextValue: 'BOM' + aamm de la fecha de CREACIÓN de la lista + '-' + el
 * mayor número de las refs 'BOM____-%' de la entidad + 1, a 4 dígitos (sin relleno desde 9999).
 * El contador es uno solo para todos los meses. `fechaCreacion`: 'AAAA-MM-DD HH:MM:SS' local.
 */
export function siguienteRefLista(max: number, fechaCreacion: string): string {
  const m = /^\d{2}(\d{2})-(\d{2})/.exec(fechaCreacion);
  if (!m) throw new Error(`Fecha de creación inválida: ${fechaCreacion}`);
  const actual = Math.max(0, Math.trunc(max));
  const numero = actual >= 9999 ? String(actual + 1) : String(actual + 1).padStart(4, '0');
  return `${PREFIJO_REF}${m[1]}${m[2]}-${numero}`;
}

/** Línea para calcular posiciones. */
export interface PosicionLinea {
  id: number;
  posicion: number;
}

/** Cambio de posición de una línea existente. */
export type Movimiento = PosicionLinea;

/**
 * Bom::addLine: posición pedida ≤ 0 o mayor que la última → al final (máximo + 1); si no, las
 * líneas desde esa posición bajan un puesto.
 */
export function posicionAlAgregar(
  lineas: PosicionLinea[],
  pedida: number | null,
): { posicion: number; movimientos: Movimiento[] } {
  const max = lineas.reduce((m, l) => Math.max(m, l.posicion), 0);
  if (pedida === null || pedida <= 0 || pedida > max) {
    return { posicion: max + 1, movimientos: [] };
  }
  return {
    posicion: pedida,
    movimientos: lineas
      .filter((l) => l.posicion >= pedida)
      .map((l) => ({ id: l.id, posicion: l.posicion + 1 })),
  };
}

/**
 * Bom::updateLine: al cambiar la posición de una línea, las que quedan entre la vieja y la nueva
 * se corren un puesto (hacia abajo si sube, hacia arriba si baja). Solo las demás líneas: la
 * línea editada se guarda con la nueva.
 */
export function movimientosAlCambiarPosicion(
  lineas: PosicionLinea[],
  idLinea: number,
  nueva: number,
): Movimiento[] {
  const vieja = lineas.find((l) => l.id === idLinea)?.posicion;
  if (vieja === undefined || vieja === nueva) return [];
  const otras = lineas.filter((l) => l.id !== idLinea);
  if (nueva < vieja) {
    return otras
      .filter((l) => l.posicion >= nueva && l.posicion <= vieja)
      .map((l) => ({ id: l.id, posicion: l.posicion + 1 }));
  }
  return otras
    .filter((l) => l.posicion > vieja && l.posicion <= nueva)
    .map((l) => ({ id: l.id, posicion: l.posicion - 1 }));
}

/** Bom::deleteLine: las líneas después de la borrada suben un puesto. */
export function movimientosAlEliminar(lineas: PosicionLinea[], idLinea: number): Movimiento[] {
  const vieja = lineas.find((l) => l.id === idLinea)?.posicion;
  if (vieja === undefined) return [];
  return lineas
    .filter((l) => l.id !== idLinea && l.posicion > vieja)
    .map((l) => ({ id: l.id, posicion: l.posicion - 1 }));
}

/**
 * Bom::getParentBomTreeRecursive desde la lista `id`: todas las listas que la usan como hija, a
 * cualquier nivel. `padresDe` devuelve las listas cuyas líneas tienen fk_bom_child = x.
 */
export async function ancestros(
  id: number,
  padresDe: (ids: number[]) => Promise<number[]>,
): Promise<Set<number>> {
  const vistos = new Set<number>();
  let nivel = [id];
  while (nivel.length > 0) {
    const nuevos = (await padresDe(nivel)).filter((p) => !vistos.has(p) && p !== id);
    for (const p of nuevos) vistos.add(p);
    nivel = [...new Set(nuevos)];
  }
  return vistos;
}

// ── Auditoría de integros (coreDocsFotoBom de custom/integros/lib/core_documentos_tabs_cambios.lib.php)

/** Lo que mira la foto de la ficha, con los nombres ya resueltos. */
export interface DatosFotoLista {
  ref: string;
  etiqueta: string | null;
  tipo: number | null;
  /** CONCAT(ref, ' - ', label) del producto ('' si no existe o no tiene etiqueta). */
  producto: string;
  /** Números como los guarda la base (texto). */
  cantidad: string | null;
  eficiencia: string | null;
  duracion: string | null;
  /** Ref de la bodega ('' si no tiene). */
  bodega: string;
  descripcion: string | null;
  estado: number;
  notaPublica: string | null;
  notaPrivada: string | null;
  lineas: Array<{
    id: number;
    producto: string;
    cantidad: string | null;
    congelada: number;
    sinStock: number;
    eficiencia: string | null;
    /** llx_c_units.label tal cual (p. ej. 'WeightUnitkg'), '' sin unidad. */
    unidad: string;
    /** Ref de la lista hija, '' sin hija. */
    sublista: string;
    idSublista: number | null;
    /** Ref del puesto, '' sin puesto. */
    puesto: string;
    idPuesto: number | null;
    idUnidad: number | null;
    descripcion: string | null;
  }>;
}

const ESTADOS_FOTO: Record<number, string> = { 0: 'Borrador', 1: 'Validada', 9: 'Cerrada' };

/** coreDocsFotoBom($id, 'ficha'): cabecera, notas y una entrada por línea. */
export function fotoListaMateriales(d: DatosFotoLista | null): FotoAuditoria {
  const f: FotoAuditoria = new Map();
  if (!d) return f;
  ponerEnFoto(f, 'ref', 'Referencia', d.ref);
  ponerEnFoto(f, 'label', 'Etiqueta', d.etiqueta);
  ponerEnFoto(f, 'bomtype', 'Tipo', d.tipo === 1 ? 'Desmontaje' : 'Fabricación');
  ponerEnFoto(f, 'fk_product', 'Producto', d.producto);
  ponerEnFoto(f, 'qty', 'Cantidad', numeroAuditoria(d.cantidad));
  ponerEnFoto(f, 'efficiency', 'Eficiencia', numeroAuditoria(d.eficiencia));
  ponerEnFoto(f, 'duration', 'Duración estimada', numeroAuditoria(d.duracion));
  ponerEnFoto(f, 'fk_warehouse', 'Almacén', d.bodega);
  ponerEnFoto(f, 'description', 'Descripción', textoAuditoria(d.descripcion));
  ponerEnFoto(f, 'status', 'Estado', ESTADOS_FOTO[d.estado] ?? String(d.estado));
  ponerEnFoto(f, 'note_public', 'Nota pública', textoAuditoria(d.notaPublica));
  ponerEnFoto(f, 'note_private', 'Nota privada', textoAuditoria(d.notaPrivada));
  for (const l of d.lineas) {
    const partes = [`Cantidad: ${numeroAuditoria(l.cantidad)}`];
    if (l.congelada) partes.push('Cantidad fija');
    if (l.sinStock) partes.push('Sin movimiento de stock');
    if (l.eficiencia !== null && Number(l.eficiencia) !== 1) {
      partes.push(`Eficiencia: ${numeroAuditoria(l.eficiencia)}`);
    }
    if ((l.idUnidad ?? 0) > 0) partes.push(`Unidad: ${l.unidad}`);
    if ((l.idSublista ?? 0) > 0) partes.push(`BOM hija: ${l.sublista}`);
    if (l.idPuesto) partes.push(`Estación: ${l.puesto}`);
    const desc = textoAuditoria(l.descripcion);
    if (desc !== '') partes.push(desc);
    ponerEnFoto(f, `linea_${l.id}`, `Línea: ${l.producto}`, partes.join('; '));
  }
  return f;
}

/** integrosAuditoriaDiff entre dos fotos de la lista. */
export function cambiosLista(
  antes: DatosFotoLista | null,
  despues: DatosFotoLista | null,
): CambioAuditoria[] {
  return diferenciasAuditoria(fotoListaMateriales(antes), fotoListaMateriales(despues));
}

/**
 * integrosAuditoriaTabsEvento cuando la acción no generó evento y la agenda registra
 * BOM_MODIFY: "Lista de materiales <ref> creada / modificada (Lista de materiales)", con la ref,
 * la pestaña y cada cambio (valores recortados a 80 caracteres) en la nota.
 */
export function eventoModificacion(
  doc: { ref: string; etiqueta: string | null },
  nuevo: boolean,
  cambios: CambioAuditoria[],
): { titulo: string; nota: string } {
  const recortar = (s: string) => ([...s].length > 81 ? `${[...s].slice(0, 80).join('')}…` : s);
  const detalle = [
    `Lista de materiales ${doc.ref}${doc.etiqueta ? ` - ${doc.etiqueta}` : ''}`,
    'Pestaña: Lista de materiales',
    ...cambios.map(
      (c) =>
        `${c.etiqueta}: ${c.antes === '' ? '(vacío)' : recortar(c.antes)} -> ${c.despues === '' ? '(vacío)' : recortar(c.despues)}`,
    ),
  ];
  const titulo = `Lista de materiales ${doc.ref} ${nuevo ? 'creada' : 'modificada'} (Lista de materiales)`;
  return { titulo: recortar250(titulo), nota: detalle.join('\n') };
}

const recortar250 = (s: string) => ([...s].length > 251 ? `${[...s].slice(0, 250).join('')}…` : s);
