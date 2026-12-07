/**
 * Auditoría de la cotización (presupuesto) como la de integros (custom/integros/lib/
 * ventas_tabs_cambios.lib.php, tipo 'cotizacion', + auditoria_tabs.lib.php): una foto del documento
 * antes y otra después, y los cambios en llx_integros_auditoria_cambios, ligados al evento de la
 * agenda de la misma acción (validar, volver a borrador, eliminar) o a uno propio ("Cotización REF
 * creada / modificada (Cotización)", "…: línea agregada").
 *
 * Sin los archivos de la carpeta de documentos: erp-node no genera el PDF (en integros cada acción
 * lo regenera y la foto lo registra; ver docs/pendientes-equipo.md).
 */

import { dolStringNoHtmlTag } from '@erp/dolibarr';

export type FotoPresupuesto = Map<string, { etiqueta: string; valor: string }>;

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
  etiquetas: Record<string, string>;
}

/** Todo lo que integrosVentasTabsFoto('cotizacion') mira, ya con los nombres de los diccionarios. */
export interface DatosFotoPresupuesto {
  ref: string;
  refCliente: string | null;
  cliente: string;
  estado: number;
  fecha: string | null;
  finValidez: string | null;
  fechaCierre: string | null;
  entrega: string | null;
  condicionPago: string;
  modoPago: string;
  cuenta: string;
  anticipo: string | null;
  disponibilidad: string;
  metodoEnvio: string;
  almacen: string;
  origen: string;
  proyecto: string;
  incoterms: string;
  moneda: string | null;
  tasaMoneda: string | null;
  descuentoGlobal: string | null;
  modeloPdf: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  totalSinIva: string | null;
  totalIva: string | null;
  totalConIva: string | null;
  totalDivisa: string | null;
  extras: FilaExtra | null;
  lineas: Array<{
    id: number;
    rang: number;
    refProducto: string | null;
    nombreProducto: string | null;
    descripcion: string | null;
    cantidad: string | null;
    precio: string | null;
    precioDivisa: string | null;
    descuento: string | null;
    iva: string | null;
    totalSinIva: string | null;
    totalConIva: string | null;
    extras: FilaExtra | null;
  }>;
  contactos: Array<{ id: number; codigo: string; rol: string; persona: string }>;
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

/** Estados de la cotización en la foto de integros. */
export const ESTADOS_COTIZACION: Record<number, string> = {
  [-1]: 'Cancelada',
  0: 'Borrador',
  1: 'Validada',
  2: 'Firmada',
  3: 'No firmada',
  4: 'Facturada',
};
const TITULOS_ESTADO: Record<string, string> = {
  Validada: 'validada',
  Borrador: 'devuelta a borrador',
  Cancelada: 'cancelada',
  Firmada: 'cerrada como firmada',
  'No firmada': 'cerrada como no firmada',
  Facturada: 'clasificada como facturada',
};
const ROLES: Record<string, string> = {
  BILLING: 'Contacto de facturación',
  CUSTOMER: 'Contacto de seguimiento',
  SHIPPING: 'Contacto de entrega',
  SALESREPFOLL: 'Comercial responsable',
  DELIVERY: 'Lugar de entrega',
};

const esNumerico = (v: string) => /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(v);

/** integrosAuditoriaNumero: (string) (float) $v de PHP (precisión 14, sin ceros de sobra). */
export function numeroAuditoria(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  const x = Number(v);
  if (!Number.isFinite(x)) return String(v);
  if (x === 0) return '0';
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

/** dol_print_date(…, 'day') de una fecha AAAA-MM-DD[ HH:MM:SS]: DD/MM/AAAA. */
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

/** integrosAuditoriaTexto: trim(dol_string_nohtmltag($v)), texto plano en una línea. */
export function textoAuditoria(v: string | null | undefined): string {
  return dolStringNoHtmlTag(v ?? '');
}

/** dol_trunc($s, $n): los primeros n caracteres y "…" si sobran más de uno. */
const recortar = (s: string, n: number) =>
  [...s].length > n + 1 ? `${[...s].slice(0, n).join('')}…` : s;

const etiquetaColumna = (c: string) => c.charAt(0).toUpperCase() + c.slice(1).replace(/_/g, ' ');

/** ExtraFields::showOutputField, como lo deja integrosAuditoriaFotoExtras. */
function valorExtra(d: DefinicionExtra, v: string, etiquetaLista: string | undefined): string {
  let texto = '';
  if (d.visible) {
    switch (d.tipo) {
      case 'double':
        texto = v !== '0' ? formatoPeso(v, 0) : v;
        break;
      case 'sellist':
        texto = etiquetaLista ?? '';
        break;
      case 'boolean':
        texto = '';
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
  f: FotoPresupuesto,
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
  for (const [campo, v] of Object.entries(fila?.valores ?? {})) {
    if (definidas.has(campo) || ['rowid', 'tms', 'fk_object', 'import_key'].includes(campo))
      continue;
    poner(f, `${prefijoCampo}${campo}`, `${prefijoEtiqueta}${etiquetaColumna(campo)}`, v ?? '');
  }
}

function poner(
  f: FotoPresupuesto,
  campo: string,
  etiqueta: string,
  valor: string | null | undefined,
) {
  f.set(campo, { etiqueta, valor: (valor ?? '').trim() });
}

/** integrosVentasTabsFoto('cotizacion'): la foto de la ficha (vacía si no existe). */
export function fotoPresupuesto(
  d: DatosFotoPresupuesto | null,
  extras: { cabecera: DefinicionExtra[]; linea: DefinicionExtra[] },
  monedaEmpresa: string,
): FotoPresupuesto {
  const f: FotoPresupuesto = new Map();
  if (!d) return f;
  const enDivisa = !!d.moneda && d.moneda !== monedaEmpresa;
  poner(f, 'ref', 'Referencia', d.ref);
  poner(f, 'ref_client', 'Ref. cliente', d.refCliente);
  poner(f, 'fk_soc', 'Cliente', d.cliente);
  poner(f, 'fk_statut', 'Estado', ESTADOS_COTIZACION[d.estado] ?? String(d.estado));
  poner(f, 'datep', 'Fecha de la cotización', fechaAuditoria(d.fecha));
  poner(f, 'fin_validite', 'Válida hasta', fechaAuditoria(d.finValidez));
  poner(f, 'date_cloture', 'Fecha de cierre', fechaAuditoria(d.fechaCierre));
  poner(f, 'date_livraison', 'Fecha de entrega', fechaAuditoria(d.entrega));
  poner(f, 'fk_cond_reglement', 'Condiciones de pago', d.condicionPago);
  poner(f, 'fk_mode_reglement', 'Forma de pago', d.modoPago);
  poner(f, 'fk_account', 'Cuenta bancaria', d.cuenta);
  poner(f, 'deposit_percent', 'Anticipo %', numeroAuditoria(d.anticipo));
  poner(f, 'fk_availability', 'Tiempo de entrega', d.disponibilidad);
  poner(f, 'fk_shipping_method', 'Método de envío', d.metodoEnvio);
  poner(f, 'fk_warehouse', 'Almacén', d.almacen);
  poner(f, 'fk_input_reason', 'Origen', d.origen);
  poner(f, 'fk_projet', 'Proyecto', d.proyecto);
  poner(f, 'incoterms', 'Incoterms', d.incoterms);
  poner(f, 'multicurrency_code', 'Moneda', d.moneda);
  poner(f, 'multicurrency_tx', 'Tasa de cambio', numeroAuditoria(d.tasaMoneda));
  // $doc->remise_percent ?: '': el 0 queda vacío.
  poner(
    f,
    'remise_percent',
    'Descuento global %',
    d.descuentoGlobal !== null && Number(d.descuentoGlobal) !== 0
      ? numeroAuditoria(d.descuentoGlobal)
      : '',
  );
  poner(f, 'model_pdf', 'Modelo de documento', d.modeloPdf);
  poner(f, 'note_public', 'Nota pública', textoAuditoria(d.notaPublica));
  poner(f, 'note_private', 'Nota privada', textoAuditoria(d.notaPrivada));
  poner(f, 'total_ht', 'Total sin IVA', dineroAuditoria(d.totalSinIva));
  poner(f, 'total_tva', 'Total IVA', dineroAuditoria(d.totalIva));
  poner(f, 'total_ttc', 'Total con IVA', dineroAuditoria(d.totalConIva));
  if (enDivisa) {
    poner(
      f,
      'multicurrency_total_ttc',
      `Total con IVA (${d.moneda ?? ''})`,
      numeroAuditoria(d.totalDivisa),
    );
  }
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
    if (enDivisa) {
      poner(
        f,
        `${k}pu_divisa`,
        `${pre}Precio unitario (${d.moneda ?? ''})`,
        numeroAuditoria(l.precioDivisa),
      );
    }
    poner(f, `${k}remise_percent`, `${pre}Descuento %`, numeroAuditoria(l.descuento));
    poner(f, `${k}tva_tx`, `${pre}IVA %`, numeroAuditoria(l.iva));
    poner(f, `${k}total_ht`, `${pre}Total sin IVA`, dineroAuditoria(l.totalSinIva));
    poner(f, `${k}total_ttc`, `${pre}Total con IVA`, dineroAuditoria(l.totalConIva));
    poner(f, `${k}rang`, `${pre}Posición`, String(l.rang));
    fotoExtras(f, extras.linea, l.extras, `${k}options_`, pre);
  }
  for (const c of d.contactos) {
    poner(f, `contacto_${c.id}`, ROLES[c.codigo] ?? c.rol, c.persona);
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
export function diferencias(antes: FotoPresupuesto, despues: FotoPresupuesto): CambioAuditoria[] {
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

/** integrosVentasTabsTitulo('cotizacion'): '' = el genérico "creada" / "modificada". */
export function tituloEvento(cambios: CambioAuditoria[]): string {
  const hay = (patron: RegExp, como?: 'agregado' | 'quitado') =>
    cambios.find(
      (c) =>
        patron.test(c.campo) &&
        !(como === 'agregado' && (c.antes !== '' || c.despues === '')) &&
        !(como === 'quitado' && (c.despues !== '' || c.antes === '')),
    );
  if (hay(/^ref$/, 'agregado') || hay(/^ref$/, 'quitado')) return '';
  let c = hay(/^fk_statut$/);
  if (c && TITULOS_ESTADO[c.despues]) return TITULOS_ESTADO[c.despues];
  c = hay(/^vinculo_/, 'agregado');
  if (c) return `documento vinculado (${c.despues})`;
  c = hay(/^vinculo_/, 'quitado');
  if (c) return `vínculo eliminado (${c.antes})`;
  if (hay(/^correo_/, 'agregado')) return 'enviada por correo';
  if (hay(/^contacto_/, 'agregado')) return 'contacto agregado';
  if (hay(/^contacto_/, 'quitado')) return 'contacto eliminado';
  if (hay(/^linea_\d+_producto$/, 'agregado')) return 'línea agregada';
  if (hay(/^linea_\d+_producto$/, 'quitado')) return 'línea eliminada';
  if (hay(/^linea_/)) return 'línea editada';
  return '';
}

/** Pestaña de la ficha donde se hizo el cambio (integrosAuditoriaTabsEtiqueta / su página). */
export type PestanaPresupuesto = 'ficha' | 'notas';
export const PESTANAS: Record<PestanaPresupuesto, { etiqueta: string; pagina: string }> = {
  ficha: { etiqueta: 'Cotización', pagina: '/comm/propal/card.php' },
  notas: { etiqueta: 'Notas', pagina: '/comm/propal/note.php' },
};

/**
 * integrosAuditoriaTabsEvento para la cotización: título y nota del evento propio que lleva los
 * cambios cuando la acción no dejó uno en la agenda.
 */
export function textoEventoAuditoria(
  cotizacion: { ref: string; refCliente: string | null },
  cambios: CambioAuditoria[],
  nueva: boolean,
  pestana: PestanaPresupuesto,
): { etiqueta: string; nota: string } {
  const titulo = tituloEvento(cambios);
  const tab = PESTANAS[pestana].etiqueta;
  const accion = nueva ? 'creada' : 'modificada';
  const etiqueta = recortar(
    `Cotización ${cotizacion.ref}${titulo !== '' ? `: ${titulo}` : ` ${accion} (${tab})`}`,
    250,
  );
  const detalle = [
    `Cotización ${cotizacion.ref}${cotizacion.refCliente ? ` - ${cotizacion.refCliente}` : ''}`,
    `Pestaña: ${tab}`,
    ...cambios.map(
      (c) =>
        `${c.etiqueta}: ${recortar(c.antes === '' ? '(vacío)' : c.antes, 80)} -> ${recortar(c.despues === '' ? '(vacío)' : c.despues, 80)}`,
    ),
  ];
  return { etiqueta, nota: detalle.join('\n') };
}
