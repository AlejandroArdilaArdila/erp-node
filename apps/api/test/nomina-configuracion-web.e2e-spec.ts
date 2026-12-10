import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import {
  NominaAjustesService,
  NominaConfiguracionService,
  NominaValoresAnualesService,
} from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const NOMINA = 'n'.repeat(64);
const LECTOR = 'l'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: id === 1, entity: 1 });
const PERMISOS: Record<number, string[]> = { 5: ['nomina.empleados.write'], 6: ['user.user.lire'] };
const TOKENS: Record<string, number> = { [NOMINA]: 5, [LECTOR]: 6 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const configuracion = {
  empleados: vi.fn(async () => ({ filas: [], total: 0, cuentasEmpresa: [] })),
  actualizarCuentaEmpresa: vi.fn(async () => ({ ok: true })),
  cuentasEmpleado: vi.fn(async () => ({ cuentaPago: { origen: 'predeterminada' }, cuentas: [] })),
  elegirCuentaPredeterminada: vi.fn(async () => ({
    cuentaPago: { origen: 'predeterminada', idCuenta: 11 },
    cuentas: [],
  })),
  bonos: vi.fn(async () => ({ asignados: [], catalogo: [] })),
  guardarBonos: vi.fn(async () => ({ asignados: [], catalogo: [] })),
  deducciones: vi.fn(async () => ({ asignadas: [], catalogo: [] })),
  guardarDeducciones: vi.fn(async () => ({ asignadas: [], catalogo: [] })),
  seguridadSocial: vi.fn(async () => ({ filas: [], total: 0, roles: [] })),
  asignarTercero: vi.fn(async () => ({ ok: true })),
  cuentasSeguridadSocial: vi.fn(async () => ({ ok: true })),
  conceptos: vi.fn(async () => ({ filas: [], total: 0, roles: [] })),
  cuentasConcepto: vi.fn(async () => ({ ok: true })),
  buscarTerceros: vi.fn(async () => [{ id: 3, nombre: 'EPS Sura' }]),
  buscarCuentas: vi.fn(async () => [{ cuenta: '5105', label: 'Gastos de personal' }]),
};
const ajustes = {
  pantalla: vi.fn(async () => ({ secciones: {} })),
  guardar: vi.fn(async () => ({ secciones: {} })),
};
const valores = {
  listar: vi.fn(async () => []),
  crear: vi.fn(async () => []),
  modificar: vi.fn(async () => []),
  cambiarActivo: vi.fn(async () => []),
  eliminar: vi.fn(async () => []),
};

describe('Configuración de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [NominaConfiguracionService, configuracion],
        [NominaAjustesService, ajustes],
        [NominaValoresAnualesService, valores],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const quien = expect.objectContaining({ id: 5 });

  it('sin sesión 401; sin la cabecera x-erp-web en escrituras 403', async () => {
    await http()
      .post('/api/web/nomina/configuracion/empleados/consulta')
      .set('x-erp-web', '1')
      .send({})
      .expect(401);
    await http().get('/api/web/nomina/ajustes').expect(401);
    await http().get('/api/web/nomina/valores-anuales').expect(401);
    await http()
      .put('/api/web/nomina/configuracion/empleados/3/cuenta-empresa')
      .set('Cookie', `erp_sesion=${NOMINA}`)
      .send({ idCuentaEmpresa: 2 })
      .expect(403);
    await http()
      .put('/api/web/nomina/configuracion/empleados/3/cuenta-predeterminada')
      .set('Cookie', `erp_sesion=${NOMINA}`)
      .send({ idCuenta: 11 })
      .expect(403);
  });

  it('la configuración exige nomina.empleados.write', async () => {
    await con(http().post('/api/web/nomina/configuracion/empleados/consulta'), LECTOR)
      .send({})
      .expect(403);
    await con(http().put('/api/web/nomina/configuracion/empleados/3/deducciones'), LECTOR)
      .send({})
      .expect(403);
    await con(http().get('/api/web/nomina/configuracion/terceros?q=sura'), LECTOR).expect(403);
    await con(http().get('/api/web/nomina/configuracion/empleados/3/cuentas'), LECTOR).expect(403);
    await con(http().put('/api/web/nomina/configuracion/empleados/3/cuenta-predeterminada'), LECTOR)
      .send({ idCuenta: 11 })
      .expect(403);
    expect(configuracion.empleados).not.toHaveBeenCalled();
    expect(configuracion.elegirCuentaPredeterminada).not.toHaveBeenCalled();
    expect(configuracion.guardarDeducciones).not.toHaveBeenCalled();
  });

  it('empleados, bonos y deducciones', async () => {
    await con(http().post('/api/web/nomina/configuracion/empleados/consulta'), NOMINA)
      .send({ desde: 0, cantidad: 50 })
      .expect(200);
    expect(configuracion.empleados).toHaveBeenCalledWith({ desde: 0, cantidad: 50 });
    await con(http().put('/api/web/nomina/configuracion/empleados/135/cuenta-empresa'), NOMINA)
      .send({ idCuentaEmpresa: 2 })
      .expect(200, { ok: true });
    expect(configuracion.actualizarCuentaEmpresa).toHaveBeenCalledWith(quien, 135, {
      idCuentaEmpresa: 2,
    });
    // La ruta vieja con número y tipo de cuenta ya no existe (fuente única: RRHH y Banco).
    await con(http().put('/api/web/nomina/configuracion/empleados/135/banco'), NOMINA)
      .send({ idBanco: 2, numeroCuenta: '1' })
      .expect(404);
    await con(http().get('/api/web/nomina/configuracion/empleados/135/bonos'), NOMINA).expect(200);
    expect(configuracion.bonos).toHaveBeenCalledWith(135);
    const bonos = { bonos: [{ idConcepto: 2, valor: '150000' }], eliminados: [7] };
    await con(http().put('/api/web/nomina/configuracion/empleados/135/bonos'), NOMINA)
      .send(bonos)
      .expect(200);
    expect(configuracion.guardarBonos).toHaveBeenCalledWith(quien, 135, bonos);
    await con(http().get('/api/web/nomina/configuracion/empleados/112/deducciones'), NOMINA).expect(
      200,
    );
    await con(http().put('/api/web/nomina/configuracion/empleados/112/deducciones'), NOMINA)
      .send({ eliminados: [3] })
      .expect(200);
    expect(configuracion.guardarDeducciones).toHaveBeenCalledWith(quien, 112, { eliminados: [3] });
    await con(http().get('/api/web/nomina/configuracion/empleados/x/bonos'), NOMINA).expect(400);
  });

  it('cuenta de pago: ver las cuentas de RRHH y Banco y elegir la predeterminada', async () => {
    await con(http().get('/api/web/nomina/configuracion/empleados/135/cuentas'), NOMINA).expect(
      200,
      {
        cuentaPago: { origen: 'predeterminada' },
        cuentas: [],
      },
    );
    expect(configuracion.cuentasEmpleado).toHaveBeenCalledWith(135);
    await con(
      http().put('/api/web/nomina/configuracion/empleados/135/cuenta-predeterminada'),
      NOMINA,
    )
      .send({ idCuenta: 11 })
      .expect(200);
    expect(configuracion.elegirCuentaPredeterminada).toHaveBeenCalledWith(quien, 135, {
      idCuenta: 11,
    });
    await con(http().get('/api/web/nomina/configuracion/empleados/x/cuentas'), NOMINA).expect(400);
  });

  it('seguridad social, conceptos y combos', async () => {
    await con(http().post('/api/web/nomina/configuracion/seguridad-social/consulta'), NOMINA)
      .send({})
      .expect(200, { filas: [], total: 0, roles: [] });
    await con(http().put('/api/web/nomina/configuracion/seguridad-social/40/tercero'), NOMINA)
      .send({ idTercero: 3 })
      .expect(200);
    expect(configuracion.asignarTercero).toHaveBeenCalledWith(quien, 40, { idTercero: 3 });
    await con(http().put('/api/web/nomina/configuracion/seguridad-social/45/roles/2'), NOMINA)
      .send({ cuentaCredito: '510503' })
      .expect(200);
    expect(configuracion.cuentasSeguridadSocial).toHaveBeenCalledWith(quien, 45, 2, {
      cuentaCredito: '510503',
    });
    await con(http().post('/api/web/nomina/configuracion/conceptos/consulta'), NOMINA)
      .send({})
      .expect(200);
    await con(http().put('/api/web/nomina/configuracion/conceptos/3/roles/2'), NOMINA)
      .send({ cuentaDebito100: '510506' })
      .expect(200);
    expect(configuracion.cuentasConcepto).toHaveBeenCalledWith(quien, 3, 2, {
      cuentaDebito100: '510506',
    });
    await con(http().get('/api/web/nomina/configuracion/terceros?q=sura'), NOMINA).expect(200, [
      { id: 3, nombre: 'EPS Sura' },
    ]);
    expect(configuracion.buscarTerceros).toHaveBeenCalledWith('sura');
    await con(http().get('/api/web/nomina/configuracion/cuentas-puc?q=5105'), NOMINA).expect(200);
    expect(configuracion.buscarCuentas).toHaveBeenCalledWith('5105');
  });

  it('ajustes y valores anuales pasan el usuario al servicio (que exige administrador)', async () => {
    await con(http().get('/api/web/nomina/ajustes'), LECTOR).expect(200);
    expect(ajustes.pantalla).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }));
    await con(http().put('/api/web/nomina/ajustes/provisiones'), NOMINA)
      .send({ PRIMA: '8.33' })
      .expect(200);
    expect(ajustes.guardar).toHaveBeenCalledWith(quien, 'provisiones', { PRIMA: '8.33' });
    await con(http().get('/api/web/nomina/valores-anuales'), NOMINA).expect(200, []);
    const anio = { anio: 2027, salarioMinimo: '1500000' };
    await con(http().post('/api/web/nomina/valores-anuales'), NOMINA).send(anio).expect(201);
    expect(valores.crear).toHaveBeenCalledWith(quien, anio);
    await con(http().put('/api/web/nomina/valores-anuales/4'), NOMINA).send(anio).expect(200);
    expect(valores.modificar).toHaveBeenCalledWith(quien, 4, anio);
    await con(http().put('/api/web/nomina/valores-anuales/4/activo'), NOMINA)
      .send({ activo: false })
      .expect(200);
    expect(valores.cambiarActivo).toHaveBeenCalledWith(quien, 4, false);
    await con(http().delete('/api/web/nomina/valores-anuales/4'), NOMINA).expect(200);
    expect(valores.eliminar).toHaveBeenCalledWith(quien, 4);
  });
});
