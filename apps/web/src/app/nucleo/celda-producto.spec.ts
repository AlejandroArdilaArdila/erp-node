import { TestBed } from '@angular/core/testing';
import { CeldaProducto, codigosDeBarras } from './celda-producto';

describe('celda de producto', () => {
  it('separa los códigos por coma o barra, sin vacíos ni repetidos', () => {
    expect(codigosDeBarras('7701, 7702,7701, ')).toEqual(['7701', '7702']);
    expect(codigosDeBarras('a|b')).toEqual(['a', 'b']);
    expect(codigosDeBarras(null)).toEqual([]);
  });

  it('muestra el nombre arriba y la referencia enlazada con el primer código abajo', () => {
    const f = TestBed.createComponent(CeldaProducto);
    f.componentRef.setInput('nombre', 'Arroz 500 g');
    f.componentRef.setInput('ref', 'ARZ-1');
    f.componentRef.setInput('idProducto', 42);
    f.componentRef.setInput('codigoBarras', '7701, 7702, 7703');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.nombre')?.textContent).toBe('Arroz 500 g');
    const a = el.querySelector('a');
    expect(a?.getAttribute('href')).toBe('/v/productos/42');
    expect(a?.textContent).toBe('ARZ-1');
    const codigo = el.querySelector('.codigo') as HTMLElement;
    expect(codigo.textContent).toContain('7701');
    expect(codigo.textContent).toContain('+2');
    expect(codigo.title).toBe('7701, 7702, 7703');
  });

  it('sin producto la referencia no enlaza y sin códigos no muestra nada', () => {
    const f = TestBed.createComponent(CeldaProducto);
    f.componentRef.setInput('nombre', 'Flete');
    f.componentRef.setInput('ref', 'LIBRE');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('a')).toBeNull();
    expect(el.querySelector('.codigo')).toBeNull();
    expect(el.textContent).toContain('LIBRE');
  });
});
