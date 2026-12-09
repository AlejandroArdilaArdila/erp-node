import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatTabsModule } from '@angular/material/tabs';
import { SesionService } from '../../nucleo/sesion.service';
import { ActivosFijos } from './activos-fijos';
import { RegistrosActivos } from './registros-activos';

/**
 * Pestaña Activos fijos de Contabilidad (el menú Activos fijos de integros): los activos con su
 * cronograma y los inmuebles, vehículos y pólizas que se les asocian. Cada sub-pestaña con su
 * permiso de integros: activosfijos, activosfijosinmuebles, activosfijosvehiculos y polizas (read).
 */
@Component({
  selector: 'erp-activos-fijos-seccion',
  imports: [ActivosFijos, MatTabsModule, RegistrosActivos],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mat-tab-group animationDuration="0ms" mat-stretch-tabs="false">
      @if (ver().activos) {
        <mat-tab label="Activos">
          <ng-template matTabContent><erp-activos-fijos class="anidado" /></ng-template>
        </mat-tab>
      }
      @if (ver().inmuebles) {
        <mat-tab label="Inmuebles">
          <ng-template matTabContent><erp-registros-activos tipo="inmuebles" /></ng-template>
        </mat-tab>
      }
      @if (ver().vehiculos) {
        <mat-tab label="Vehículos">
          <ng-template matTabContent><erp-registros-activos tipo="vehiculos" /></ng-template>
        </mat-tab>
      }
      @if (ver().polizas) {
        <mat-tab label="Pólizas">
          <ng-template matTabContent><erp-registros-activos tipo="polizas" /></ng-template>
        </mat-tab>
      }
    </mat-tab-group>
  `,
  styles: `
    :host ::ng-deep erp-activos-fijos.anidado {
      height: calc(100vh - 17rem);
    }
  `,
})
export class ActivosFijosSeccion {
  private readonly sesion = inject(SesionService);
  protected readonly ver = computed(() => ({
    activos: this.sesion.tiene('integros.activosfijos.read'),
    inmuebles: this.sesion.tiene('integros.activosfijosinmuebles.read'),
    vehiculos: this.sesion.tiene('integros.activosfijosvehiculos.read'),
    polizas: this.sesion.tiene('integros.polizas.read'),
  }));
}

/** ¿Ve alguna sub-pestaña de Activos fijos? */
export const PERMISOS_ACTIVOS = [
  'integros.activosfijos.read',
  'integros.activosfijosinmuebles.read',
  'integros.activosfijosvehiculos.read',
  'integros.polizas.read',
];
