import { ConflictException } from '@nestjs/common';
import { OrdenesCompraPdfService } from './ordenes-compra-pdf.service.js';

const USUARIO = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const TODOS = () => true;

function crear(extra: Record<string, unknown> = {}, ficha: Record<string, unknown> = {}) {
  const ordenes = {
    ficha: vi.fn().mockResolvedValue({
      ref: '(PROV2)',
      estadoDolibarr: 0,
      fecha: null,
      entrega: '2026-12-20',
      refProveedor: null,
      tercero: 'Compensar',
      documento: '860',
      lineas: [],
      total: '0.00',
      proyectoRef: 'PJ1',
      proyecto: 'Sede',
      notaPublica: null,
      descuentoGlobal: null,
      ...ficha,
    }),
  };
  const repositorio = {
    datosPdf: vi.fn().mockResolvedValue({
      codigoCondicion: '30D',
      condicion: '30 days',
      condicionDocumento: 'Due in 30 days',
      codigoModo: 'DAV',
      modo: 'Daviplata',
      creada: '2026-12-01',
      banco: 'Davivienda',
      numeroCuenta: '110',
      moneda: 'COP',
      ...extra,
    }),
  };
  const valores = new Map([
    ['MAIN_INFO_SOCIETE_NOM', 'JOSE MARIA S.A.S.'],
    ['MAIN_INFO_SOCIETE_COUNTRY', '70:CO:Colombia'],
    ['MAIN_MONNAIE', 'COP'],
    ['COMMANDE_DRAFT_WATERMARK', 'BORRADOR'],
  ]);
  const servicio = new OrdenesCompraPdfService(
    ordenes as never,
    repositorio as never,
    { valores: vi.fn().mockResolvedValue(valores) } as never,
    { dolibarrDocumentsRoot: '' } as never,
  );
  return servicio;
}

describe('OrdenesCompraPdfService', () => {
  it('traduce la condición como Dolibarr; el modo sin traducción usa su nombre; fecha de creación si no se ha pedido', async () => {
    const { datos, opciones } = await crear().datos(USUARIO, 2, TODOS);
    expect(datos).toMatchObject({
      fecha: '2026-12-01',
      entrega: '2026-12-20',
      condicionPago: '30 dias',
      metodoPago: 'Daviplata',
      proyecto: 'PJ1 - Sede',
      cuentaBancaria: 'Davivienda No. 110',
      empresa: { nombre: 'JOSE MARIA S.A.S.', pais: 'Colombia' },
      moneda: 'COP',
    });
    expect(opciones).toEqual({ papel: 'A4', logo: null, marcaAgua: 'BORRADOR' });
    const r = await crear().pdf(USUARIO, 2, TODOS);
    expect(r.nombre).toBe('(PROV2).pdf');
    expect(r.contenido.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('orden en otra moneda: 409 (se genera en Dolibarr)', async () => {
    await expect(crear({ moneda: 'USD' }).pdf(USUARIO, 2, TODOS)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
