/**
 * Reglas de las órdenes de fabricación (port de Mo / MoLine, mo_card.php y mo_production.php del
 * ERP clásico, con las protecciones de custom/integros/class/integros_mrp_proteccion.class.php),
 * sin base de datos: estados y transiciones, numeración, generación de las líneas desde la lista de
 * materiales (Mo::createProduction / processBOM), escalado de cantidades (updateProduction), textos
 * de los eventos de la agenda y la foto de la auditoría de integros. Fase 4a: sin stock.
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
export const EN_CURSO = 2;
export const PRODUCIDA = 3;
export const CANCELADA = 9;

export type RolLinea = 'toconsume' | 'toproduce' | 'consumed' | 'produced';
/** Lo planeado (editable en borrador). */
export type RolPlaneado = 'toconsume' | 'toproduce';

/** Acciones de estado de la ficha (botones de mo_card.php). */
export type AccionEstadoOrden = 'validar' | 'borrador' | 'cancelar' | 'reabrir';

/**
 * Código del trigger de cada acción (el evento de la agenda es 'AC_' + código, si la constante
 * MAIN_AGENDA_ACTIONAUTO_<código> está activa). Crear y eliminar pasan por createCommon /
 * deleteCommon, que disparan MO_CREATE / MO_DELETE (no MRP_MO_*): con la configuración de mercavil
 * (MAIN_AGENDA_ACTIONAUTO_MRP_MO_DELETE activa, MO_DELETE no) el clásico no registra evento al
 * eliminar, y la web tampoco.
 */
export type CodigoEventoOrden =
  | 'MRP_MO_VALIDATE'
  | 'MRP_MO_UNVALIDATE'
  | 'MRP_MO_CANCEL'
  | 'MRP_MO_REOPEN'
  | 'MRP_MO_PRODUCED'
  | 'MO_CREATE'
  | 'MO_DELETE';

interface Transicion {
  desde: number[];
  hasta: number;
  codigo: CodigoEventoOrden;
  /** Mensaje si la orden no está en un estado de `desde`. */
  error: string;
}

/**
 * Mo::validate / setDraft / cancel / reopen con los estados en que mo_card.php muestra cada botón:
 * validar un borrador (con líneas), volver a borrador una validada (sin consumos ni producción),
 * cancelar una validada o en curso, reabrir una producida o cancelada (vuelve a validada; con
 * consumos o producción, a en curso: ver `estadoAlReabrir`).
 */
export const TRANSICIONES: Record<AccionEstadoOrden, Transicion> = {
  validar: {
    desde: [BORRADOR],
    hasta: VALIDADA,
    codigo: 'MRP_MO_VALIDATE',
    error: 'Solo se puede validar una orden en borrador.',
  },
  borrador: {
    desde: [VALIDADA],
    hasta: BORRADOR,
    codigo: 'MRP_MO_UNVALIDATE',
    error: 'Solo una orden validada puede volver a borrador.',
  },
  cancelar: {
    desde: [VALIDADA, EN_CURSO],
    hasta: CANCELADA,
    codigo: 'MRP_MO_CANCEL',
    error: 'Solo se puede cancelar una orden validada o en curso.',
  },
  reabrir: {
    desde: [PRODUCIDA, CANCELADA],
    hasta: VALIDADA,
    codigo: 'MRP_MO_REOPEN',
    error: 'Solo se puede reabrir una orden producida o cancelada.',
  },
};

/**
 * Mo::reopen deja la orden validada ("a producir") aunque ya tenga consumos o producción.
 * Corrige Dolibarr: con consumos o producción queda en curso (2), como hace mo_production.php al
 * reabrir una producida.
 */
export const estadoAlReabrir = (movimientos: number) => (movimientos > 0 ? EN_CURSO : VALIDADA);

/**
 * Título (y nota) del evento automático de la agenda: `<código>InDolibarr` de agenda.lang en
 * es_CO (MRP_MO_*), sin la ref. MRP_MO_REOPEN, MO_CREATE y MO_DELETE no tienen traducción en el
 * clásico (mostraría la clave): aquí un texto en el mismo estilo.
 */
