import { describe, expect, it } from 'vitest';
import {
  constanciaEnvio,
  interpretarRespuestaDian,
  logAAprobar,
  TABLA_CUENTA_COBRO,
  tipoDocumento,
} from './envio-dian-respuesta.js';

const POS = 'llx_facturacione_config_factura_pos_transaccion_dian';
const CUFE = 'AB'.repeat(48);
const xmlKey = (k: string) => `<b:XmlDocumentKey>${k}</b:XmlDocumentKey>`;

describe('tipoDocumento (obtenerFacturas)', () => {
  it('mapea type_code a número y endpoint; cuentas de cobro siempre dss', () => {
    expect(tipoDocumento(POS, 'fv')).toEqual({ numero: 1, endpoint: 'enviofactura' });
    expect(tipoDocumento(POS, 'nc')).toEqual({ numero: 2, endpoint: 'envioNCF' });
    expect(tipoDocumento(POS, 'ds')).toEqual({ numero: 3, endpoint: 'enviofacturapos' });
    expect(tipoDocumento(POS, 'ncs')).toEqual({ numero: 4, endpoint: 'envioNCF_POS' });
    expect(tipoDocumento(TABLA_CUENTA_COBRO, 'fv')).toEqual({
      numero: 6,
      endpoint: 'enviofacturaDs',
    });
  });

  it('regresión: type_code desconocido ya no se envía a la raíz del facturador', () => {
    expect(tipoDocumento(POS, 'xx')).toBeNull();
    expect(tipoDocumento(POS, null)).toBeNull();
  });
});

describe('interpretarRespuestaDian (rama HTTP 200 de enviarFactura)', () => {
  it('aceptado: estado 1, CUFE en minúsculas, borra logs de error y log aprobado', () => {
    const r = interpretarRespuestaDian(
      {
        status: 1,
        message: 'Procesado',
        responseDian: 'ok',
        responseDianLog: `<x>${xmlKey(CUFE)}</x>`,
        statusCode: '00',
        statusDescription: 'Procesado Correctamente.',
        fileNameXml: 'fv1.xml',
        fileNameAd: 'ad1.xml',
        invoiceDian: '<Invoice/>',
      },
      POS,
      3,
    );
    expect(r).toMatchObject({
      status: 1,
      resultado: 'Aceptado',
      mensaje: 'Procesado',
      borrarLogsDeError: true,
      procesadoAntes: false,
      logEstado: 1,
      logTexto: `<x>${xmlKey(CUFE)}</x>`,
    });
    expect(r.actualizacion).toEqual({
      estado: 1,
      responseDian: 'ok',
      estadoDescripcion: '00',
      estadoMensaje: 'Procesado Correctamente.',
      fileName: 'fv1.xml',
      requestDian: '<Invoice/>',
      adFileName: 'ad1.xml',
      clave: { campo: 'cufe', valor: CUFE.toLowerCase() },
    });
  });

  it('status "1" (texto) también es aceptado, como el == de PHP', () => {
    expect(interpretarRespuestaDian({ status: '1' }, POS, 1).resultado).toBe('Aceptado');
    expect(interpretarRespuestaDian({ status: true }, POS, 1).resultado).toBe('Aceptado');
    expect(interpretarRespuestaDian({ status: 'si' }, POS, 1).resultado).toBe('Rechazado');
  });

  it('notas crédito (2 y 4) guardan el código en cude; cuentas de cobro no guardan clave', () => {
    const res = { status: 1, responseDianLog: xmlKey(CUFE) };
    expect(interpretarRespuestaDian(res, POS, 4).actualizacion.clave?.campo).toBe('cude');
    expect(interpretarRespuestaDian(res, POS, 2).actualizacion.clave?.campo).toBe('cude');
    expect(interpretarRespuestaDian(res, TABLA_CUENTA_COBRO, 6).actualizacion.clave).toBeNull();
  });

  it('regla 90: procesado anteriormente → estado 1 pero log en 0, sin clave', () => {
    const r = interpretarRespuestaDian(
      {
        status: 0,
        message: 'Rechazo',
        responseDian: 'Regla: 90, Documento PROCESADO ANTERIORMENTE.',
      },
      POS,
      3,
    );
    expect(r).toMatchObject({
      status: 1,
      resultado: 'Procesado anteriormente',
      procesadoAntes: true,
      logEstado: 0,
      borrarLogsDeError: false,
    });
    expect(r.actualizacion.estado).toBe(1);
    expect(r.actualizacion.clave).toBeNull();
    expect(r.actualizacion.adFileName).toBeNull();
  });

  it('código 98 / "intente más tarde": queda pendiente (-1)', () => {
    for (const res of [
      { status: 0, statusCode: 98 },
      { status: 0, message: 'Por favor intente mas tarde' },
      { status: 0, responseDian: '<a:StatusCode>98</a:StatusCode>' },
    ]) {
      const r = interpretarRespuestaDian(res, POS, 1);
      expect(r.resultado).toBe('En proceso (se reintenta)');
      expect(r.actualizacion.estado).toBe(-1);
      expect(r.status).toBe(0);
    }
  });

  it('rechazado: estado 0 con el mensaje; el log usa el mensaje si no hay responseDianLog', () => {
    const r = interpretarRespuestaDian({ status: 0, message: 'Regla FAD06 rechazo' }, POS, 1);
    expect(r).toMatchObject({
      status: 0,
      resultado: 'Rechazado',
      logTexto: 'Regla FAD06 rechazo',
      logEstado: 0,
    });
    expect(r.actualizacion.estado).toBe(0);
  });

  it('regresión: recorta los campos al largo de la columna', () => {
    const r = interpretarRespuestaDian(
      { status: 0, statusDescription: 'á'.repeat(200), fileNameXml: 'x'.repeat(150) },
      POS,
      1,
    );
    expect(Array.from(r.actualizacion.estadoMensaje)).toHaveLength(130);
    expect(r.actualizacion.fileName).toHaveLength(100);
  });
});

