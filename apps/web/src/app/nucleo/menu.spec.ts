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
      new Set(['Ventas', 'Inventario', 'Compras', 'Rentabilidad', 'Cartera']),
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
});
