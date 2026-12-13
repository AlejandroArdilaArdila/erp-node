import { MENU, MODULOS } from './menu';

describe('Menú', () => {
  it('cada informe es una entrada del grupo Informes, con su área y su permiso', () => {
    const informes = MENU.find((g) => g.titulo === 'Informes')!.modulos;
    expect(informes.length).toBeGreaterThan(20);
    expect(informes[0]).toMatchObject({
      clave: 'informes',
      consulta: { informe: 'ventas-resumen' },
      seccion: 'Ventas',
      permiso: 'informes.informes.ver_informe_resumen_ventas',
    });
    expect(new Set(informes.map((m) => m.seccion))).toEqual(
      new Set([
        'Ventas',
        'Inventario',
        'Compras',
        'Rentabilidad',
        'Cartera',
        'Informes personalizados',
      ]),
    );
  });

  it('el Generador de informes va al final de Informes, en Informes personalizados', () => {
    const informes = MENU.find((g) => g.titulo === 'Informes')!.modulos;
    expect(informes[informes.length - 1]).toEqual({
      clave: 'generador-informes',
      titulo: 'Generador de informes',
      icono: 'construction',
      permiso: 'informes.informes.ver_consulta_dinamica',
      dolibarr: 'INFORMES',
      seccion: 'Informes personalizados',
    });
    expect(MODULOS.find((m) => m.clave === 'generador-informes')?.titulo).toBe(
      'Generador de informes',
    );
  });

  it('una sola ruta por módulo; la de informes la abre cualquiera de sus permisos', () => {
    const claves = MODULOS.map((m) => m.clave);
    expect(new Set(claves).size).toBe(claves.length);
    const informes = MODULOS.find((m) => m.clave === 'informes')!;
    expect(informes.titulo).toBe('Informes');
    expect(informes.permiso.split('|')).toContain('informes.informes.ver_informe_inventario');
    expect(informes.permiso.split('|')).toContain('informes.informes.ver_informe_edades_terceros');
  });

  it('Nómina es un grupo propio: cada sección es una entrada con su permiso', () => {
    const nomina = MENU.find((g) => g.titulo === 'Nómina')!.modulos;
    expect(nomina.every((m) => m.clave === 'nomina' && m.consulta?.['vista'])).toBe(true);
    expect(nomina[0]).toMatchObject({
      consulta: { vista: 'liquidaciones' },
      seccion: 'Liquidación',
    });
    const personas = MENU.find((g) => g.titulo === 'Personas')!.modulos;
    expect(personas.some((m) => m.clave === 'nomina')).toBe(false);
    const ruta = MODULOS.find((m) => m.clave === 'nomina')!;
    expect(ruta.permiso.split('|')).toEqual(
      expect.arrayContaining(['nomina.liquidador.read', 'nomina.turnos.read', 'admin']),
    );
  });

  it('Mis vacaciones en Personas para todos; el Libro de vacaciones con nomina.vacaciones.aprobar', () => {
    const personas = MENU.find((g) => g.titulo === 'Personas')!.modulos;
    expect(personas.find((m) => m.clave === 'mis-vacaciones')).toMatchObject({
      titulo: 'Mis vacaciones',
      permiso: '',
    });
    const nomina = MENU.find((g) => g.titulo === 'Nómina')!.modulos;
    expect(nomina.find((m) => m.consulta?.['vista'] === 'libro-vacaciones')).toMatchObject({
      titulo: 'Libro de vacaciones',
      permiso: 'nomina.vacaciones.aprobar',
    });
    expect(MODULOS.find((m) => m.clave === 'nomina')!.permiso.split('|')).toContain(
      'nomina.vacaciones.aprobar',
    );
  });

  it('Listas de materiales va en Productos e inventario con el permiso bom.read', () => {
    const grupo = MENU.find((g) => g.titulo === 'Productos e inventario')!.modulos;
    expect(grupo.find((m) => m.clave === 'listas-materiales')).toMatchObject({
      titulo: 'Listas de materiales',
      permiso: 'bom.read',
      dolibarr: 'BOM',
    });
  });

  it('Puestos de trabajo va junto a Listas de materiales con workstation.workstation.read', () => {
    const grupo = MENU.find((g) => g.titulo === 'Productos e inventario')!.modulos;
    const i = grupo.findIndex((m) => m.clave === 'listas-materiales');
    expect(grupo[i + 1]).toMatchObject({
      clave: 'puestos-trabajo',
      titulo: 'Puestos de trabajo',
      permiso: 'workstation.workstation.read',
      dolibarr: 'WORKSTATION',
    });
  });

  it('Órdenes de fabricación va después de Puestos de trabajo con mrp.read', () => {
    const grupo = MENU.find((g) => g.titulo === 'Productos e inventario')!.modulos;
    const i = grupo.findIndex((m) => m.clave === 'puestos-trabajo');
    expect(grupo[i + 1]).toMatchObject({
      clave: 'ordenes-fabricacion',
      titulo: 'Órdenes de fabricación',
      permiso: 'mrp.read',
      dolibarr: 'MRP',
    });
  });
});
