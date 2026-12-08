import { AccesoTercerosService } from '@erp/domain/terceros';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { FacturasWebService, PagosFacturasService } from '@erp/domain/facturacion';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const VE_TODOS = { comercial: () => null, puedeVer: async () => true };

const LECTOR = 'l'.repeat(64);
const SIN = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['facture.lire'],
  6: ['societe.lire'],
  7: ['facture.lire', 'facture.paiement'],
};
const PAGADOR = 'p'.repeat(64);
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === LECTOR
      ? { usuario: usuario(5), idToken: 1 }
      : t === SIN
        ? { usuario: usuario(6), idToken: 2 }
        : t === PAGADOR
          ? { usuario: usuario(7), idToken: 3 }
          : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const facturas = {
  consultar: vi.fn(async () => ({ filas: [], total: 0 })),
  resumen: vi.fn(async () => ({ documentos: 4 })),
  ficha: vi.fn(async () => ({ id: 9, ref: 'MBOY1' })),
  pdf: vi.fn(async () => ({ nombre: 'MBOY1.pdf', contenido: Buffer.from('%PDF-1.4') })),
  listarDocumentos: vi.fn(async () => ({ documentos: [], editable: false })),
  abrirDocumento: vi.fn(),
  eventos: vi.fn(async () => ({ total: 0, eventos: [] })),
};

const pagos = {
  opciones: vi.fn(async () => ({ facturas: [] })),
  registrar: vi.fn(async () => ({ idPago: 1, refPago: 'PAY2612-0011' })),
};

describe('Facturas de venta web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        // Ve todos los terceros (la restricción por comercial se prueba en acceso-comercial).
        [AccesoTercerosService, VE_TODOS],
        [SesionWebService, sesiones],
        [FacturasWebService, facturas],
        [PagosFacturasService, pagos],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin facture.lire → 403; con él, listado, ficha, PDF y pestañas', async () => {
    await con(http().post('/api/web/facturas/consulta'), SIN).send({}).expect(403);
    await con(http().get('/api/web/facturas/9'), SIN).expect(403);
    await con(http().post('/api/web/facturas/consulta'), LECTOR).send({ cantidad: 5 }).expect(200);
    await con(http().post('/api/web/facturas/consulta/resumen'), SIN).send({}).expect(403);
    await con(http().post('/api/web/facturas/consulta/resumen'), LECTOR)
      .send({ cantidad: 5 })
      .expect(200, { documentos: 4 });
    // Las columnas del listado dependen de los permisos: el servicio recibe al usuario y su verificador.
    expect(facturas.consultar).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5, entity: 1 }),
      { cantidad: 5 },
      expect.any(Function),
    );
    await con(http().get('/api/web/facturas/9'), LECTOR).expect(200, { id: 9, ref: 'MBOY1' });
    await con(http().get('/api/web/facturas/abc'), LECTOR).expect(400);
    const pdf = await con(http().get('/api/web/facturas/9/pdf'), LECTOR).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    await con(http().get('/api/web/facturas/9/documentos'), LECTOR).expect(200);
    await con(http().get('/api/web/facturas/9/eventos?desde=0'), LECTOR).expect(200);
    expect(facturas.eventos).toHaveBeenCalledWith(
      expect.anything(),
      9,
      { desde: '0' },
      expect.any(Function),
    );
  });

  it('pagos: el servicio recibe si la sesión tiene facture.paiement', async () => {
    await con(http().get('/api/web/facturas/pagos/opciones?tercero=2'), LECTOR).expect(200);
    expect(pagos.opciones).toHaveBeenCalledWith(expect.anything(), 2);
    await con(http().post('/api/web/facturas/pagos'), LECTOR).send({ a: 1 }).expect(201);
    expect(pagos.registrar).toHaveBeenLastCalledWith(expect.anything(), { a: 1 }, false);
    await con(http().post('/api/web/facturas/pagos'), PAGADOR).send({ a: 2 }).expect(201);
    expect(pagos.registrar).toHaveBeenLastCalledWith(expect.anything(), { a: 2 }, true);
  });
});
