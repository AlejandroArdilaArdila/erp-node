import * as schema from '@erp/database';
import { type LegacyDb, validarConsulta } from '@erp/database';
import { drizzle } from 'drizzle-orm/mysql2';
import { CAMPOS_EDADES, type Corte } from './edades-sql.js';
import { EdadesRepositorio } from './edades.repositorio.js';

/** Cliente mysql2 falso: no se conecta a nada, guarda el SQL y responde según la consulta. */
function crear(responder: (sql: string) => unknown[]) {
  const consultas: Array<{ sql: string; params: unknown }> = [];
  const fn = async (q: { sql: string } | string, params: unknown) => {
    const texto = (typeof q === 'string' ? q : q.sql).replace(/\s+/g, ' ');
    consultas.push({ sql: texto, params });
    return [responder(texto), []];
  };
  const db = drizzle({
    client: { query: fn, execute: fn } as never,
    schema,
    mode: 'default',
  }) as unknown as LegacyDb;
  return { repo: new EdadesRepositorio(db), consultas };
}
const corte: Corte = { corte: '2026-12-05', historico: false, entity: 1 };
const fila = {
  rowid: 50,
  fk_doc: 8,
  fk_soc: 3,
  cuenta: '220505',
  tercero: 'ACME',
  identificacion: '900',
  documento: 'SI0001',
  ref_proveedor: 'FV-77',
  fecha: '2026-10-04',
  fecha_vencida: '2026-11-03',
  dias_mora: 32,
  estado: 'Pago parcial',
  valor: '80.00',
  abono_pago: '20.00',
  valor_vencido: '80.00',
  valor_1_30: '0.00',
  valor_31_60: '80.00',
  valor_61_90: '0.00',
  valor_mas_90: '0.00',
  redondeo: 1,
};

describe('EdadesRepositorio', () => {
  it('por documento: filtros de columnas del asiento antes de agrupar y calculadas después', async () => {
    const { repo, consultas } = crear((s) =>
      s.startsWith('SELECT COUNT(*)')
        ? [
            {
              cnt: 1,
              valor: '80.00',
              valor1a30: '0.00',
              valor31a60: '80.00',
              valor61a90: '0.00',
              valorMas90: '0.00',
            },
          ]
        : [fila],
    );
    const consulta = validarConsulta(CAMPOS_EDADES, {
      filtros: [
        { campo: 'tercero', operador: 'contiene', valores: ['ac'] },
        { campo: 'diasMora', operador: 'mayor', valores: [30] },
        { campo: 'estado', operador: 'igual', valores: ['Pago parcial'] },
      ],
    });
    const r = await repo.porDocumento('proveedores', corte, consulta, 3);
    expect(r.total).toBe(1);
    expect(r.totales.valor31a60).toBe('80.00');
    expect(r.filas[0]).toEqual({
      idAsiento: 50,
      idDocumento: 8,
      idTercero: 3,
      cuenta: '220505',
      tercero: 'ACME',
      identificacion: '900',
      documento: 'SI0001',
      refProveedor: 'FV-77',
      fecha: '2026-10-04',
      fechaVencimiento: '2026-11-03',
      diasMora: 32,
      valor: '80.00',
      abono: '20.00',
      valorVencido: '80.00',
      valor1a30: '0.00',
      valor31a60: '80.00',
      valor61a90: '0.00',
      valorMas90: '0.00',
      estado: 'Pago parcial',
      posibleRedondeo: true,
    });
    const listado = consultas.find((c) => c.sql.includes('LIMIT'))!.sql;
    const [interna, externa] = listado.split('GROUP BY bk.fk_doc, bk.doc_type');
    expect(interna).toContain('(s.nom LIKE ?)');
    expect(interna).toContain('AND fa.fk_soc = ?');
    expect(externa).toContain('(d.dias_mora > ?)');
    expect(externa).toContain('(d.estado = ?)');
    expect(listado).toContain('ORDER BY d.dias_mora DESC, d.rowid ASC');
    expect(listado).toContain('(d.abono_pago <> 0 AND ABS(d.valor) <= ?) AS redondeo');
  });

  it('por documento de clientes: orden por defecto mora desc, ref asc; sin refProveedor', async () => {
    const { repo, consultas } = crear((s) =>
      s.startsWith('SELECT COUNT(*)') ? [{ cnt: 1 }] : [fila],
    );
    const r = await repo.porDocumento('clientes', corte, validarConsulta(CAMPOS_EDADES, {}));
    expect(r.filas[0]).not.toHaveProperty('refProveedor');
    expect(r.totales).toEqual({
      valor: '0.00',
      valor1a30: '0.00',
      valor31a60: '0.00',
      valor61a90: '0.00',
      valorMas90: '0.00',
    });
    expect(consultas.find((c) => c.sql.includes('LIMIT'))!.sql).toContain(
      'ORDER BY d.dias_mora DESC, d.ref_doc ASC, d.rowid ASC',
    );
  });

  it('pagos del tercero: Corrige Dolibarr, el encabezado del recibo con EXISTS (no repite pagos)', async () => {
    const { repo, consultas } = crear((s) =>
      s.includes('information_schema')
        ? [{ columna: 'fk_paiement' }]
        : [
            {
              fecha_pago: '2026-12-02',
              pago: 'PAY1',
              fk_doc: 4,
              documento: 'F1',
              dias_desde_factura: 3,
              dias_vs_vencimiento: -2,
              valor: '10.00',
              origen: 'Recibo de caja',
              tipo_doc: 2,
            },
          ],
    );
    const [p] = await repo.pagosTercero('clientes', corte, 7);
    expect(p).toMatchObject({ idDocumento: 4, esNota: true, diasVsVencimiento: null });
    const s = consultas.at(-1)!.sql;
    expect(s).toContain('EXISTS (SELECT 1 FROM llx_integros_recibo_caja rcl');
    expect(s).not.toContain('LEFT JOIN llx_integros_recibo_caja');
    expect(s).toContain("tipo_paiement = 'customer'");
    expect(s).toContain('ORDER BY p.datep DESC, p.rowid DESC, pf.rowid DESC LIMIT 1000');
  });
});
