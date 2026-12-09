import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { SesionService } from '../../nucleo/sesion.service';
import { EnMigracion } from '../en-migracion/en-migracion';
import { AjustesNomina } from './ajustes-nomina';
import { ConceptosNomina } from './conceptos-nomina';
import { EmpleadosNomina } from './empleados-nomina';
import { HistorialNomina } from './historial-nomina';
import { ListadoNominas } from './listado-nominas';
import { ProvisionesNomina } from './provisiones-nomina';
import { SeguridadSocialNomina } from './seguridad-social-nomina';
import { ValoresAnualesNomina } from './valores-anuales-nomina';

/**
 * Nómina (reemplaza el menú Nómina de custom/nomina). Solo se muestra si el cliente la tiene
 * encendida (NOMINA_WEB); si no, "en migración" y se sigue usando en Dolibarr. Se migra por etapas
 * (docs/nomina.md): Liquidaciones e Historial (nomina.liquidador.read), Configuración (empleados,
 * seguridad social y conceptos, con nomina.empleados.write), Ajustes y Valores del año
 * (administradores), y Provisiones. Prestaciones, novedades y turnos siguen en Dolibarr.
 */
@Component({
  selector: 'erp-nomina',
  imports: [
    AjustesNomina,
    ConceptosNomina,
    EmpleadosNomina,
    EnMigracion,
    HistorialNomina,
    ListadoNominas,
    MatIconModule,
    MatTabsModule,
    ProvisionesNomina,
    SeguridadSocialNomina,
    ValoresAnualesNomina,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!encendida()) {
      <erp-en-migracion clave="nomina" />
    } @else {
      <header class="cabecera">
        <h1><mat-icon>payments</mat-icon> Nómina</h1>
        <p class="aviso">
          <mat-icon>info</mat-icon> Vacaciones, prima, cesantías, novedades y turnos todavía se
          hacen en el ERP actual.
        </p>
      </header>
      @if (verListado() || verConfiguracion() || admin()) {
        <mat-tab-group animationDuration="0ms" mat-stretch-tabs="false">
          @if (verListado()) {
            <mat-tab label="Liquidaciones">
              <ng-template matTabContent><erp-listado-nominas /></ng-template>
            </mat-tab>
            <mat-tab label="Historial">
              <ng-template matTabContent><erp-historial-nomina /></ng-template>
            </mat-tab>
            <mat-tab label="Provisiones">
              <ng-template matTabContent><erp-provisiones-nomina /></ng-template>
            </mat-tab>
          }
          @if (verConfiguracion()) {
            <mat-tab label="Empleados">
              <ng-template matTabContent><erp-empleados-nomina /></ng-template>
            </mat-tab>
            <mat-tab label="Seguridad social">
              <ng-template matTabContent><erp-seguridad-social-nomina /></ng-template>
            </mat-tab>
            <mat-tab label="Conceptos">
              <ng-template matTabContent><erp-conceptos-nomina /></ng-template>
            </mat-tab>
          }
          @if (admin()) {
            <mat-tab label="Valores del año">
              <ng-template matTabContent><erp-valores-anuales-nomina /></ng-template>
            </mat-tab>
            <mat-tab label="Ajustes">
              <ng-template matTabContent><erp-ajustes-nomina /></ng-template>
            </mat-tab>
          }
        </mat-tab-group>
      } @else {
        <p>
          Su usuario no tiene permisos de nómina para estas pantallas (ver liquidaciones o
          configurar empleados). Su perfil de nómina está en su ficha de usuario.
        </p>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem 1rem;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    .cabecera h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    mat-tab-group ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
    }
  `,
})
export class NominaPagina {
  private readonly sesion = inject(SesionService);
  protected readonly encendida = computed(() => this.sesion.encendida('nomina'));
  protected readonly admin = computed(() => this.sesion.usuario()?.admin === true);
  protected readonly verListado = computed(() => this.sesion.tiene('nomina.liquidador.read'));
  protected readonly verConfiguracion = computed(() =>
    this.sesion.tiene('nomina.empleados.write'),
  );
}
