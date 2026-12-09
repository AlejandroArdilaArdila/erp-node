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

import {
  type CambioAuditoria,
  type DefinicionExtra,
  diferenciasAuditoria,
  dineroAuditoria,
  fechaAuditoria,
  fechaHoraAuditoria,
  type FilaExtra,
  type FotoAuditoria,
  fotoExtrasAuditoria,
  numeroAuditoria,
  ponerEnFoto,
  recortarAuditoria,
  textoAuditoria,
  tituloVentas,
} from '@erp/dolibarr';

export type { CambioAuditoria, DefinicionExtra, FilaExtra };
export { dineroAuditoria, fechaAuditoria, numeroAuditoria, textoAuditoria };
export type FotoPresupuesto = FotoAuditoria;
export const diferencias = diferenciasAuditoria;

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

/** integrosVentasTabsFoto('cotizacion'): la foto de la ficha (vacía si no existe). */
export function fotoPresupuesto(
  d: DatosFotoPresupuesto | null,
  extras: { cabecera: DefinicionExtra[]; linea: DefinicionExtra[] },
  monedaEmpresa: string,
): FotoPresupuesto {
  const f: FotoPresupuesto = new Map();
  if (!d) return f;
  const enDivisa = !!d.moneda && d.moneda !== monedaEmpresa;
  ponerEnFoto(f, 'ref', 'Referencia', d.ref);
  ponerEnFoto(f, 'ref_client', 'Ref. cliente', d.refCliente);
  ponerEnFoto(f, 'fk_soc', 'Cliente', d.cliente);
  ponerEnFoto(f, 'fk_statut', 'Estado', ESTADOS_COTIZACION[d.estado] ?? String(d.estado));
  ponerEnFoto(f, 'datep', 'Fecha de la cotización', fechaAuditoria(d.fecha));
  ponerEnFoto(f, 'fin_validite', 'Válida hasta', fechaAuditoria(d.finValidez));
  ponerEnFoto(f, 'date_cloture', 'Fecha de cierre', fechaAuditoria(d.fechaCierre));
  ponerEnFoto(f, 'date_livraison', 'Fecha de entrega', fechaAuditoria(d.entrega));
  ponerEnFoto(f, 'fk_cond_reglement', 'Condiciones de pago', d.condicionPago);
  ponerEnFoto(f, 'fk_mode_reglement', 'Forma de pago', d.modoPago);
  ponerEnFoto(f, 'fk_account', 'Cuenta bancaria', d.cuenta);
  ponerEnFoto(f, 'deposit_percent', 'Anticipo %', numeroAuditoria(d.anticipo));
  ponerEnFoto(f, 'fk_availability', 'Tiempo de entrega', d.disponibilidad);
  ponerEnFoto(f, 'fk_shipping_method', 'Método de envío', d.metodoEnvio);
  ponerEnFoto(f, 'fk_warehouse', 'Almacén', d.almacen);
  ponerEnFoto(f, 'fk_input_reason', 'Origen', d.origen);
  ponerEnFoto(f, 'fk_projet', 'Proyecto', d.proyecto);
  ponerEnFoto(f, 'incoterms', 'Incoterms', d.incoterms);
  ponerEnFoto(f, 'multicurrency_code', 'Moneda', d.moneda);
  ponerEnFoto(f, 'multicurrency_tx', 'Tasa de cambio', numeroAuditoria(d.tasaMoneda));
  // $doc->remise_percent ?: '': el 0 queda vacío.
  ponerEnFoto(
    f,
    'remise_percent',
    'Descuento global %',
    d.descuentoGlobal !== null && Number(d.descuentoGlobal) !== 0
      ? numeroAuditoria(d.descuentoGlobal)
      : '',
  );
  ponerEnFoto(f, 'model_pdf', 'Modelo de documento', d.modeloPdf);
  ponerEnFoto(f, 'note_public', 'Nota pública', textoAuditoria(d.notaPublica));
  ponerEnFoto(f, 'note_private', 'Nota privada', textoAuditoria(d.notaPrivada));
  ponerEnFoto(f, 'total_ht', 'Total sin IVA', dineroAuditoria(d.totalSinIva));
  ponerEnFoto(f, 'total_tva', 'Total IVA', dineroAuditoria(d.totalIva));
  ponerEnFoto(f, 'total_ttc', 'Total con IVA', dineroAuditoria(d.totalConIva));
  if (enDivisa) {
    ponerEnFoto(
      f,
      'multicurrency_total_ttc',
      `Total con IVA (${d.moneda ?? ''})`,
      numeroAuditoria(d.totalDivisa),
    );
  }
  fotoExtrasAuditoria(f, extras.cabecera, d.extras, 'options_');
  for (const l of d.lineas) {
    const k = `linea_${l.id}_`;
    const conProducto = l.refProducto !== null;
    const pre = `Línea ${l.rang}${conProducto ? ` (${l.refProducto})` : ''} - `;
    const producto = conProducto
      ? `${l.refProducto} - ${l.nombreProducto ?? ''}`
      : recortarAuditoria(textoAuditoria(l.descripcion), 60);
    ponerEnFoto(f, `${k}producto`, `${pre}Producto`, producto);
    if (conProducto)
      ponerEnFoto(f, `${k}descripcion`, `${pre}Descripción`, textoAuditoria(l.descripcion));
    ponerEnFoto(f, `${k}qty`, `${pre}Cantidad`, numeroAuditoria(l.cantidad));
    ponerEnFoto(f, `${k}pu_ht`, `${pre}Precio unitario`, dineroAuditoria(l.precio));
    if (enDivisa) {
      ponerEnFoto(
        f,
        `${k}pu_divisa`,
        `${pre}Precio unitario (${d.moneda ?? ''})`,
        numeroAuditoria(l.precioDivisa),
      );
    }
    ponerEnFoto(f, `${k}remise_percent`, `${pre}Descuento %`, numeroAuditoria(l.descuento));
    ponerEnFoto(f, `${k}tva_tx`, `${pre}IVA %`, numeroAuditoria(l.iva));
    ponerEnFoto(f, `${k}total_ht`, `${pre}Total sin IVA`, dineroAuditoria(l.totalSinIva));
    ponerEnFoto(f, `${k}total_ttc`, `${pre}Total con IVA`, dineroAuditoria(l.totalConIva));
    ponerEnFoto(f, `${k}rang`, `${pre}Posición`, String(l.rang));
    fotoExtrasAuditoria(f, extras.linea, l.extras, `${k}options_`, pre);
  }
  for (const c of d.contactos) {
    ponerEnFoto(f, `contacto_${c.id}`, ROLES[c.codigo] ?? c.rol, c.persona);
  }
  for (const v of d.vinculos) ponerEnFoto(f, `vinculo_${v.id}`, 'Documento vinculado', v.texto);
  for (const c of d.correos) {
    ponerEnFoto(
      f,
      `correo_${c.id}`,
      'Correo enviado',
      `${fechaHoraAuditoria(c.fecha)} - para: ${c.para ?? ''}${c.copia ? ` - copia: ${c.copia}` : ''}${c.asunto ? ` - ${c.asunto}` : ''}`,
    );
  }
  for (const e of d.enlaces) {
    ponerEnFoto(
      f,
      `enlace_${e.id}`,
      'Enlace',
      `${e.etiqueta !== '' ? `${e.etiqueta} - ` : ''}${e.url}`,
    );
  }
  return f;
}

/** integrosVentasTabsTitulo('cotizacion'): '' = el genérico "creada" / "modificada". */
export function tituloEvento(cambios: CambioAuditoria[]): string {
  return tituloVentas(cambios, { titulos: TITULOS_ESTADO, femenino: true });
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
  const etiqueta = recortarAuditoria(
    `Cotización ${cotizacion.ref}${titulo !== '' ? `: ${titulo}` : ` ${accion} (${tab})`}`,
    250,
  );
  const detalle = [
    `Cotización ${cotizacion.ref}${cotizacion.refCliente ? ` - ${cotizacion.refCliente}` : ''}`,
    `Pestaña: ${tab}`,
    ...cambios.map(
      (c) =>
        `${c.etiqueta}: ${recortarAuditoria(c.antes === '' ? '(vacío)' : c.antes, 80)} -> ${recortarAuditoria(c.despues === '' ? '(vacío)' : c.despues, 80)}`,
    ),
  ];
  return { etiqueta, nota: detalle.join('\n') };
}
