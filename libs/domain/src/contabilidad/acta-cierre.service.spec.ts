import { BadRequestException, NotFoundException } from '@nestjs/common';
import { leerPrimeraHojaXlsx, leerZip, Reloj } from '@erp/shared';
import { textoPdf } from './acta-cierre-pdf.js';
import { ActaCierreService, revisionGuardada } from './acta-cierre.service.js';

const revision = {
  puede_cerrar: true,
  bloqueantes: [],
  alertas: [
    {
      codigo: 'volteadas_cuenta',
      titulo: 'Cuentas con saldo contrario',
      descripcion: 'd',
      cantidad: 250,
      columnas: { cuenta: 'Cuenta', saldo: 'Saldo' },
      filas: [{ cuenta: '1105', saldo: '-12.5' }],
    },
  ],
};

function crear(opciones: { foto?: number | null; json?: string | null; existe?: boolean } = {}) {
  const gestion = {
    id: 5,
    entidad: 1,
    modo: 'mes',
    desde: '2026-10-01',
    hasta: '2026-10-31',
    alcance: 'grupos',
    grupos: ['ventas'],
    estado: 0,
    motivo: 'Cierre',
    idUsuarioBloqueo: 8,
    idUsuarioReapertura: 9,
    fotoVigente: opciones.foto === undefined ? 40 : opciones.foto,
    verificacion: 1,
  };
  const fila = {
    id: 5,
    modo: 'mes',
    desde: '2026-10-01',
    hasta: '2026-10-31',
    estado: 0,
    motivo: 'Cierre',
    idUsuarioBloqueo: 8,
    fechaBloqueo: '2026-11-08 11:00:00',
    idUsuarioReapertura: 9,
    fechaReapertura: '2026-11-09 15:30:00',
    motivoReapertura: 'Corregir',
    reaperturaVence: null,
    totalDebito: '10',
    totalCredito: '10',
    movimientos: 2,
    documentos: 1,
    huella: 'abc',
  };
  const existe = opciones.existe ?? true;
  const bloqueos = {
    cargar: vi.fn().mockResolvedValue(existe ? gestion : null),
    bloqueos: vi.fn().mockResolvedValue(existe ? [fila] : []),
    bitacora: vi.fn().mockResolvedValue([
      {
        fecha: '2026-11-09 15:30:00',
        accion: 'reapertura',
        idUsuario: 9,
        documento: '',
        detalle: 'r',
      },
      {
        fecha: '2026-11-08 11:00:00',
        accion: 'bloqueo',
        idUsuario: 0,
        documento: '',
        detalle: 'b',
      },
    ]),
    relojBase: vi.fn().mockResolvedValue({ ahora: '', desfase: 18000 }),
  };
  const informes = {
    totalesFoto: vi.fn().mockResolvedValue({
      movimientos: 2,
      documentos: 1,
      debito: '10',
      credito: '10',
      hash: 'abc',
    }),
    saldosActa: vi.fn().mockResolvedValue([
      { cuenta: '1105', nombre: 'Caja', debito: '10', credito: '0', movimientos: 1 },
      { cuenta: '4135', nombre: 'Ventas', debito: '0', credito: '10', movimientos: 1 },
    ]),
    revisionJson: vi
      .fn()
      .mockResolvedValue(
        opciones.json === undefined ? JSON.stringify({ fecha: 'x', revision }) : opciones.json,
      ),
    saldosAnexoCuenta: vi.fn().mockResolvedValue([
      { cuenta: '1105', nombre: 'Caja', anterior: '100.10', debito: '10', credito: '0.05' },
      { cuenta: '4135', nombre: '', anterior: '0', debito: '0', credito: '10' },
    ]),
    saldosAnexoTercero: vi.fn().mockResolvedValue([
      {
        cuenta: '1105',
        nombre: '',
        idTercero: 3,
        nit: '900',
        tercero: '',
        anterior: '1',
        debito: '0',
        credito: '0',
      },
      {
        cuenta: '4135',
        nombre: 'Ventas',
        idTercero: 0,
        nit: '',
        tercero: '',
        anterior: '0',
        debito: '0',
        credito: '10',
      },
    ]),
    nombresCuentaLibro: vi.fn().mockResolvedValue(new Map([['1105', 'Caja general']])),
    consecutivos: vi.fn().mockResolvedValue([
      {
        docType: 'customer_invoice',
        cantidad: 2,
        primero: 'FV1',
        ultimo: 'FV2',
        debito: '10',
        credito: '10',
      },
    ]),
  };
  const reloj = new Reloj();
  vi.spyOn(reloj, 'ahora').mockReturnValue(new Date(2026, 11, 4, 9, 5));
  const servicio = new ActaCierreService(
    informes as never,
    bloqueos as never,
    {
      nombresPorIds: vi.fn().mockResolvedValue(
        new Map([
          [8, { id: 8, login: 'ana', nombre: 'Ana', apellido: 'Gil' }],
          [9, { id: 9, login: 'luis', nombre: null, apellido: null }],
        ]),
      ),
    } as never,
    {
      valores: vi.fn().mockResolvedValue(
        new Map([
          ['MAIN_INFO_SOCIETE_NOM', 'Mercaboy S.A.S.'],
          ['MAIN_INFO_SIREN', '900123456'],
        ]),
      ),
    } as never,
    reloj,
  );
  return { servicio, informes };
}