describe('logAAprobar (integrosAprobarLogProcesadoAnterior)', () => {
  const regla90 = (k: string) => `Documento procesado anteriormente ${xmlKey(k)}`;
  const K2 = 'cd'.repeat(48);

  it('aprueba el último envío con XmlDocumentKey anterior a la regla 90', () => {
    expect(
      logAAprobar([
        { rowid: 9, logTxt: 'posterior sin interés' },
        { rowid: 8, logTxt: regla90(K2) },
        { rowid: 7, logTxt: 'error de conexión' },
        { rowid: 6, logTxt: `rechazo ${xmlKey(CUFE)}` },
        { rowid: 5, logTxt: `otro ${xmlKey(K2)}` },
      ]),
    ).toEqual({ rowid: 6, cufe: CUFE });
  });

  it('sin envío previo con clave: el CUFE del propio rechazo', () => {
    expect(
      logAAprobar([
        { rowid: 3, logTxt: regla90(K2) },
        { rowid: 2, logTxt: 'sin clave' },
      ]),
    ).toEqual({
      rowid: 3,
      cufe: K2,
    });
  });

  it('sin regla 90 o sin clave: nada', () => {
    expect(logAAprobar([{ rowid: 1, logTxt: xmlKey(CUFE) }])).toBeNull();
    expect(logAAprobar([{ rowid: 1, logTxt: 'procesado anteriormente' }])).toBeNull();
  });
});

describe('constanciaEnvio (integrosDianConstanciaEnvio)', () => {
  it('"Resultado · Origen · Documento · Mensaje" sin etiquetas HTML', () => {
    const c = constanciaEnvio(POS, 15, 'MBOY100', 'Rechazado', ' <b>Regla</b> 90 ');
    expect(c).toMatchObject({ modulo: 'dian_facturas', elementtype: 'invoice', fkElemento: 15 });
    expect(c?.cambios[0]).toEqual({
      campo: 'envio_dian',
      etiqueta: 'Envío a la DIAN',
      antes: '',
      despues: 'Rechazado · Lote automático (erp-node) · MBOY100 · Regla 90',
    });
  });

  it('documento soporte va a facturas de proveedor; sin factura no hay constancia', () => {
    expect(constanciaEnvio(TABLA_CUENTA_COBRO, 3, null, 'Aceptado', '')).toMatchObject({
      modulo: 'facturas_proveedor',
      elementtype: 'invoice_supplier',
      card: '/fourn/facture/card.php#dian',
    });
    expect(constanciaEnvio(POS, 0, null, 'Aceptado', '')).toBeNull();
  });
});
