import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { SesionService } from '../../nucleo/sesion.service';
import { ActivosFijosSeccion, PERMISOS_ACTIVOS } from './activos-fijos-seccion';
import { CierreFiscal } from './cierre-fiscal';
import { NotasContables } from './notas-contables';
import { RegistrosContables } from './registros-contables';
import { RetencionesRecibidas } from './retenciones-recibidas';

/**
 * Contabilidad (reemplaza el menú Contabilidad de integros). Se migra pestaña por pestaña; las que
 * faltan siguen en el ERP actual. Permiso integros.contabilidad.read (el menú); Notas contables con
 * integros.notas.write; Cierre fiscal se ve con el del menú y se genera con integros.cierreFiscal.write; Retenciones que
 * me practicaron con integros.retencionesrecibidas.leer; Activos fijos con el permiso de ver de
 * cualquiera de sus sub-pestañas (activos, inmuebles, vehículos y pólizas; ver activos-fijos-seccion).
 */
@Component({
  selector: 'erp-contabilidad',
  imports: [ActivosFijosSeccion, CierreFiscal, MatIconModule, MatTabsModule, NotasContables, RegistrosContables, RetencionesRecibidas],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>calculate</mat-icon> Contabilidad</h1>
    </header>
    <mat-tab-group animationDuration="0ms" mat-stretch-tabs="false">
      <mat-tab label="Registros contables">
        <ng-template matTabContent><erp-registros-contables /></ng-template>
      </mat-tab>
      @if (verNotas()) {
        <mat-tab label="Notas contables">
          <ng-template matTabContent><erp-notas-contables /></ng-template>
        </mat-tab>
      }
      @if (verRetenciones()) {
        <mat-tab label="Retenciones que me practicaron">
          <ng-template matTabContent><erp-retenciones-recibidas /></ng-template>
        </mat-tab>
      }
      @if (verActivos()) {
        <mat-tab label="Activos fijos">
          <ng-template matTabContent><erp-activos-fijos-seccion /></ng-template>
        </mat-tab>
      }
      <mat-tab label="Cierre fiscal">
        <ng-template matTabContent><erp-cierre-fiscal /></ng-template>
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
export class ContabilidadPagina {
  private readonly sesion = inject(SesionService);
  protected readonly verNotas = computed(() => this.sesion.tiene('integros.notas.write'));
  protected readonly verActivos = computed(() => PERMISOS_ACTIVOS.some((p) => this.sesion.tiene(p)));
  protected readonly verRetenciones = computed(() =>
    this.sesion.tiene('integros.retencionesrecibidas.leer'),
  );
}