describe('ActaCierreService', () => {
  it('acta: PDF con el nombre del periodo', async () => {
    const { servicio } = crear();
    const a = await servicio.acta(5);
    expect(a.nombre).toBe('Acta_cierre_2026-10-01_2026-10-31.pdf');
    expect(a.tipo).toBe('application/pdf');
    expect(a.contenido.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('acta: 404 si el bloqueo no existe', async () => {
    await expect(crear({ existe: false }).servicio.acta(5)).rejects.toMatchObject({
      response: {
        error: 'No encontramos ese periodo bloqueado. Actualiza la lista e inténtalo de nuevo.',
      },
    });
    await expect(crear({ existe: false }).servicio.anexo(5)).rejects.toThrow(NotFoundException);
  });

  it('anexo: exige foto', async () => {
    await expect(crear({ foto: null }).servicio.anexo(5)).rejects.toThrow(BadRequestException);
  });

  it('anexo: 4 hojas; saldos con saldo final y total exactos', async () => {
    const { servicio, informes } = crear();
    const a = await servicio.anexo(5);
    expect(a.nombre).toBe('Anexo_acta_cierre_2026-10-01_2026-10-31.xlsx');
    expect(informes.saldosAnexoCuenta).toHaveBeenCalledWith({
      entidad: 1,
      desde: '2026-10-01',
      hasta: '2026-10-31',
      periodo13: false,
      docTypes: ['customer_invoice', 'credit_note_customer'],
      idFoto: 40,
    });
    expect(leerPrimeraHojaXlsx(a.contenido)).toEqual([
      ['Mercaboy S.A.S.', null, null, null, null, null],
      ['Saldos por cuenta auxiliar — octubre de 2026', null, null, null, null, null],
      [null, null, null, null, null, null],
      [
        'Cuenta',
        'Nombre',
        'Saldo anterior',
        'Débitos del periodo',
        'Créditos del periodo',
        'Saldo final',
      ],
      ['1105', 'Caja', 100.1, 10, 0.05, 110.05],
      ['4135', null, 0, 0, 10, -10],
      ['Total', null, 100.1, 10, 10.05, 100.05],
    ]);
    const xml = (n: number) =>
      leerZip(a.contenido)
        .find((e) => e.nombre === `xl/worksheets/sheet${n}.xml`)
        ?.leer()
        .toString() ?? '';
    expect(xml(2)).toContain('Caja general');
    expect(xml(2)).toContain('Tercero #3');
    expect(xml(2)).toContain('Sin tercero');
    expect(xml(3)).toContain('Factura de venta');
    expect(xml(4)).toContain('Cuentas con saldo contrario (250)');
    expect(xml(4)).toContain('Se muestran 1 de 250.');
  });

  it('anexo: sin revisión guardada lo dice', async () => {
    const a = await crear({ json: null }).servicio.anexo(5);
    const xml = leerZip(a.contenido)
      .find((e) => e.nombre === 'xl/worksheets/sheet4.xml')
      ?.leer()
      .toString();
    expect(xml).toContain('Este cierre no tiene revisión guardada');
  });
});

describe('revisionGuardada y textoPdf', () => {
  it('lee la revisión del JSON guardado', () => {
    expect(revisionGuardada(null)).toBeNull();
    expect(revisionGuardada('{')).toBeNull();
    expect(revisionGuardada('{"fecha":"x"}')).toBeNull();
    expect(revisionGuardada(JSON.stringify({ revision }))).toEqual(revision);
  });

  it('cambia lo que Helvetica no puede escribir', () => {
    expect(textoPdf('Ñandú — “ok” … 😀 Ω')).toBe('Ñandú — “ok” … ? ?');
  });
});
