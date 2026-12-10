import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { SesionService } from '../../nucleo/sesion.service';
import { AperturasCierres } from './aperturas-cierres';

/**
 * Punto de venta (el menú Integros POS de integrospos). Cada pestaña con su permiso de
 * integrospos; por ahora Aperturas y cierres (aperturas.read). Lo demás del menú sigue en
 * Dolibarr.
 */
@Component({
  selector: 'erp-punto-venta',
  imports: [AperturasCierres, MatIconModule, MatTabsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>point_of_sale</mat-icon> Punto de venta</h1>
    </header>
    @if (ver().aperturas) {
      <mat-tab-group animationDuration="0ms" mat-stretch-tabs="false">
        <mat-tab label="Aperturas y cierres">
          <ng-template matTabContent><erp-aperturas-cierres /></ng-template>
        </mat-tab>
      </mat-tab-group>
    } @else {
      <p class="aviso">
        <mat-icon>info</mat-icon> Las demás pantallas del punto de venta siguen en el ERP clásico; para
        ver las aperturas y cierres se necesita el permiso «Aperturas/cierres» de Integros POS.
      </p>
    }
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
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
  `,
})
export class PuntoVentaPagina {
  private readonly sesion = inject(SesionService);
  protected readonly ver = computed(() => ({
    aperturas: this.sesion.tiene('integrospos.aperturas.read'),
  }));
}
