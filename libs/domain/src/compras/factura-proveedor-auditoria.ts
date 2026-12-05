/**
 * Auditoría de la factura de proveedor como la de integros (custom/integros/lib/factura_tabs_cambios.lib.php
 * + auditoria_tabs.lib.php): una foto de la factura antes y otra después, y los cambios en un evento
 * de la agenda ("Factura de proveedor REF creada / modificada (Factura)") con su fila en
 * llx_integros_auditoria_cambios.
 *
 * Sin los archivos de la carpeta de documentos: erp-node no genera el PDF y, cuando la factura los
 * tiene, son los mismos antes y después (salvo al eliminarla: ver docs/pendientes-equipo.md).
 */

export type FotoFactura = Map<string, { etiqueta: string; valor: string }>;

export interface CambioAuditoria {
  campo: string;
  etiqueta: string;
  antes: string;
  despues: string;
}

/** Definición de un campo adicional (llx_extrafields), en el orden de `pos`. */
export interface DefinicionExtra {
  nombre: string;
  etiqueta: string;
  tipo: string;
  /** list = 0: Dolibarr no lo muestra y la foto toma el valor guardado tal cual. */
  visible: boolean;
  calculado: boolean;
}

/** Fila de *_extrafields: columna → valor guardado (y la etiqueta de las listas sellist). */
export interface FilaExtra {
  valores: Record<string, string | null>;
  /** Texto de las listas (sellist) que no son 0, por columna. */
  etiquetas: Record<string, string>;
}

export interface DatosFotoFactura {
  ref: string;
  refProveedor: string | null;
  etiqueta: string | null;
  proveedor: string;
  tipo: number;
  estado: number;
  pagada: boolean;
  codigoCierre: string | null;
  notaCierre: string | null;
  fecha: string | null;
  vencimiento: string | null;
  condicionPago: string;
  modoPago: string;
  cuenta: string;
  proyecto: string;
  facturaOrigen: string;
  autoliquidacionIva: boolean;
  incoterms: string;
  modoTransporte: string;
  moneda: string | null;
  tasaMoneda: string | null;
  modeloPdf: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  totalSinIva: string | null;
  totalIva: string | null;
  totalConIva: string | null;
  extras: FilaExtra | null;
  lineas: Array<{
    id: number;
    rang: number;
    refProducto: string | null;
    nombreProducto: string | null;
    descripcion: string | null;
    cantidad: string | null;
    precio: string | null;
    descuento: string | null;
    iva: string | null;
    totalSinIva: string | null;
    totalConIva: string | null;
    extras: FilaExtra | null;
  }>;
  pagos: Array<{
    id: number;
    ref: string;
    fecha: string | null;
    monto: string;
    modo: string | null;
  }>;
  descuentos: Array<{ id: number; monto: string; descripcion: string | null; aplicado: boolean }>;
  movimientosStock: Array<{
    id: number;
    producto: string | null;
    bodega: string | null;
    valor: string;
    lote: string | null;
  }>;
  notasCredito: Array<{ id: number; ref: string; total: string }>;
  vinculos: Array<{ id: number; texto: string }>;
  correos: Array<{
    id: number;
    fecha: string | null;
    para: string | null;
    copia: string | null;
    asunto: string | null;
  }>;
  enlaces: Array<{ id: number; url: string; etiqueta: string }>;
}

const TIPOS: Record<number, string> = {
  0: 'Estándar',
  1: 'Reemplazo',
  2: 'Nota crédito',
  3: 'Anticipo',
  5: 'Situación',
};
const ESTADOS: Record<number, string> = {
  0: 'Borrador',
  1: 'Validada',
  2: 'Pagada',
  3: 'Abandonada',
};

const esNumerico = (v: string) => /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(v);