export const TITULOS_EVENTO: Record<CodigoEventoOrden, string> = {
  MRP_MO_VALIDATE: 'MO validado',
  MRP_MO_UNVALIDATE: 'MO establecido en estado de borrador',
  MRP_MO_CANCEL: 'MO cancelado',
  MRP_MO_REOPEN: 'MO reabierto',
  MRP_MO_PRODUCED: 'MO producido',
  MO_CREATE: 'MO creado',
  MO_DELETE: 'MO eliminado',
};

/** Mensaje de IntegrosMoErrorVolverBorrador (trigger MRP_MO_UNVALIDATE de integros), para la web. */
export const ERROR_VOLVER_BORRADOR =
  'No se puede volver a borrador: la orden ya tiene consumos o producción que movieron el stock. Para corregirla, anule cada consumo o producción (devuelve el stock) en el ERP clásico, o cancele la orden.';

/** Mo::validate: la ref es provisional (o vacía) y toma la siguiente de la numeración. */
export const esRefProvisional = (ref: string | null) => !ref || /^\(?PROV/i.test(ref);

/** Prefijo de mod_mo_standard. */
export const PREFIJO_REF = 'MO';

/**
 * mod_mo_standard::getNextValue: 'MO' + aamm de la fecha de CREACIÓN de la orden + '-' + el mayor
 * número de las refs 'MO____-%' de la entidad + 1, a 4 dígitos (sin relleno desde 9999). El
 * contador es uno solo para todos los meses. `fechaCreacion`: 'AAAA-MM-DD HH:MM:SS' local.
 */
export function siguienteRefOrden(max: number, fechaCreacion: string): string {
  const m = /^\d{2}(\d{2})-(\d{2})/.exec(fechaCreacion);
  if (!m) throw new Error(`Fecha de creación inválida: ${fechaCreacion}`);
  const actual = Math.max(0, Math.trunc(max));
  const numero = actual >= 9999 ? String(actual + 1) : String(actual + 1).padStart(4, '0');
  return `${PREFIJO_REF}${m[1]}${m[2]}-${numero}`;
}

// ── Cantidades exactas (fracciones de enteros) ─────────────────────────────────────────────────

/** Fracción n / d (d > 0) para encadenar multiplicaciones y divisiones sin perder precisión. */
interface Fraccion {
  n: bigint;
  d: bigint;
}

const NUMERO = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;

function fraccion(texto: string): Fraccion {
  const m = NUMERO.exec(texto.trim());
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) throw new Error(`"${texto}" no es un número`);
  const [, signo, enteros, decimales = '', exp = '0'] = m;
  let n = BigInt(`${enteros}${decimales}` || '0');
  let d = 10n ** BigInt(decimales.length);
  const e = Number(exp);
  if (e > 0) n *= 10n ** BigInt(e);
  else if (e < 0) d *= 10n ** BigInt(-e);
  return { n: signo === '-' ? -n : n, d };
}

const por = (a: Fraccion, b: Fraccion): Fraccion => ({ n: a.n * b.n, d: a.d * b.d });
function entre(a: Fraccion, b: Fraccion): Fraccion {
  if (b.n === 0n) throw new Error('División por cero');
  const n = a.n * b.d;
  const d = a.d * b.n;
  return d < 0n ? { n: -n, d: -d } : { n, d };
}
const esCero = (a: Fraccion) => a.n === 0n;
const positiva = (a: Fraccion) => a.n > 0n;

/** price2num($x, 'MS'): round() de PHP (la mitad se aleja de cero) a `decimales`, como texto. */
function redondear(a: Fraccion, decimales: number): string {
  const escala = 10n ** BigInt(decimales);
  const abs = a.n < 0n ? -a.n : a.n;
  let q = (abs * escala) / a.d;
  if (((abs * escala) % a.d) * 2n >= a.d) q += 1n;
  const enteros = (q / escala).toString();
  const resto =
    decimales > 0 ? (q % escala).toString().padStart(decimales, '0').replace(/0+$/, '') : '';
  const texto = resto ? `${enteros}.${resto}` : enteros;
  return a.n < 0n && texto !== '0' ? `-${texto}` : texto;
}

