import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';
import { L10n, registerLicense } from '@syncfusion/ej2-base';
import { LICENCIA_SYNCFUSION } from './licencias.generado';
import { cargarCldrEspanol } from './syncfusion-cldr-es';
import { TEXTOS_SYNCFUSION_ES } from './syncfusion-es';

/**
 * Prepara Syncfusion una sola vez: registra la clave de licencia (scripts/licencias.mjs) y carga
 * sus estilos (syncfusion.css, compilado aparte). Las pantallas con grilla llaman `preparar()` al
 * crearse, antes de mostrarla; el login y el inicio no descargan Syncfusion.
 */
@Injectable({ providedIn: 'root' })
export class Syncfusion {
  private readonly documento = inject(DOCUMENT);
  private cargados = false;

  preparar(): void {
    if (this.cargados) return;
    this.cargados = true;
    if (LICENCIA_SYNCFUSION) registerLicense(LICENCIA_SYNCFUSION);
    L10n.load(TEXTOS_SYNCFUSION_ES);
    cargarCldrEspanol();
    if (this.documento.getElementById('estilos-syncfusion')) return;
    const enlace = this.documento.createElement('link');
    enlace.id = 'estilos-syncfusion';
    enlace.rel = 'stylesheet';
    enlace.href = 'syncfusion.css';
    this.documento.head.appendChild(enlace);
  }
}
