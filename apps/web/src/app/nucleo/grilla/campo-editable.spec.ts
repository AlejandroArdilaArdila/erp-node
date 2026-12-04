import { enCampoEditable } from './campo-editable';

describe('teclas de la grilla dentro de un campo editable', () => {
  afterEach(() => (document.body.innerHTML = ''));

  // Regresión: la flecha en una cantidad de compras sugeridas movía el foco a la fila.
  it('un campo de la fila no es de la grilla: las flechas son del campo', () => {
    document.body.innerHTML = `<table><tr><td class="e-rowcell" id="celda"><span id="texto">x</span>
      <input id="campo"><select id="lista"></select><textarea id="area"></textarea></td></tr></table>`;
    const $ = (id: string) => document.getElementById(id);
    expect(enCampoEditable($('campo'))).toBe(true);
    expect(enCampoEditable($('lista'))).toBe(true);
    expect(enCampoEditable($('area'))).toBe(true);
    expect(enCampoEditable($('celda'))).toBe(false);
    expect(enCampoEditable($('texto'))).toBe(false);
    expect(enCampoEditable(null)).toBe(false);
  });
});
