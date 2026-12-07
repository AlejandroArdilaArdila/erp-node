/**
 * Auditoría de la factura de proveedor como la de integros (custom/integros/lib/factura_tabs_cambios.lib.php
 * + auditoria_tabs.lib.php): una foto de la factura antes y otra después, y los cambios en un evento
 * de la agenda ("Factura de proveedor REF creada / modificada (Factura)") con su fila en
 * llx_integros_auditoria_cambios. La foto es común con la factura de cliente (@erp/dolibarr).
 */

import {
  type CambioAuditoria,
  type DatosFotoFactura,
  type DefinicionExtra,
  diferenciasAuditoria,
  type FotoAuditoria,
  fotoFacturaAuditoria,
  recortarAuditoria,
  tituloEventoFactura,
} from '@erp/dolibarr';

export type { CambioAuditoria, DatosFotoFactura, DefinicionExtra, FilaExtra } from '@erp/dolibarr';
export { dineroAuditoria, fechaAuditoria, numeroAuditoria, textoAuditoria } from '@erp/dolibarr';

export type FotoFactura = FotoAuditoria;

/** integrosFacturaTabsFoto('proveedor'): la foto de la ficha (vacía si la factura no existe). */
export const fotoFactura = (
  d: DatosFotoFactura | null,
  extras: { cabecera: DefinicionExtra[]; linea: DefinicionExtra[] },
): FotoFactura => fotoFacturaAuditoria(d, extras, 'proveedor');

/** integrosAuditoriaDiff: los campos que cambiaron, en el orden de las fotos. */
export const diferencias = diferenciasAuditoria;

/** integrosFacturaTabsTituloEvento: '' = el genérico "creada" / "modificada". */
export const tituloEvento = tituloEventoFactura;

/**
 * integrosAuditoriaTabsEvento para la factura de proveedor (pestaña "Factura"): título y nota del
 * evento que lleva los cambios.
 */
export function textoEventoAuditoria(
  factura: { ref: string; refProveedor: string | null },
  cambios: CambioAuditoria[],
  nueva: boolean,
): { etiqueta: string; nota: string } {
  const titulo = tituloEventoFactura(cambios);
  const accion = nueva ? 'creada' : 'modificada';
  const etiqueta = recortarAuditoria(
    `Factura de proveedor ${factura.ref}${titulo !== '' ? `: ${titulo}` : ` ${accion} (Factura)`}`,
    250,
  );
  const detalle = [
    `Factura de proveedor ${factura.ref}${factura.refProveedor ? ` - ${factura.refProveedor}` : ''}`,
    'Pestaña: Factura',
    ...cambios.map(
      (c) =>
        `${c.etiqueta}: ${recortarAuditoria(c.antes === '' ? '(vacío)' : c.antes, 80)} -> ${recortarAuditoria(c.despues === '' ? '(vacío)' : c.despues, 80)}`,
    ),
  ];
  return { etiqueta, nota: detalle.join('\n') };
}