// ── Mo::createProduction / processBOM ──────────────────────────────────────────────────────────

/** Línea de una lista de materiales (llx_bom_bomline) para generar la orden. */
export interface LineaListaParaOrden {
  id: number;
  posicion: number;
  idProducto: number;
  idSublista: number | null;
  /** Textos decimales como los guarda la base. */
  cantidad: string;
  eficiencia: string | null;
  congelada: boolean;
  sinStock: boolean;
  idUnidad: number | null;
  idPuesto: number | null;
}

/** Lista de materiales (o sublista) para generar la orden. */
export interface ListaParaOrden {
  id: number;
  ref: string;
  /** Cantidad que produce la lista (texto decimal; null si no tiene). */
  cantidad: string | null;
  /** bomtype: 0 fabricación, 1 desmontaje. */
  tipo: number;
  /** Ordenadas por posición (y id). */
  lineas: LineaListaParaOrden[];
}

/** Línea nueva de llx_mrp_production. */
export interface LineaNuevaOrden {
  rol: RolPlaneado;
  idProducto: number;
  /** Texto decimal. */
  cantidad: string;
  idBodega: number | null;
  posicion: number;
  congelada: 0 | 1;
  sinStock: 0 | 1;
  idPuesto: number | null;
  idUnidad: number | null;
  /** Línea de la lista de la que sale (origin_id / origin_type 'bomline'); null la principal. */
  idLineaLista: number | null;
}

export interface DatosGenerar {
  /** Cantidad a fabricar de la orden (texto decimal > 0). */
  cantidad: string;
  idProducto: number;
  /** fk_unit del producto de la orden. */
  idUnidadProducto: number | null;
  idBodega: number | null;
  /** mrptype de la orden (se usa solo sin lista). */
  tipo: number;
  /** null: orden sin lista de materiales (solo la línea principal). */
  lista: ListaParaOrden | null;
  /** Sublistas (fk_bom_child) que existen en la entidad, por id. */
  sublistas: Map<number, ListaParaOrden>;
  /** MAIN_MAX_DECIMALS_STOCK (por defecto 5). */
  decimalesStock: number;
}

/** Error de datos al generar las líneas (el clásico falla o no termina). */
export class ErrorGenerarLineas extends Error {}

/** Más profundo que esto se considera un ciclo de sublistas. */
const MAX_NIVELES = 20;

/**
 * Mo::createProduction: la línea principal (el producto de la orden, posición 1, con su unidad y la
 * bodega de la orden; a producir, o a consumir si la lista es de desmontaje) y, con lista, las
 * líneas de la lista con el rol contrario (processBOM): cantidad = cantidad de la línea × cantidad
 * de la orden / cantidad de la lista / eficiencia (eficiencia vacía o 0 = 1), o la de la línea si
 * es fija; las líneas con lista hija se reemplazan por las de la hija, escaladas por la cantidad de
 * la línea. Cada cantidad se redondea a MAIN_MAX_DECIMALS_STOCK (price2num 'MS'); si da 0 o menos
 * no se crea la orden (BadValueForquantityToConsume). A consumir van sin bodega; a producir con la
 * de la orden. Copian posición, cantidad fija, sin movimiento de stock, puesto y unidad (si tienen).
 *
 * Corrige Dolibarr (ErrorGenerarLineas en vez de un error fatal o un ciclo sin fin): lista o
 * sublista con cantidad 0 o vacía (división por cero), sublista que no existe y ciclo de sublistas.
 */
