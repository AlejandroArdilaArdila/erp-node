import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { type SeccionNomina, SECCIONES_NOMINA } from './secciones-nomina';
import { SesionService } from '../../nucleo/sesion.service';
import { EnMigracion } from '../en-migracion/en-migracion';
import { AjustesNomina } from './configuracion/ajustes-nomina';
import { ConceptosNomina } from './configuracion/conceptos-nomina';
import { TurnosNomina } from './turnos/turnos-nomina';
import { ElectronicaNomina } from './electronica/electronica-nomina';
import { ContactosNomina } from './familia/contactos-nomina';
import { DotacionConfig } from './dotacion/dotacion-config';
import { DotacionEntregas } from './dotacion/dotacion-entregas';
import { EmpleadosNomina } from './configuracion/empleados-nomina';
import { HistorialNomina } from './liquidacion/historial-nomina';
import { HorasExtraNomina } from './horas-extra/horas-extra-nomina';
import { LibroVacacionesNomina } from './libro-vacaciones/libro-vacaciones-nomina';
import { ListadoNominas } from './liquidacion/listado-nominas';
import { NovedadesNomina } from './novedades/novedades-nomina';
import { CesantiasNomina } from './cesantias/cesantias-nomina';
import { PrimasNomina } from './primas/primas-nomina';
import { ProvisionesNomina } from './provisiones/provisiones-nomina';
import { RetiroNomina } from './liquidacion-contrato/retiro-nomina';
import { SeguridadSocialNomina } from './configuracion/seguridad-social-nomina';
import { VacacionesNomina } from './vacaciones/vacaciones-nomina';
import { ValoresAnualesNomina } from './configuracion/valores-anuales-nomina';

/**
 * Nómina (reemplaza el menú Nómina de custom/nomina): grupo propio del menú lateral, una entrada
 * por sección (/m/nomina?vista=<clave>, ver secciones-nomina.ts). Solo se muestra si el cliente la tiene
 * encendida (NOMINA_WEB); si no, "en migración" y se sigue usando en Dolibarr. Se migra por etapas
 * (docs/nomina.md): Liquidaciones e Historial (nomina.liquidador.read), Configuración (empleados,
 * seguridad social y conceptos, con nomina.empleados.write), Ajustes y Valores del año
 * (administradores), Provisiones, Novedades, Vacaciones y Cesantías (nomina.empleados.read) y
 * Primas (nomina.liquidador.read), Retiro (los dos permisos) y Horas extra
 * (nomina.horas_extra.read), Turnos (nomina.turnos.read), la vista previa de la nómina
 * electrónica (nomina.liquidador.read), Libro de vacaciones (nomina.vacaciones.aprobar), Entregas de dotación (nomina.dotacion.read) y su
 * configuración (administradores). El PDF y el egreso del retiro y el envío de la nómina
 * electrónica a la DIAN siguen en Dolibarr.
 */
@Component({
  selector: 'erp-nomina',
  imports: [
    AjustesNomina,
    ConceptosNomina,
    ElectronicaNomina,
    ContactosNomina,
    DotacionConfig,
    DotacionEntregas,
    EmpleadosNomina,
    EnMigracion,
    HistorialNomina,
    HorasExtraNomina,
    LibroVacacionesNomina,
    ListadoNominas,
    MatIconModule,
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
        <h1>
          <mat-icon>{{ actual()?.icono ?? 'payments' }}</mat-icon> Nómina{{
            actual() ? ' · ' + actual()!.titulo : ''
          }}
        </h1>
        <p class="aviso">
          <mat-icon>info</mat-icon> El PDF y el egreso del retiro todavía se hacen en el ERP actual.
        </p>
      </header>
      @if (actual(); as v) {
        <!-- Una sección a la vez (se elige en el menú lateral, grupo Nómina): ocupa el alto
             disponible y cada grilla lleva su propio desplazamiento. -->
        <section class="contenido">
          @switch (v.clave) {
            @case ('liquidaciones') {
              <erp-listado-nominas />
            }
            @case ('historial') {
              <erp-historial-nomina />
            }
            @case ('provisiones') {
              <erp-provisiones-nomina />
            }
            @case ('electronica') {
              <erp-electronica-nomina />
            }
            @case ('novedades') {
              <erp-novedades-nomina />
            }
            @case ('vacaciones') {
              <erp-vacaciones-nomina />
            }
            @case ('libro-vacaciones') {
              <erp-libro-vacaciones-nomina />
            }
            @case ('primas') {
              <erp-primas-nomina />
            }
            @case ('cesantias') {
              <erp-cesantias-nomina />
            }
            @case ('dotacion') {
              <erp-dotacion-entregas />
            }
            @case ('retiro') {
              <erp-retiro-nomina />
            }
            @case ('turnos') {
              <erp-turnos-nomina />
            }
            @case ('horas-extra') {
              <erp-horas-extra-nomina />
            }
            @case ('contactos') {
              <erp-contactos-nomina />
            }
            @case ('empleados') {
              <erp-empleados-nomina />
            }
            @case ('seguridad-social') {
              <erp-seguridad-social-nomina />
            }
            @case ('conceptos') {
              <erp-conceptos-nomina />
            }
            @case ('valores-anuales') {
              <erp-valores-anuales-nomina />
            }
            @case ('dotacion-config') {
              <erp-dotacion-config />
            }
            @case ('ajustes') {
              <erp-ajustes-nomina />
            }
          }
        </section>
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
    /* La sección ocupa el resto del alto; el desplazamiento lo llevan sus grillas. */
    .contenido {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
    }
    .contenido > * {
      flex: 1;
      min-height: 0;
    }
  `,
})
export class NominaPagina {
  private readonly sesion = inject(SesionService);
  private readonly ruta = inject(ActivatedRoute);
  protected readonly encendida = computed(() => this.sesion.encendida('nomina'));
  private readonly vista = toSignal(this.ruta.queryParamMap.pipe(map((q) => q.get('vista'))), {
    initialValue: null,
  });

  /** Secciones que el usuario puede abrir (Retiro pide además ver empleados). */
  private readonly permitidas = computed(() =>
    SECCIONES_NOMINA.filter(
      (s) =>
        this.sesion.tiene(s.permiso) &&
        (s.clave !== 'retiro' || this.sesion.tiene('nomina.empleados.read')),
    ),
  );

  /** La sección elegida en el menú o, sin elegir (o sin permiso), la primera permitida. */
  protected readonly actual = computed<SeccionNomina | null>(() => {
    const p = this.permitidas();
    return p.find((s) => s.clave === this.vista()) ?? p[0] ?? null;
  });
}
