import {
  avisosSolicitud,
  cruceSolicitud,
  errorEstado,
  errorFechas,
  fechasVigentes,
  fechaValida,
  refSolicitud,
  saldoLibro,
} from './libro-vacaciones.js';

// Vectores del PHP real (php -r): str_pad, checkdate y dol_print_date 'day'.
describe('Libro de vacaciones: reglas (nomina_vacaciones_solicitud.class.php)', () => {
  it('referencia SV-00012 y fechas válidas con checkdate', () => {
    expect(refSolicitud(12)).toBe('SV-00012');
    expect(fechaValida('2028-02-29')).toBe(true);
    expect(fechaValida('2027-02-29')).toBe(false);
    expect(fechaValida('2026-12-14 00:00:00')).toBe(false);
    expect(fechaValida(20261214)).toBe(false);
  });

  it('errores de las fechas pedidas (calcularFechas)', () => {
    expect(errorFechas('2026-13-01', 5)).toBe('La fecha de inicio no es válida.');
    expect(errorFechas('2026-12-14', 0)).toBe('Los días a tomar deben ser mayores a cero.');
    expect(errorFechas('2026-12-14', 121)).toBe(
      'No se pueden pedir más de 120 días en una sola solicitud.',
    );
    expect(errorFechas('2026-12-14', 120)).toBeNull();
  });

  it('estado: el mensaje de exigirEstado con la etiqueta', () => {
    expect(errorEstado('aprobada', ['pendiente', 'sugerida'], 'aprobar')).toBe(
      'No se puede aprobar una solicitud en estado "Aprobada".',
    );
    expect(errorEstado('liquidada', ['pendiente', 'sugerida', 'aprobada'], 'cancelar')).toBe(
      'No se puede cancelar una solicitud en estado "Liquidada".',
    );
    expect(errorEstado('sugerida', ['sugerida'], 'aceptar')).toBeNull();
  });

  it('fechas vigentes: las sugeridas mientras está sugerida', () => {
    const s = {
      estado: 'sugerida',
      fechaInicio: '2026-12-14',
      fechaFin: '2026-12-28',
      dias: 10,
      sugeridaInicio: '2027-01-11',
      sugeridaFin: '2027-01-22',
      sugeridaDias: 10,
    };
    expect(fechasVigentes(s)).toEqual({ inicio: '2027-01-11', fin: '2027-01-22', dias: 10 });
    expect(fechasVigentes({ ...s, estado: 'pendiente' })).toEqual({
      inicio: '2026-12-14',
      fin: '2026-12-28',
      dias: 10,
    });
  });

  it('cruce con otra solicitud abierta del mismo empleado', () => {
    const abiertas = [{ estado: 'sugerida', inicio: '2026-12-14', fin: '2026-12-28' }];
    expect(cruceSolicitud(abiertas, '2026-12-28', '2027-01-05')).toBe(
      'Ya hay otra solicitud abierta (Fecha sugerida) del 14/12/2026 al 28/12/2026 que se cruza con estas fechas.',
    );
    expect(cruceSolicitud(abiertas, '2026-12-29', '2027-01-05')).toBeNull();
  });

  it('avisos: anticipadas con max(0, disponibles) y compañeros sin repetir', () => {
    const saldo = saldoLibro(15, 10, 8);
    expect(saldo.disponibles).toBe(-3);
    expect(
      avisosSolicitud(5, saldo, [
        { nombre: 'Luis Gómez', inicio: '', fin: '', estado: 'Pendiente' },
        { nombre: 'Luis Gómez', inicio: '', fin: '', estado: 'Registradas' },
        { nombre: 'Ana Ruiz', inicio: '', fin: '', estado: 'Aprobada' },
      ]),
    ).toEqual([
      'Pide 5 días y tiene 0 disponibles: serían vacaciones anticipadas.',
      'En esas fechas también salen de su centro de costo: Luis Gómez, Ana Ruiz.',
    ]);
    expect(avisosSolicitud(5, saldoLibro(15, 0, 0), [])).toEqual([]);
  });
});