export function generarLineasOrden(o: DatosGenerar): LineaNuevaOrden[] {
  const desmontaje = o.lista ? o.lista.tipo === 1 : o.tipo === 1;
  const principal: LineaNuevaOrden = {
    rol: desmontaje ? 'toconsume' : 'toproduce',
    idProducto: o.idProducto,
    cantidad: fraccionATexto(fraccion(o.cantidad)),
    idBodega: o.idBodega,
    posicion: 1,
    congelada: 0,
    sinStock: 0,
    idPuesto: null,
    idUnidad: o.idUnidadProducto,
    idLineaLista: null,
  };
  if (!o.lista) return [principal];
  const rol: RolPlaneado = desmontaje ? 'toproduce' : 'toconsume';
  const lineas: LineaNuevaOrden[] = [principal];

  const procesar = (lista: ListaParaOrden, cantidad: Fraccion, camino: number[]) => {
    if (camino.includes(lista.id) || camino.length > MAX_NIVELES) {
      throw new ErrorGenerarLineas(
        `La lista de materiales ${lista.ref} se contiene a sí misma (ciclo de listas hijas).`,
      );
    }
    const cantidadLista = lista.cantidad === null ? null : fraccion(lista.cantidad);
    if (!cantidadLista || esCero(cantidadLista)) {
      throw new ErrorGenerarLineas(
        `La lista de materiales ${lista.ref} no tiene cantidad: no se pueden calcular las cantidades.`,
      );
    }
    const factor = entre(cantidad, cantidadLista);
    for (const l of lista.lineas) {
      const cantidadLinea = fraccion(l.cantidad);
      const eficiencia = l.eficiencia === null ? null : fraccion(l.eficiencia);
      const usar = eficiencia && !esCero(eficiencia) ? eficiencia : fraccion('1');
      const total = l.congelada ? cantidadLinea : entre(por(cantidadLinea, factor), usar);
      if (l.idSublista !== null && l.idSublista > 0) {
        const hija = o.sublistas.get(l.idSublista);
        if (!hija) {
          throw new ErrorGenerarLineas(
            `La lista hija #${l.idSublista} de la lista ${lista.ref} no existe.`,
          );
        }
        procesar(hija, total, [...camino, lista.id]);
        continue;
      }
      const texto = redondear(total, o.decimalesStock);
      if (!positiva(fraccion(texto))) {
        throw new ErrorGenerarLineas(
          `La cantidad de una línea de la lista ${lista.ref} da 0 o negativa para esta cantidad a fabricar: revise las cantidades.`,
        );
      }
      lineas.push({
        rol,
        idProducto: l.idProducto,
        cantidad: texto,
        idBodega: rol === 'toconsume' ? null : o.idBodega,
        posicion: l.posicion,
        congelada: l.congelada ? 1 : 0,
        sinStock: l.sinStock ? 1 : 0,
        idPuesto: l.idPuesto && l.idPuesto > 0 ? l.idPuesto : null,
        idUnidad: l.idUnidad && l.idUnidad > 0 ? l.idUnidad : null,
        idLineaLista: l.id,
      });
    }
  };
  procesar(o.lista, fraccion(o.cantidad), []);
  return lineas;
}

/** Texto decimal sin ceros de sobra (hasta los decimales que traiga). */
function fraccionATexto(a: Fraccion): string {
  // Las fracciones de un texto decimal tienen denominador potencia de 10: exacto.
  const digitos = a.d.toString().length - 1;
  return redondear(a, digitos);
}

// ── Mo::updateProduction (y el realineado de setqty en mo_card.php) ───────────────────────────

/** Línea planeada para escalar. */
export interface LineaParaEscalar {
  id: number;
  rol: string | null;
  idProducto: number;
  cantidad: string;
  congelada: boolean;
}

/**
 * Nuevas cantidades al cambiar la cantidad a fabricar en borrador: cada línea a consumir / a
 * producir no fija pasa a cantidad × nueva / vieja (price2num 'MS'); después, la línea a producir
 * del producto de la orden (no fija) queda igual a la nueva cantidad (setqty de mo_card.php, aunque
 * la cantidad no cambie). Solo devuelve las que cambian. Vieja vacía o 0: no escala (como
 * `!empty($this->oldQty)`).
 */
