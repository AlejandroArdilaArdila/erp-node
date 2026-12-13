import { botonesSolicitud } from './accion-solicitud';
import type { SolicitudVacaciones } from './libro-vacaciones-api';

const s = (estado: SolicitudVacaciones['estado']) => ({ estado }) as SolicitudVacaciones;
const modos = (estado: SolicitudVacaciones['estado'], propia: boolean, puede: boolean) =>
  botonesSolicitud(s(estado), propia, puede).map((b) => b.modo);

describe('Libro de vacaciones: botones de cada solicitud', () => {
  it('el empleado: cambiar y cancelar la pendiente; aceptar o proponer otra si le sugirieron', () => {
    expect(modos('pendiente', true, false)).toEqual(['proponer', 'cancelar', 'historial']);
    expect(modos('sugerida', true, false)).toEqual(['aceptar', 'proponer', 'cancelar', 'historial']);
    expect(modos('aprobada', true, false)).toEqual(['cancelar', 'historial']);
    expect(modos('liquidada', true, false)).toEqual(['historial']);
  });

  it('quien aprueba: aprobar, sugerir (o cambiar la sugerencia) y rechazar', () => {
    expect(modos('pendiente', false, true)).toEqual([
      'aprobar',
      'sugerir',
      'rechazar',
      'cancelar',
      'historial',
    ]);
    const sugerida = botonesSolicitud(s('sugerida'), false, true);
    expect(sugerida.map((b) => b.modo)).toEqual([
      'aprobar',
      'sugerir',
      'rechazar',
      'cancelar',
      'historial',
    ]);
    expect(sugerida[1]!.texto).toBe('Cambiar la sugerencia');
    expect(modos('aprobada', false, true)).toEqual(['sugerir', 'rechazar', 'cancelar', 'historial']);
    expect(modos('rechazada', false, true)).toEqual(['historial']);
  });
});
