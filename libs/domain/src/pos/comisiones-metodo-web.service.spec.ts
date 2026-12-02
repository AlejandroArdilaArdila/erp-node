import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { FilaComisionMetodo } from './comisiones-metodo-web.repositorio.js';
import { ComisionesMetodoWebService } from './comisiones-metodo-web.service.js';

const admin = {
  id: 7,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;

const fila = (cambios: Partial<FilaComisionMetodo> = {}): FilaComisionMetodo => ({
  rowid: 3,
  fk_account: 9,
  fk_product: 120,
  porcentaje: '2.5000',
  monto_fijo: '1500.00',
  agregar_automatico: 1,
  pedir_pin: 0,
  active: 1,
  ba_ref: 'WOMPI_TARJ',
  ba_label: 'TARJETA (WOMPI)',
  p_ref: 'COM',
  p_label: 'Comisión tarjeta',
  price: '1000.00000000',
  price_ttc: '1190.00000000',
  tva_tx: '19.000',
  ...cambios,
});

function crear(existente: FilaComisionMetodo | null = fila()) {
  let actual = existente;
  const repo = {
    listar: vi.fn(async () => (actual ? [actual] : [])),
    unaParaCambiar: vi.fn(async () => actual),
    otraDelMetodo: vi.fn().mockResolvedValue(false),
    crear: vi.fn(async (_tx: unknown, a: { datos: { porcentaje: string; montoFijo: string } }) => {
      actual = fila({ rowid: 4, porcentaje: a.datos.porcentaje, monto_fijo: a.datos.montoFijo });
      return 4;
    }),
    actualizar: vi.fn(async (_tx: unknown, a: { datos: { porcentaje: string } }) => {
      actual = fila({ porcentaje: a.datos.porcentaje });
    }),
    ponerSiNo: vi.fn(async (_tx: unknown, a: { columna: string; valor: boolean }) => {
      actual = fila({ [a.columna]: a.valor ? 1 : 0 });
    }),
    eliminar: vi.fn(async () => {
      actual = null;
    }),
    metodosPos: vi
      .fn()
      .mockResolvedValue([{ id: 9, code: 'WOMPI_TARJ', metodo: 'TARJETA (WOMPI)' }]),
    servicios: vi.fn().mockResolvedValue([{ id: 120, label: 'COM - Comisión tarjeta' }]),
  };
  const auditoria = { registrarAuditoria: vi.fn() };
  const avisos = { avisar: vi.fn() };
  const transacciones = { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) };
  const servicio = new ComisionesMetodoWebService(
    repo as never,
    auditoria,
    transacciones as never,
    avisos as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { servicio, repo, auditoria, avisos };
}

const datos = { fkAccount: 9, fkProduct: 120, porcentaje: '2,5', montoFijo: '1500' };

describe('ComisionesMetodoWebService', () => {
  it('solo administradores', async () => {
    const { servicio } = crear();
    await expect(servicio.pantalla({ ...admin, admin: false })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('valida método POS, servicio, rango y que haya porcentaje o monto', async () => {
    const { servicio } = crear(null);
    for (const malo of [
      { ...datos, fkAccount: 1 },
      { ...datos, fkProduct: 1 },
      { ...datos, porcentaje: '101' },
      { ...datos, porcentaje: '-1' },
      { ...datos, montoFijo: '-5' },
      { ...datos, porcentaje: '0', montoFijo: '' },
      // Corrige integrospos: un texto que no es número era 0
      { ...datos, porcentaje: 'abc' },
    ]) {
      await expect(servicio.guardar(admin, null, malo)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('crea con decimal exacto, audita y avisa a las cajas con las activas', async () => {
    const { servicio, repo, auditoria, avisos } = crear(null);
    const r = await servicio.guardar(admin, null, datos);
    expect(r.mensaje).toBe('Comisión agregada.');
    expect(repo.crear.mock.calls[0][1]).toMatchObject({
      ahora: '2026-12-02 10:00:00',
      datos: { porcentaje: '2.5', montoFijo: '1500', agregarAutomatico: false, pedirPin: false },
    });
    expect(auditoria.registrarAuditoria.mock.calls[0][1]).toMatchObject({
      card: '/custom/integrospos/admin/comisionMetodo.php',
      cambios: [
        {
          campo: 'comision_metodo_4',
          etiqueta: 'Comisión por método: TARJETA (WOMPI)',
          antes: '',
          despues:
            'servicio: COM - Comisión tarjeta · 2.5 % + $ 1.500 · agregar automáticamente: Sí · pedir PIN: No · activa',
        },
      ],
    });
    const aviso = avisos.avisar.mock.calls[0][0];
    expect(aviso).toMatchObject({ evento: 'ConfiguracionPOSCambiada', tipo: 'create' });
    expect(aviso.datos.mensaje).toBe('Comisión por método de pago agregada: TARJETA (WOMPI).');
    expect(aviso.datos.config.comisionesMetodo[0]).toMatchObject({
      rowid: 4,
      porcentaje: 2.5,
      montoFijo: 1500,
      precioTTC: 1190,
      iva: 19,
      tieneIva: true,
    });
  });

  it('un método solo tiene una comisión', async () => {
    const { servicio, repo } = crear(null);
    repo.otraDelMetodo.mockResolvedValue(true);
    await expect(servicio.guardar(admin, null, datos)).rejects.toMatchObject({
      response: { error: expect.stringMatching(/ya tiene una comisión/) as unknown },
    });
  });

  it('Corrige integrospos: editar, cambiar o eliminar una comisión que no existe es 404 y no avisa', async () => {
    const { servicio, avisos } = crear(null);
    await expect(servicio.guardar(admin, 3, datos)).rejects.toBeInstanceOf(NotFoundException);
    await expect(servicio.cambiarSiNo(admin, 3, 'activo', { valor: false })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(servicio.eliminar(admin, 3)).rejects.toBeInstanceOf(NotFoundException);
    expect(avisos.avisar).not.toHaveBeenCalled();
  });

  it('Corrige integrospos: el interruptor guarda el valor pedido y audita pedir PIN', async () => {
    const { servicio, repo, auditoria, avisos } = crear();
    const r = await servicio.cambiarSiNo(admin, 3, 'pedirPin', { valor: true });
    expect(r.mensaje).toBe('Comisión pedirá PIN.');
    expect(repo.ponerSiNo.mock.calls[0][1]).toMatchObject({ columna: 'pedir_pin', valor: true });
    expect(auditoria.registrarAuditoria.mock.calls[0][1].cambios[0].despues).toContain(
      'pedir PIN: Sí',
    );
    expect(avisos.avisar).toHaveBeenCalledTimes(1);
    // Ya estaba así: no escribe, no audita ni avisa
    await servicio.cambiarSiNo(admin, 3, 'pedirPin', { valor: true });
    expect(repo.ponerSiNo).toHaveBeenCalledTimes(1);
    expect(avisos.avisar).toHaveBeenCalledTimes(1);
  });

  it('eliminar audita el antes y avisa delete', async () => {
    const { servicio, auditoria, avisos } = crear();
    await servicio.eliminar(admin, 3);
    expect(auditoria.registrarAuditoria.mock.calls[0][1].cambios[0]).toMatchObject({
      campo: 'comision_metodo_3',
      despues: '',
    });
    expect(avisos.avisar.mock.calls[0][0]).toMatchObject({ tipo: 'delete' });
  });
});