export function escalarCantidades(
  lineas: LineaParaEscalar[],
  vieja: string,
  nueva: string,
  idProducto: number,
  decimalesStock: number,
): Array<{ id: number; cantidad: string }> {
  const v = fraccion(vieja);
  const n = fraccion(nueva);
  const escalar = !esCero(v) && v.n * n.d !== n.n * v.d;
  const cambios: Array<{ id: number; cantidad: string }> = [];
  for (const l of lineas) {
    if ((l.rol !== 'toconsume' && l.rol !== 'toproduce') || l.congelada) continue;
    let cantidad = escalar
      ? redondear(entre(por(n, fraccion(l.cantidad)), v), decimalesStock)
      : l.cantidad;
    if (l.rol === 'toproduce' && l.idProducto === idProducto) cantidad = fraccionATexto(n);
    if (!mismoNumero(cantidad, l.cantidad)) cambios.push({ id: l.id, cantidad });
  }
  return cambios;
}

const mismoNumero = (a: string, b: string) => {
  const x = fraccion(a);
  const y = fraccion(b);
  return x.n * y.d === y.n * x.d;
};

// ── Auditoría de integros (coreDocsFotoMo de custom/integros/lib/core_documentos_tabs_cambios.lib.php)

/** Lo que mira la foto de la orden, con los nombres ya resueltos. */
export interface DatosFotoOrden {
  ref: string;
  etiqueta: string | null;
  tipo: number | null;
  /** CONCAT(ref, ' - ', label) del producto ('' si no existe o no tiene etiqueta). */
  producto: string;
  /** Números como los guarda la base (texto). */
  cantidad: string | null;
  /** Ref de la lista de materiales ('' sin lista). */
  lista: string;
  /** Ref de la bodega ('' sin bodega). */
  bodega: string;
  /** Nombre del tercero ('' sin tercero). */
  tercero: string;
  /** CONCAT(ref, ' - ', title) del proyecto ('' sin proyecto). */
  proyecto: string;
  /** 'AAAA-MM-DD HH:MM:SS' o null. */
  inicioPrevisto: string | null;
  finPrevisto: string | null;
  estado: number;
  notaPublica: string | null;
  notaPrivada: string | null;
  lineas: Array<{
    id: number;
    rol: string | null;
    producto: string;
    cantidad: string | null;
    /** Ref de la bodega, '' sin bodega. */
    bodega: string;
    idBodega: number | null;
    lote: string | null;
    congelada: number;
    sinStock: number;
  }>;
}

const ESTADOS_FOTO: Record<number, string> = {
  0: 'Borrador',
  1: 'Validada',
  2: 'En curso',
  3: 'Producida',
  9: 'Cancelada',
};
const ROLES_FOTO: Record<string, string> = {
  toconsume: 'A consumir',
  toproduce: 'A producir',
  consumed: 'Consumido',
  produced: 'Producido',
};

/** coreDocsFecha($v, true): 'AAAA-MM-DD HH:MM', o solo la fecha si la hora es 00:00. */
export function fechaFoto(v: string | null): string {
  const s = (v ?? '').trim();
  if (s === '' || s.startsWith('0000-00-00')) return '';
  const corto = s.slice(0, 16);
  return corto.slice(11) === '00:00' ? corto.slice(0, 10) : corto;
}

