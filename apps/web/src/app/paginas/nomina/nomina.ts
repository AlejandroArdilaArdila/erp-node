import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { SesionService } from '../../nucleo/sesion.service';
import { EnMigracion } from '../en-migracion/en-migracion';
import { AjustesNomina } from './ajustes-nomina';
import { ConceptosNomina } from './conceptos-nomina';
import { TurnosNomina } from './turnos-nomina';
import { ElectronicaNomina } from './electronica-nomina';
import { EmpleadosNomina } from './empleados-nomina';
import { HistorialNomina } from './historial-nomina';
import { HorasExtraNomina } from './horas-extra-nomina';
import { ListadoNominas } from './listado-nominas';
import { NovedadesNomina } from './novedades-nomina';
import { CesantiasNomina } from './cesantias-nomina';
import { PrimasNomina } from './primas-nomina';
import { ProvisionesNomina } from './provisiones-nomina';
import { RetiroNomina } from './retiro-nomina';
import { SeguridadSocialNomina } from './seguridad-social-nomina';
import { VacacionesNomina } from './vacaciones-nomina';
import { ValoresAnualesNomina } from './valores-anuales-nomina';

/**
 * Nómina (reemplaza el menú Nómina de custom/nomina). Solo se muestra si el cliente la tiene
 * encendida (NOMINA_WEB); si no, "en migración" y se sigue usando en Dolibarr. Se migra por etapas
 * (docs/nomina.md): Liquidaciones e Historial (nomina.liquidador.read), Configuración (empleados,
 * seguridad social y conceptos, con nomina.empleados.write), Ajustes y Valores del año
 * (administradores), Provisiones, Novedades, Vacaciones y Cesantías (nomina.empleados.read) y
 * Primas (nomina.liquidador.read), Retiro (los dos permisos) y Horas extra
 * (nomina.horas_extra.read), Turnos (nomina.turnos.read) y la vista previa de la nómina
 * electrónica (nomina.liquidador.read). El PDF y el egreso del retiro y el envío de la nómina
 * electrónica a la DIAN siguen en Dolibarr.
 */
@Component({
  selector: 'erp-nomina',
  imports: [
    AjustesNomina,
    ConceptosNomina,
    ElectronicaNomina,
    EmpleadosNomina,
    EnMigracion,
    HistorialNomina,
    HorasExtraNomina,
    ListadoNominas,
    MatIconModule,
    MatTabsModule,
    CesantiasNomina,
    NovedadesNomina,
    PrimasNomina,
    ProvisionesNomina,
    RetiroNomina,
    SeguridadSocialNomina,
    TurnosNomina,
    VacacionesNomina,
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
          <mat-icon>info</mat-icon> El PDF y el egreso del retiro todavía se hacen en el ERP actual.
        </p>
      </header>
      @if (
        verListado() ||
        verVacaciones() ||
        verHorasExtra() ||
        verTurnos() ||
        verConfiguracion() ||
        admin()
      ) {
        <mat-tab-group class="pestanas" animationDuration="0ms" mat-stretch-tabs="false">
          @if (verListado()) {
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">receipt_long</mat-icon> Liquidaciones</ng-template
              >
              <ng-template matTabContent><erp-listado-nominas /></ng-template>
            </mat-tab>
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">history</mat-icon> Historial</ng-template
              >
              <ng-template matTabContent><erp-historial-nomina /></ng-template>
            </mat-tab>
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">savings</mat-icon> Provisiones</ng-template
              >
              <ng-template matTabContent><erp-provisiones-nomina /></ng-template>
            </mat-tab>
          }
          @if (verVacaciones()) {
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">event_busy</mat-icon> Novedades</ng-template
              >
              <!-- Al abrir la pestaña: su grilla está en la raíz y Syncfusion no se puede dibujar fuera del documento -->
              <ng-template matTabContent><erp-novedades-nomina /></ng-template>
            </mat-tab>
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">beach_access</mat-icon> Vacaciones</ng-template
              >
              <ng-template matTabContent><erp-vacaciones-nomina /></ng-template>
            </mat-tab>
          }
          @if (verListado()) {
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">redeem</mat-icon> Primas</ng-template
              >
              <ng-template matTabContent><erp-primas-nomina /></ng-template>
            </mat-tab>
          }
          @if (verVacaciones()) {
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">account_balance</mat-icon> Cesantías</ng-template
              >
              <ng-template matTabContent><erp-cesantias-nomina /></ng-template>
            </mat-tab>
          }
          @if (verListado() && verVacaciones()) {
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">person_remove</mat-icon> Retiro</ng-template
              >
              <ng-template matTabContent><erp-retiro-nomina /></ng-template>
            </mat-tab>
          }
          @if (verListado()) {
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">description</mat-icon> Nómina
                electrónica</ng-template
              >
              <ng-template matTabContent><erp-electronica-nomina /></ng-template>
            </mat-tab>
          }
          @if (verTurnos()) {
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">calendar_view_week</mat-icon> Turnos</ng-template
              >
              <ng-template matTabContent><erp-turnos-nomina /></ng-template>
            </mat-tab>
          }
          @if (verHorasExtra()) {
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">more_time</mat-icon> Horas extra</ng-template
              >
              <ng-template matTabContent><erp-horas-extra-nomina /></ng-template>
            </mat-tab>
          }
          @if (verConfiguracion()) {
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">badge</mat-icon> Empleados</ng-template
              >
              <ng-template matTabContent><erp-empleados-nomina /></ng-template>
            </mat-tab>
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">health_and_safety</mat-icon> Seguridad
                social</ng-template
              >
              <ng-template matTabContent><erp-seguridad-social-nomina /></ng-template>
            </mat-tab>
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">category</mat-icon> Conceptos</ng-template
              >
              <ng-template matTabContent><erp-conceptos-nomina /></ng-template>
            </mat-tab>
          }
          @if (admin()) {
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">event_note</mat-icon> Valores del año</ng-template
              >
              <ng-template matTabContent><erp-valores-anuales-nomina /></ng-template>
            </mat-tab>
            <mat-tab>
              <ng-template mat-tab-label
                ><mat-icon class="icono-pestana">tune</mat-icon> Ajustes</ng-template
              >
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
    :host {
      height: 100%;
      min-height: 0;
    }
    /* Las grillas de cada pestaña ocupan todo el alto disponible */
    .pestanas {
      flex: 1;
      min-height: 0;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-wrapper {
      flex: 1;
      min-height: 0;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      height: 100%;
      box-sizing: border-box;
      padding-top: 1rem;
    }
    .icono-pestana {
      margin-right: 0.4rem;
    }
  `,
})
export class NominaPagina {
  private readonly sesion = inject(SesionService);
  protected readonly encendida = computed(() => this.sesion.encendida('nomina'));
  protected readonly admin = computed(() => this.sesion.usuario()?.admin === true);
  protected readonly verListado = computed(() => this.sesion.tiene('nomina.liquidador.read'));
  protected readonly verVacaciones = computed(() => this.sesion.tiene('nomina.empleados.read'));
  protected readonly verHorasExtra = computed(() => this.sesion.tiene('nomina.horas_extra.read'));
  protected readonly verTurnos = computed(() => this.sesion.tiene('nomina.turnos.read'));
  protected readonly verConfiguracion = computed(() => this.sesion.tiene('nomina.empleados.write'));
}
