/**
 * @erp/dolibarr: compatibilidad con Dolibarr mientras conviva con erp-node.
 * Todo lo que imita un comportamiento de Dolibarr/apipos vive aquí y tiene
 * tests con vectores generados por el PHP real. Se elimina en la fase 6.
 */
export * from './crypt/dolibarr-crypt.js';
export * from './password/verificar-password.js';
export * from './password/hash-password.js';
export * from './permisos/nombres-permisos.js';
export * from './html/escapar-html.js';
export * from './html/concatenar-descripcion.js';
export * from './traducciones/dict-es.js';
export * from './precios/totales-linea.js';
export * from './numeracion/armar-consecutivo.js';
export * from './auditoria/auditoria-ventas.js';
export * from './auditoria/auditoria-facturas.js';
export * from './pdf/integros-pdf.js';
export * from './pdf/logo-empresa.js';
export * from './pdf/tcpdf-lienzo.js';
export * from './vencimiento-pago.js';
