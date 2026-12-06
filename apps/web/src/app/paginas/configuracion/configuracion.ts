import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { SesionService } from '../../nucleo/sesion.service';
import { BloqueosPeriodos } from './bloqueos-periodos';
import { ConfiguracionGeneral } from './configuracion-general';
import { InformacionTributaria } from './informacion-tributaria';
import { PlanCuentas } from './plan-cuentas';
import { PlantillasContables } from './plantillas-contables';

/**
 * Configuración de integros (reemplaza las pestañas de custom/integros/admin y
 * src/configuracion). Se migra pestaña por pestaña; las que faltan siguen en el ERP actual. Cada
 * pestaña se muestra con su permiso: General solo al administrador; Información tributaria, Plan de
 * cuentas y Plantillas contables con integros.configuracion.write; Bloqueos de periodos a quien
 * puede verlos (integros.bloqueoperiodos.leer), como en integros.
 */
@Component({
  selector: 'erp-configuracion',
  imports: [
    MatIconModule,
    MatTabsModule,
    BloqueosPeriodos,
    ConfiguracionGeneral,
    InformacionTributaria,
    PlanCuentas,
    PlantillasContables,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>settings</mat-icon> Configuración</h1>
    </header>
    <mat-tab-group animationDuration="0ms" mat-stretch-tabs="false">
      @if (esAdmin()) {
        <mat-tab label="General">
          <ng-template matTabContent><erp-configuracion-general /></ng-template>
        </mat-tab>
      }
      @if (configuraContabilidad()) {
        <mat-tab label="Información tributaria">
          <ng-template matTabContent><erp-informacion-tributaria /></ng-template>
        </mat-tab>
        <mat-tab label="Plan de cuentas">
          <ng-template matTabContent><erp-plan-cuentas /></ng-template>
        </mat-tab>
        <mat-tab label="Plantillas contables">
          <ng-template matTabContent><erp-plantillas-contables /></ng-template>
        </mat-tab>
      }
      @if (veBloqueos()) {
        <mat-tab label="Bloqueos de periodos">
          <ng-template matTabContent><erp-bloqueos-periodos /></ng-template>
        </mat-tab>
      }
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
export class ConfiguracionPagina {
  private readonly sesion = inject(SesionService);
  protected readonly esAdmin = computed(() => this.sesion.tiene('admin'));
  protected readonly configuraContabilidad = computed(() =>
    this.sesion.tiene('integros.configuracion.write'),
  );
  protected readonly veBloqueos = computed(() => this.sesion.tiene('integros.bloqueoperiodos.leer'));
}
