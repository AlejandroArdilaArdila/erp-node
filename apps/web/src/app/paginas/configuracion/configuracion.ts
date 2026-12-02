import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { ConfiguracionGeneral } from './configuracion-general';

/**
 * Configuración de integros (reemplaza las pestañas de custom/integros/admin y
 * src/configuracion). Se migra pestaña por pestaña; las que faltan siguen en el ERP actual.
 */
@Component({
  selector: 'erp-configuracion',
  imports: [MatIconModule, MatTabsModule, ConfiguracionGeneral],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>settings</mat-icon> Configuración</h1>
    </header>
    <mat-tab-group animationDuration="0ms" mat-stretch-tabs="false">
      <mat-tab label="General">
        <ng-template matTabContent><erp-configuracion-general /></ng-template>
      </mat-tab>
    </mat-tab-group>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    .cabecera mat-icon {
      color: var(--mat-sys-primary);
    }
    mat-tab-group ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
    }
  `,
})
export class ConfiguracionPagina {}
