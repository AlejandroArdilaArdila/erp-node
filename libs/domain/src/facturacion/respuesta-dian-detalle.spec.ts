import { describe, expect, it } from 'vitest';
import { detalleRespuestaDian } from './respuesta-dian-detalle.js';

/** Respuesta de SendBillSync como la devuelve la DIAN (simulada, con los nombres reales). */
const ACEPTADA = `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>
<SendBillSyncResponse xmlns="http://wcf.dian.colombia"><SendBillSyncResult
 xmlns:b="http://schemas.datacontract.org/2004/07/DianResponse" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
<b:ErrorMessage xmlns:c="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
<c:string>Regla: FAJ44b, Notificación: Nit o Documento de Identificación informado No está habilitado como Facturador Electrónico</c:string>
</b:ErrorMessage><b:IsValid>true</b:IsValid><b:StatusCode>00</b:StatusCode>
<b:StatusDescription>Procesado Correctamente.</b:StatusDescription>
<b:StatusMessage>La Factura electrónica MBOY100009, ha sido autorizada.</b:StatusMessage>
<b:XmlBase64Bytes>PD94bWw=</b:XmlBase64Bytes><b:XmlBytes i:nil="true"/>
<b:XmlDocumentKey>36121368becb600dc1ecc5bd96e0250be0da300f</b:XmlDocumentKey>
<b:XmlFileName>fv09999999990002600000009</b:XmlFileName>
</SendBillSyncResult></SendBillSyncResponse></s:Body></s:Envelope>`;

describe('detalleRespuestaDian', () => {
  it('lee la respuesta aceptada con sus notificaciones', () => {
    const d = detalleRespuestaDian(ACEPTADA);
    expect(d).toMatchObject({
      valido: true,
      codigo: '00',
      descripcion: 'Procesado Correctamente.',
      mensaje: 'La Factura electrónica MBOY100009, ha sido autorizada.',
      clave: '36121368becb600dc1ecc5bd96e0250be0da300f',
      archivo: 'fv09999999990002600000009',
      esXml: true,
    });
    expect(d.errores).toEqual([
      'Regla: FAJ44b, Notificación: Nit o Documento de Identificación informado No está habilitado como Facturador Electrónico',
    ]);
  });

  it('lee un rechazo con varias reglas y el XML escapado', () => {
    const escapado = `{"x":"&lt;b:IsValid&gt;false&lt;/b:IsValid&gt;&lt;b:StatusCode&gt;99&lt;/b:StatusCode&gt;&lt;b:ErrorMessage&gt;&lt;c:string&gt;Regla: FAD06, Rechazo: CUFE no coincide&lt;/c:string&gt;&lt;c:string&gt;Regla: 90, Rechazo: Documento procesado anteriormente.&lt;/c:string&gt;&lt;/b:ErrorMessage&gt;"}`;
    const d = detalleRespuestaDian(escapado);
    expect(d.valido).toBe(false);
    expect(d.codigo).toBe('99');
    expect(d.errores).toEqual([
      'Regla: FAD06, Rechazo: CUFE no coincide',
      'Regla: 90, Rechazo: Documento procesado anteriormente.',
    ]);
  });

  it('un mensaje del facturador sin respuesta de la DIAN queda como mensaje', () => {
    const d = detalleRespuestaDian(' Sin conexión con la DIAN ');
    expect(d).toEqual({
      valido: null,
      codigo: null,
      descripcion: null,
      mensaje: 'Sin conexión con la DIAN',
      clave: null,
      archivo: null,
      errores: [],
      esXml: false,
    });
  });
});
