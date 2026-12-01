import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AparienciaService } from './nucleo/apariencia/apariencia.service';

@Component({
  selector: 'erp-raiz',
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<router-outlet />',
})
export class App {
  constructor() {
    // Colores de la empresa desde el arranque (también en la pantalla de ingreso).
    void inject(AparienciaService).cargar();
  }
}
