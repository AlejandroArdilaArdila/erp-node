import type { CarpetaDocumentos } from '@erp/domain/documentos';

/**
 * Carpeta de documentos de una factura de proveedor:
 * `documents/fournisseur/facture/<id%10>/<(id/10)%10>/<ref>`, como
 * get_exdir($id, 2, 0, 0, $object, 'invoice_supplier') de Dolibarr.
 */
export function carpetaFacturaProveedor(id: number, ref: string): CarpetaDocumentos {
  return {
    modulo: `fournisseur/facture/${id % 10}/${Math.floor(id / 10) % 10}`,
    id,
    subcarpeta: ref,
    tipoObjeto: 'invoice_supplier',
  };
}
