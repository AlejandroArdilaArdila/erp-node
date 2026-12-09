import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { SesionService } from '../../nucleo/sesion.service';
import { EnMigracion } from '../en-migracion/en-migracion';
import { AjustesNomina } from './ajustes-nomina';
import { ConceptosNomina } from './conceptos-nomina';
import { EmpleadosNomina } from './empleados-nomina';
import { SeguridadSocialNomina } from './seguridad-social-nomina';
import { ValoresAnualesNomina } from './valores-anuales-nomina';

/**
 * Nómina (reemplaza el menú Nómina de custom/nomina). Solo se muestra si el cliente la tiene
 * encendida (NOMINA_WEB); si no, "en migración" y se sigue usando en Dolibarr. Se migra por etapas
 * (docs/nomina.md): por ahora Configuración (empleados, seguridad social y conceptos, con
 * nomina.empleados.write), Ajustes y Valores del año (administradores). La liquidación, los
 * listados, provisiones, prestaciones, novedades y turnos siguen en Dolibarr.
 */
@Component({
  selector: 'erp-nomina',
  imports: [
    AjustesNomina,
    ConceptosNomina,
    EmpleadosNomina,
    EnMigracion,
    MatIconModule,
    MatTabsModule,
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
          <mat-icon>info</mat-icon> La liquidación, los listados, las prestaciones y las novedades
          todavía se hacen en el ERP actual.
        </p>
      </header>
      @if (verConfiguracion() || admin()) {
        <mat-tab-group animationDuration="0ms" mat-stretch-tabs="false">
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
          Su usuario no tiene permiso para configurar la nómina (nomina.empleados.write). Su perfil
          de nómina está en su ficha de usuario.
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
  protected readonly verConfiguracion = computed(() =>
    this.sesion.tiene('nomina.empleados.write'),
  );
}