/** coreDocsFotoMo($id, 'ficha'): cabecera, notas y una entrada por línea. */
export function fotoOrden(d: DatosFotoOrden | null): FotoAuditoria {
  const f: FotoAuditoria = new Map();
  if (!d) return f;
  ponerEnFoto(f, 'ref', 'Referencia', d.ref);
  ponerEnFoto(f, 'label', 'Etiqueta', d.etiqueta);
  ponerEnFoto(f, 'mrptype', 'Tipo', d.tipo === 1 ? 'Desmontaje' : 'Fabricación');
  ponerEnFoto(f, 'fk_product', 'Producto', d.producto);
  ponerEnFoto(f, 'qty', 'Cantidad', numeroAuditoria(d.cantidad));
  ponerEnFoto(f, 'fk_bom', 'Lista de materiales', d.lista);
  ponerEnFoto(f, 'fk_warehouse', 'Almacén', d.bodega);
  ponerEnFoto(f, 'fk_soc', 'Tercero', d.tercero);
  ponerEnFoto(f, 'fk_project', 'Proyecto', d.proyecto);
  ponerEnFoto(f, 'date_start_planned', 'Inicio previsto', fechaFoto(d.inicioPrevisto));
  ponerEnFoto(f, 'date_end_planned', 'Fin previsto', fechaFoto(d.finPrevisto));
  ponerEnFoto(f, 'status', 'Estado', ESTADOS_FOTO[d.estado] ?? String(d.estado));
  ponerEnFoto(f, 'note_public', 'Nota pública', textoAuditoria(d.notaPublica));
  ponerEnFoto(f, 'note_private', 'Nota privada', textoAuditoria(d.notaPrivada));
  for (const l of d.lineas) {
    const partes = [`Cantidad: ${numeroAuditoria(l.cantidad)}`];
    if ((l.idBodega ?? 0) > 0) partes.push(`Almacén: ${l.bodega}`);
    if ((l.lote ?? '') !== '') partes.push(`Lote: ${l.lote ?? ''}`);
    if (l.congelada) partes.push('Cantidad fija');
    if (l.sinStock) partes.push('Sin movimiento de stock');
    const rol = l.rol === null ? '' : (ROLES_FOTO[l.rol] ?? l.rol);
    ponerEnFoto(f, `linea_${l.id}`, `${rol}: ${l.producto}`, partes.join('; '));
  }
  return f;
}

/** integrosAuditoriaDiff entre dos fotos de la orden. */
export function cambiosOrden(
  antes: DatosFotoOrden | null,
  despues: DatosFotoOrden | null,
): CambioAuditoria[] {
  return diferenciasAuditoria(fotoOrden(antes), fotoOrden(despues));
}

/** Pestaña del clásico donde se hace cada cambio (card y etiqueta de la auditoría). */
export type PestanaOrden = 'ficha' | 'produccion';
export const PESTANAS: Record<PestanaOrden, { card: string; etiqueta: string }> = {
  ficha: { card: '/mrp/mo_card.php', etiqueta: 'Orden de fabricación' },
  produccion: { card: '/mrp/mo_production.php', etiqueta: 'Producción' },
};

/**
 * integrosAuditoriaTabsEvento cuando la acción no generó evento y la agenda registra
 * MRP_MO_MODIFY: "Orden de fabricación <ref> creada / modificada (<pestaña>)", con la ref, la
 * pestaña y cada cambio (valores recortados a 80 caracteres) en la nota.
 */
export function eventoModificacionOrden(
  doc: { ref: string; etiqueta: string | null },
  nuevo: boolean,
  pestana: PestanaOrden,
  cambios: CambioAuditoria[],
): { titulo: string; nota: string } {
  const recortar = (s: string, n: number) =>
    [...s].length > n + 1 ? `${[...s].slice(0, n).join('')}…` : s;
  const etiqueta = PESTANAS[pestana].etiqueta;
  const detalle = [
    `Orden de fabricación ${doc.ref}${doc.etiqueta ? ` - ${doc.etiqueta}` : ''}`,
    `Pestaña: ${etiqueta}`,
    ...cambios.map(
      (c) =>
        `${c.etiqueta}: ${c.antes === '' ? '(vacío)' : recortar(c.antes, 80)} -> ${c.despues === '' ? '(vacío)' : recortar(c.despues, 80)}`,
    ),
  ];
  const titulo = `Orden de fabricación ${doc.ref} ${nuevo ? 'creada' : 'modificada'} (${etiqueta})`;
  return { titulo: recortar(titulo, 250), nota: detalle.join('\n') };
}
