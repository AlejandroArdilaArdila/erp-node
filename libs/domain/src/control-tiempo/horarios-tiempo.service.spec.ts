import { describe, expect, it } from 'vitest';
import type {
  HorariosTiempoRepositorio,
  JornadaEmpleadoFila,
} from './horarios-tiempo.repositorio.js';
import { HorariosTiempoService } from './horarios-tiempo.service.js';
import type { RegistrosTiempoRepositorio } from './registros-tiempo.repositorio.js';

const fila = (j: Partial<JornadaEmpleadoFila>): JornadaEmpleadoFila => ({
  id: 1,
  nombre: 'Ana',
  login: 'ana',
  rotativo: false,
  configurada: false,
  perfil: null,
  franjas: 0,
  ...j,
});

const servicio = (filas: JornadaEmpleadoFila[], perfiles: boolean) => {
  const pedidos: boolean[] = [];
  const repo = {
    jornadas: (_e: number, con: boolean) => {
      pedidos.push(con);
      return Promise.resolve(filas);
    },
  } as unknown as HorariosTiempoRepositorio;
  const registros = {
    tablaExiste: () => Promise.resolve(perfiles),
  } as unknown as RegistrosTiempoRepositorio;
  return { s: new HorariosTiempoService(repo, registros), pedidos };
};

describe('HorariosTiempoService', () => {
  it('rotativo antes que configurado; franjas, perfil o falta', async () => {
    const { s, pedidos } = servicio(
      [
        fila({ id: 1, rotativo: true, configurada: true, franjas: 3 }),
        fila({ id: 2, configurada: true, franjas: 10 }),
        fila({ id: 3, configurada: true, perfil: 'Oficina' }),
        fila({ id: 4 }),
      ],
      false,
    );
    const r = await s.estado(1);
    expect(r.map((f) => [f.id, f.estado, f.detalle])).toEqual([
      [1, 'rotativo', 'Rotativo: el horario fijo no aplica, se maneja día a día en Turnos'],
      [2, 'configurado', '10 franja(s) propia(s)'],
      [3, 'configurado', 'Perfil: Oficina'],
      [4, 'falta', 'Sin horario configurado'],
    ]);
    // Sin la tabla de perfiles de integrosac no se consulta (el ERP actual fallaba).
    expect(pedidos).toEqual([false]);
  });
});