/** integrosAuditoriaNumero: (string) (float) $v de PHP (precisión 14, sin ceros de sobra). */
export function numeroAuditoria(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  const x = Number(v);
  if (!Number.isFinite(x)) return String(v);
  if (x === 0) return '0';
  // %.14G de PHP: científica si el exponente es < -4 o >= 14 (JS solo pasa a científica < -6).
  const [m = '', e = '0'] = x.toExponential(13).split('e');
  const exp = Number(e);
  if (exp < -4 || exp >= 14) {
    const mant = m.replace(/0+$/, '').replace(/\.$/, '.0');
    return `${mant}E${exp < 0 ? '-' : '+'}${Math.abs(exp)}`;
  }
  const s = x.toPrecision(14);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** Miles con punto y decimales con coma; `minimo` decimales, sin ceros de sobra más allá. */
function formatoPeso(v: string, minimo: number): string {
  const x = Number(v);
  if (!Number.isFinite(x)) return v;
  const [e = '0', d = ''] = Math.abs(x).toFixed(8).split('.');
  const dec = d.replace(/0+$/, '').padEnd(minimo, '0');
  return `${x < 0 ? '-' : ''}${e.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${dec ? `,${dec}` : ''}`;
}

/** integrosAuditoriaDinero (price con es_CO): 1.500.000,00 ('' si no hay). */
export function dineroAuditoria(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  return formatoPeso(v, 2);
}

/** dol_print_date(…, 'day') de una fecha AAAA-MM-DD: DD/MM/AAAA. */
export function fechaAuditoria(v: string | null | undefined): string {
  if (!v) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** dol_print_date(…, 'dayhour'): DD/MM/AAAA HH:MM. */
const fechaHora = (v: string | null) => {
  if (!v) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : fechaAuditoria(v);
};

/** integrosAuditoriaTexto: sin etiquetas HTML y recortado. */
export function textoAuditoria(v: string | null | undefined): string {
  return (v ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .trim();
}

/** dol_trunc($s, $n): los primeros n caracteres y "…" si sobran más de uno. */
const recortar = (s: string, n: number) =>
  [...s].length > n + 1 ? `${[...s].slice(0, n).join('')}…` : s;

const ETIQUETAS_COLUMNA: Record<string, string> = {
  alias: 'Alias',
  dni: 'Documento',
  address2: 'Dirección 2',
  vat_number: 'NIT / IVA',
  company: 'Empresa',
  other: 'Otros datos',
  prestashop_address_id: 'ID dirección PrestaShop',
  prestashop_customer_id: 'ID cliente PrestaShop',
};
const etiquetaColumna = (c: string) =>
  ETIQUETAS_COLUMNA[c] ?? c.charAt(0).toUpperCase() + c.slice(1).replace(/_/g, ' ');

/**
 * ExtraFields::showOutputField de un valor, como lo deja integrosAuditoriaFotoExtras (sin HTML; si
 * queda vacío, el valor guardado; y los números legibles, con el cero igual que vacío).
 */
function valorExtra(d: DefinicionExtra, v: string, etiquetaLista: string | undefined): string {
  let texto = '';
  if (d.visible) {
    switch (d.tipo) {
      case 'double':
        // !empty('0.00000000') es cierto en PHP: también los ceros pasan por price().
        texto = v !== '0' ? formatoPeso(v, 0) : v;
        break;
      case 'sellist':
        texto = etiquetaLista ?? '';
        break;
      case 'boolean':
        texto = ''; // una casilla de verificación: sin texto
        break;
      case 'price':
        texto = `${formatoPeso(v, 0)} $`;
        break;
      default:
        texto = v;
    }
  }
  texto = textoAuditoria(texto);
  if (texto === '') texto = v;
  if (esNumerico(texto)) texto = Number(texto) === 0 ? '' : numeroAuditoria(texto);
  return texto;
}

function fotoExtras(
  f: FotoFactura,
  definiciones: DefinicionExtra[],
  fila: FilaExtra | null,
  prefijoCampo: string,
  prefijoEtiqueta = '',
) {
  const definidas = new Set<string>();
  for (const d of definiciones) {
    definidas.add(d.nombre);
    if (d.tipo === 'separate' || d.calculado) continue;
    const v = fila?.valores[d.nombre] ?? null;
    const texto = v === null || v === '' ? '' : valorExtra(d, v, fila?.etiquetas[d.nombre]);
    poner(f, `${prefijoCampo}${d.nombre}`, `${prefijoEtiqueta}${d.etiqueta}`, texto);
  }
  // Columnas que integros guarda sin registrarlas como campo adicional.
  for (const [campo, v] of Object.entries(fila?.valores ?? {})) {
    if (definidas.has(campo) || ['rowid', 'tms', 'fk_object', 'import_key'].includes(campo))
      continue;
    poner(f, `${prefijoCampo}${campo}`, `${prefijoEtiqueta}${etiquetaColumna(campo)}`, v ?? '');
  }
}

function poner(f: FotoFactura, campo: string, etiqueta: string, valor: string | null | undefined) {
  f.set(campo, { etiqueta, valor: (valor ?? '').trim() });
}

/** integrosFacturaTabsFoto('proveedor'): la foto de la ficha (vacía si la factura no existe). */
export function fotoFactura(
  d: DatosFotoFactura | null,
  extras: { cabecera: DefinicionExtra[]; linea: DefinicionExtra[] },
): FotoFactura {
  const f: FotoFactura = new Map();
  if (!d) return f;
  poner(f, 'ref', 'Referencia', d.ref);
  poner(f, 'ref_supplier', 'Ref. proveedor', d.refProveedor);
  poner(f, 'libelle', 'Etiqueta', d.etiqueta);
  poner(f, 'fk_soc', 'Proveedor', d.proveedor);
  poner(f, 'type', 'Tipo', TIPOS[d.tipo] ?? String(d.tipo));
  poner(f, 'fk_statut', 'Estado', ESTADOS[d.estado] ?? String(d.estado));
  poner(f, 'paye', 'Pagada', d.pagada ? 'Sí' : 'No');
  poner(f, 'close_code', 'Motivo de cierre', d.codigoCierre);
  poner(f, 'close_note', 'Nota de cierre', d.notaCierre);
  poner(f, 'datef', 'Fecha de facturación', fechaAuditoria(d.fecha));
  poner(f, 'date_lim_reglement', 'Fecha límite de pago', fechaAuditoria(d.vencimiento));
  poner(f, 'fk_cond_reglement', 'Condiciones de pago', d.condicionPago);
  poner(f, 'fk_mode_reglement', 'Forma de pago', d.modoPago);
  poner(f, 'fk_account', 'Cuenta bancaria', d.cuenta);
  poner(f, 'fk_projet', 'Proyecto', d.proyecto);
  poner(f, 'fk_facture_source', 'Factura origen', d.facturaOrigen);
  poner(f, 'vat_reverse_charge', 'Autoliquidación de IVA', d.autoliquidacionIva ? 'Sí' : 'No');
  poner(f, 'incoterms', 'Incoterms', d.incoterms);
  poner(f, 'fk_transport_mode', 'Modo de transporte', d.modoTransporte);
  poner(f, 'multicurrency_code', 'Moneda', d.moneda);
  poner(f, 'multicurrency_tx', 'Tasa de cambio', numeroAuditoria(d.tasaMoneda));
  poner(f, 'model_pdf', 'Modelo de documento', d.modeloPdf);
  poner(f, 'note_public', 'Nota pública', textoAuditoria(d.notaPublica));
  poner(f, 'note_private', 'Nota privada', textoAuditoria(d.notaPrivada));
  poner(f, 'total_ht', 'Total sin IVA', dineroAuditoria(d.totalSinIva));
  poner(f, 'total_tva', 'Total IVA', dineroAuditoria(d.totalIva));
  poner(f, 'total_ttc', 'Total con IVA', dineroAuditoria(d.totalConIva));
  fotoExtras(f, extras.cabecera, d.extras, 'options_');
  for (const l of d.lineas) {
    const k = `linea_${l.id}_`;
    const conProducto = l.refProducto !== null;
    const pre = `Línea ${l.rang}${conProducto ? ` (${l.refProducto})` : ''} - `;
    const producto = conProducto
      ? `${l.refProducto} - ${l.nombreProducto ?? ''}`
      : recortar(textoAuditoria(l.descripcion), 60);
    poner(f, `${k}producto`, `${pre}Producto`, producto);
    if (conProducto)
      poner(f, `${k}descripcion`, `${pre}Descripción`, textoAuditoria(l.descripcion));
    poner(f, `${k}qty`, `${pre}Cantidad`, numeroAuditoria(l.cantidad));
    poner(f, `${k}pu_ht`, `${pre}Precio unitario`, dineroAuditoria(l.precio));
    poner(f, `${k}remise_percent`, `${pre}Descuento %`, numeroAuditoria(l.descuento));
    poner(f, `${k}tva_tx`, `${pre}IVA %`, numeroAuditoria(l.iva));
    poner(f, `${k}total_ht`, `${pre}Total sin IVA`, dineroAuditoria(l.totalSinIva));
    poner(f, `${k}total_ttc`, `${pre}Total con IVA`, dineroAuditoria(l.totalConIva));
    poner(f, `${k}rang`, `${pre}Posición`, String(l.rang));
    fotoExtras(f, extras.linea, l.extras, `${k}options_`, pre);
  }
  for (const p of d.pagos) {
    poner(
      f,
      `pago_${p.id}`,
      `Pago ${p.ref}`,
      `${dineroAuditoria(p.monto)} - ${fechaAuditoria(p.fecha)}${p.modo ? ` - ${p.modo}` : ''}`,
    );
  }
  for (const r of d.descuentos) {
    poner(
      f,
      `descuento_${r.id}`,
      `${r.aplicado ? 'Descuento aplicado' : 'Descuento generado por esta factura'} #${r.id}`,
      `${dineroAuditoria(r.monto)}${r.descripcion ? ` - ${textoAuditoria(r.descripcion)}` : ''}`,
    );
  }
  for (const m of d.movimientosStock) {
    poner(
      f,
      `stock_${m.id}`,
      `Movimiento de stock #${m.id}`,
      `${m.producto ?? ''} - ${m.bodega ?? ''}: ${numeroAuditoria(m.valor)}${m.lote ? ` (lote/serie ${m.lote})` : ''}`,
    );
  }
  for (const n of d.notasCredito) {
    poner(f, `nota_credito_${n.id}`, 'Nota crédito', `${n.ref} - ${dineroAuditoria(n.total)}`);
  }
  for (const v of d.vinculos) poner(f, `vinculo_${v.id}`, 'Documento vinculado', v.texto);
  for (const c of d.correos) {
    poner(
      f,
      `correo_${c.id}`,
      'Correo enviado',
      `${fechaHora(c.fecha)} - para: ${c.para ?? ''}${c.copia ? ` - copia: ${c.copia}` : ''}${c.asunto ? ` - ${c.asunto}` : ''}`,
    );
  }
  for (const e of d.enlaces) {
    poner(f, `enlace_${e.id}`, 'Enlace', `${e.etiqueta !== '' ? `${e.etiqueta} - ` : ''}${e.url}`);
  }
  return f;
}

/** integrosAuditoriaDiff: los campos que cambiaron, en el orden de las fotos. */
export function diferencias(antes: FotoFactura, despues: FotoFactura): CambioAuditoria[] {
  const campos = [...new Set([...antes.keys(), ...despues.keys()])];
  const cambios: CambioAuditoria[] = [];
  for (const campo of campos) {
    const a = (antes.get(campo)?.valor ?? '').trim();
    const d = (despues.get(campo)?.valor ?? '').trim();
    if (a === d) continue;
    const etiqueta = despues.get(campo)?.etiqueta ?? antes.get(campo)?.etiqueta ?? '';
    cambios.push({ campo, etiqueta, antes: a, despues: d });
  }
  return cambios;
}

/** integrosFacturaTabsTituloEvento: '' = el genérico "creada" / "modificada". */
export function tituloEvento(cambios: CambioAuditoria[]): string {
  const hay = (patron: RegExp, como?: 'agregado' | 'quitado') =>
    cambios.find(
      (c) =>
        patron.test(c.campo) &&
        !(como === 'agregado' && (c.antes !== '' || c.despues === '')) &&
        !(como === 'quitado' && (c.despues !== '' || c.antes === '')),
    );
  if (hay(/^ref$/, 'agregado')) return '';
  let c = hay(/^pago_/, 'agregado');
  if (c) return `pago registrado (${c.despues.replace(/ - .*$/, '')})`;
  if (hay(/^pago_/, 'quitado')) return 'pago eliminado';
  c = hay(/^nota_credito_/, 'agregado');
  if (c) return `nota crédito ${c.despues.replace(/ - .*$/, '')} creada`;
  c = hay(/^fk_statut$/);
  const estados: Record<string, string> = {
    Validada: 'validada',
    Abandonada: 'anulada',
    Pagada: 'pagada',
    Borrador: 'devuelta a borrador',
  };
  if (c && estados[c.despues]) return estados[c.despues];
  if (hay(/^descuento_/, 'agregado')) return 'descuento aplicado';
  if (hay(/^correo_/, 'agregado')) return 'enviada por correo';
  c = hay(/^archivo_/, 'agregado');
  if (c) return `documento agregado (${c.despues.replace(/ \(.*$/, '')})`;
  c = hay(/^archivo_/, 'quitado');
  if (c) return `documento eliminado (${c.antes.replace(/ \(.*$/, '')})`;
  c = hay(/^archivo_/);
  if (c) return `documento generado de nuevo (${c.despues.replace(/ \(.*$/, '')})`;
  if (hay(/^linea_\d+_producto$/, 'agregado')) return 'línea agregada';
  if (hay(/^linea_\d+_producto$/, 'quitado')) return 'línea eliminada';
  if (hay(/^linea_/)) return 'línea editada';
  return '';
}

/**
 * integrosAuditoriaTabsEvento para la factura de proveedor (pestaña "Factura"): título y nota del
 * evento que lleva los cambios.
 */
export function textoEventoAuditoria(
  factura: { ref: string; refProveedor: string | null },
  cambios: CambioAuditoria[],
  nueva: boolean,
): { etiqueta: string; nota: string } {
  const titulo = tituloEvento(cambios);
  const accion = nueva ? 'creada' : 'modificada';
  const etiqueta = recortar(
    `Factura de proveedor ${factura.ref}${titulo !== '' ? `: ${titulo}` : ` ${accion} (Factura)`}`,
    250,
  );
  const detalle = [
    `Factura de proveedor ${factura.ref}${factura.refProveedor ? ` - ${factura.refProveedor}` : ''}`,
    'Pestaña: Factura',
    ...cambios.map(
      (c) =>
        `${c.etiqueta}: ${recortar(c.antes === '' ? '(vacío)' : c.antes, 80)} -> ${recortar(c.despues === '' ? '(vacío)' : c.despues, 80)}`,
    ),
  ];
  return { etiqueta, nota: detalle.join('\n') };
}
