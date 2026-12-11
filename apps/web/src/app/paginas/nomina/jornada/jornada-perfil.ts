import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type JornadaEmpleado, NominaJornadaApi } from './jornada-api';

export const NOMBRES_DIA = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
];
/** Lunes primero, como se lee la semana. */
const ORDEN_DIA = [1, 2, 3, 4, 5, 6, 0];

interface FilaFranja {
  /** null: franja del perfil de horario (no se edita aquí). */
  rowid: number | null;
  orden: number;
  dia: string;
  numeroDia: number;
  desde: string;
  hasta: string;
  horas: number;
}

const minutos = (h: string) => {
  const [a, b] = h.split(':').map(Number);
  return (a ?? 0) * 60 + (b ?? 0);
};
const horasEntre = (desde: string, hasta: string) =>
  Math.round(((minutos(hasta) - minutos(desde)) / 60) * 100) / 100;
const horasTexto = (h: number) =>
  h.toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** Lo que se está escribiendo en el panel (id null: franja nueva). */
interface Edicion {
  id: number | null;
}

/**
 * Jornada horaria del empleado (la sección "Jornada horaria" de custom/nomina/admin/perfil_nomina.php):
 * franjas propias por día de la semana hábil, o un perfil de horario de integrosac si está
 * instalado; activar / desactivar y limpiar. La usan los turnos, las novedades y las vacaciones
 * para saber qué días y horas trabaja. Cada cambio queda en la auditoría de la pestaña (lo hace el
 * servidor). Permiso: nomina.liquidador.write (el de la pestaña Perfil de Nómina).
 *
 * Atajos: N nueva franja; en el panel, D día, I desde, F hasta y G guardar.
 */
@Component({
  selector: 'erp-jornada-perfil',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (datos(); as d) {
      <section class="tarjeta">
        <div class="cabecera">
          <p class="semana">
            Semana hábil: <strong>{{ d.schedule_config.semana_habil_label }}</strong>
            @if (d.schedule_config.dia_descanso_label; as dd) {
              · descanso <strong>{{ dd }}</strong>
            }
            · {{ horas(totalSemana()) }} h por semana
          </p>
          <mat-slide-toggle
            [checked]="activa()"
            [disabled]="ocupado()"
            (change)="activar($event.checked)"
            >Jornada activa</mat-slide-toggle
          >
          @if (d.profiles.length) {
            <mat-form-field class="perfil" subscriptSizing="dynamic">
              <mat-label>Horario</mat-label>
              <mat-select
                [value]="d.jornada?.fk_iac_profile ?? 0"
                [disabled]="ocupado()"
                (valueChange)="asignarPerfil($event)"
              >
                <mat-option [value]="0">Franjas propias</mat-option>
                @for (p of d.profiles; track p.rowid) {
                  <mat-option [value]="p.rowid">Perfil: {{ p.label }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          }
          <span class="espacio"></span>
          @if (!dePerfil()) {
            <button
              mat-flat-button
              type="button"
              erpAtajo="N"
              [disabled]="ocupado()"
              (click)="nueva()"
            >
              <mat-icon>add</mat-icon> Nueva franja
            </button>
          }
          @if (d.jornada) {
            <button mat-stroked-button type="button" [disabled]="ocupado()" (click)="reiniciar()">
              <mat-icon>restart_alt</mat-icon> Limpiar jornada
            </button>
          }
        </div>
        <div class="dias">
          @for (r of resumenDias(); track r.dia) {
            <span class="dia" [class.vacio]="!r.horas" [class.no-habil]="!r.habil">
              {{ r.corto }} <strong>{{ horas(r.horas) }} h</strong>
            </span>
          }
        </div>
        @if (dePerfil()) {
          <p class="ayuda">
            Usa el perfil de horario <strong>{{ d.jornada?.profile_label }}</strong> de control de
            acceso: las franjas se cambian allá. Agregar una franja propia o elegir "Franjas
            propias" deja de usarlo.
          </p>
        } @else if (!d.jornada) {
          <p class="ayuda">El empleado no tiene jornada: agregue su primera franja para crearla.</p>
        }
      </section>

      <div class="contenedor-grilla">
        <ejs-grid
          erpVistaGrilla="nomina-jornada-franjas"
          #vista="vistaGrilla"
          [dataSource]="filtradas()"
          locale="es"
          height="100%"
          [allowSorting]="true"
          [allowMultiSorting]="false"
          [allowFiltering]="true"
          [filterSettings]="{
            type: 'FilterBar',
            showFilterBarOperator: false,
            showFilterBarStatus: false,
          }"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
          [urlFila]="sinVentana"
          (clicFila)="alClicFila($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="filtros.filtros().size"
              (excel)="exportar(vista, 'excel')"
              (csv)="exportar(vista, 'csv')"
              (recargar)="cargar()"
              (quitarFiltros)="filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column
              field="orden"
              headerText="#"
              width="60"
              [visible]="false"
              [allowFiltering]="false"
            />
            <e-column field="dia" headerText="Día" width="140">
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="dia"
                  tipo="lista"
                  [opciones]="opcionesDia"
                  [filtros]="filtros"
                />
              </ng-template>
            </e-column>
            <e-column field="desde" headerText="Desde" width="110" [allowFiltering]="false" />
            <e-column field="hasta" headerText="Hasta" width="110" [allowFiltering]="false" />
            <e-column
              field="horas"
              headerText="Horas"
              width="100"
              type="number"
              textAlign="Right"
              format="N2"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="horas" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            @if (!dePerfil()) {
              <e-column
                headerText="Acciones"
                width="110"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-f>
                  <button
                    mat-icon-button
                    type="button"
                    matTooltip="Cambiar"
                    [attr.aria-label]="'Cambiar la franja del ' + f.dia"
                    (click)="$event.stopPropagation(); editar(f)"
                  >
                    <mat-icon>edit</mat-icon>
                  </button>
                  <button
                    mat-icon-button
                    type="button"
                    matTooltip="Eliminar"
                    [attr.aria-label]="'Eliminar la franja del ' + f.dia"
                    [disabled]="ocupado()"
                    (click)="$event.stopPropagation(); eliminar(f)"
                  >
                    <mat-icon>delete</mat-icon>
                  </button>
                </ng-template>
              </e-column>
            }
          </e-columns>
        </ejs-grid>
      </div>
    }

    @if (edicion(); as e) {
      <erp-panel-lateral
        [titulo]="e.id ? 'Cambiar franja' : 'Nueva franja'"
        subtitulo="Jornada horaria"
        (cerrar)="edicion.set(null)"
      >
        <div class="formulario">
          <mat-form-field>
            <mat-label>Día</mat-label>
            <mat-select erpAtajo="D" name="dia" [(ngModel)]="dia">
              @for (n of diasPermitidos(); track n) {
                <mat-option [value]="n">{{ nombreDia(n) }}</mat-option>
              }
            </mat-select>
            <mat-hint>Solo los días de la semana hábil del empleado.</mat-hint>
          </mat-form-field>
          <div class="horas">
            <mat-form-field>
              <mat-label>Desde</mat-label>
              <input matInput type="time" erpAtajo="I" name="desde" [(ngModel)]="desde" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Hasta</mat-label>
              <input matInput type="time" erpAtajo="F" name="hasta" [(ngModel)]="hasta" />
            </mat-form-field>
          </div>
          <p class="ayuda">
            @if (franjaValida()) {
              {{ horas(horasPanel()) }} h. Una franja no puede cruzarse con otra del mismo día ni
              pasar de la medianoche.
            } @else {
              La franja debe terminar después de empezar, el mismo día.
            }
          </p>
          @if (errorPanel(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
          <div class="acciones">
            <button
              mat-flat-button
              type="button"
              erpAtajo="G"
              [disabled]="ocupado() || !franjaValida() || dia === null"
              (click)="guardar(e)"
            >
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
          @if (ocupado()) {
            <mat-progress-bar mode="indeterminate" />
          }
        </div>
      </erp-panel-lateral>
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: 100%;
      min-height: 28rem;
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1.25rem;
    }
    .semana {
      margin: 0;
    }
    .perfil {
      width: 16rem;
    }
    .espacio {
      flex: 1;
    }
    .dias {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-top: 0.75rem;
    }
    .dia {
      padding: 0.25rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      font-size: 0.85rem;
    }
    .dia.vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .dia.no-habil {
      opacity: 0.5;
      text-decoration: line-through;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      color: var(--mat-sys-error);
    }
    .ayuda {
      margin: 0.5rem 0 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.5rem 0;
    }
    .horas {
      display: flex;
      gap: 1rem;
    }
    .horas mat-form-field {
      flex: 1;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class JornadaPerfil implements OnInit {
  private readonly api = inject(NominaJornadaApi);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  readonly idUsuario = input.required<number>();

  protected readonly datos = signal<JornadaEmpleado | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly sinVentana = (): string | null => null;
  protected readonly horas = horasTexto;
  protected readonly nombreDia = (n: number) => NOMBRES_DIA[n] ?? String(n);
  protected readonly opcionesDia: OpcionFiltro[] = ORDEN_DIA.map((n) => ({
    valor: NOMBRES_DIA[n]!,
    texto: NOMBRES_DIA[n]!,
  }));
  protected readonly filtros = new FiltrosGrilla();

  protected readonly activa = computed(() => this.datos()?.jornada?.active === 1);
  protected readonly dePerfil = computed(() => !!this.datos()?.jornada?.fk_iac_profile);
  protected readonly diasPermitidos = computed(() =>
    ORDEN_DIA.filter((d) => this.datos()?.allowedDays.includes(d)),
  );

  /** Franjas propias, o las del perfil (los eventos del calendario sin el almuerzo). */
  protected readonly franjas = computed<FilaFranja[]>(() => {
    const d = this.datos();
    if (!d) return [];
    const fila = (rowid: number | null, dia: number, desde: string, hasta: string): FilaFranja => ({
      rowid,
      orden: ORDEN_DIA.indexOf(dia) * 10000 + minutos(desde),
      dia: NOMBRES_DIA[dia] ?? String(dia),
      numeroDia: dia,
      desde,
      hasta,
      horas: horasEntre(desde, hasta),
    });
    const filas = this.dePerfil()
      ? d.fcEvents
          .filter((e) => !('esDescanso' in e.extendedProps))
          .flatMap((e) => e.daysOfWeek.map((dia) => fila(null, dia, e.startTime, e.endTime)))
      : d.segments.map((s) => fila(s.rowid, s.day_of_week, s.time_start, s.time_end));
    return filas.sort((a, b) => a.orden - b.orden);
  });
  protected readonly filtradas = computed(() =>
    this.franjas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly resumenDias = computed(() => {
    const permitidos = this.datos()?.allowedDays ?? [];
    return ORDEN_DIA.map((dia) => ({
      dia,
      corto: (NOMBRES_DIA[dia] ?? '').slice(0, 3),
      habil: permitidos.includes(dia),
      horas: this.franjas()
        .filter((f) => f.numeroDia === dia)
        .reduce((s, f) => s + f.horas, 0),
    }));
  });
  protected readonly totalSemana = computed(() => this.franjas().reduce((s, f) => s + f.horas, 0));

  protected readonly edicion = signal<Edicion | null>(null);
  protected dia: number | null = null;
  protected desde = '';
  protected hasta = '';
  protected franjaValida(): boolean {
    return (
      /^\d{2}:\d{2}$/.test(this.desde) &&
      /^\d{2}:\d{2}$/.test(this.hasta) &&
      this.hasta > this.desde
    );
  }
  protected horasPanel(): number {
    return horasEntre(this.desde, this.hasta);
  }

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  async cargar(): Promise<void> {
    await this.hacer(() => this.api.jornada(this.idUsuario()));
  }

  /** Ejecuta un cambio; la respuesta es la jornada completa como quedó. */
  private async hacer(
    accion: () => Promise<JornadaEmpleado>,
    mensaje?: string,
    enPanel = false,
  ): Promise<boolean> {
    this.ocupado.set(true);
    (enPanel ? this.errorPanel : this.error).set(null);
    try {
      this.datos.set(await accion());
      if (mensaje) this.snack.open(mensaje, 'Cerrar', { duration: 4000 });
      return true;
    } catch (e) {
      (enPanel ? this.errorPanel : this.error).set(this.mensaje(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  /** El 422 de asignar un perfil trae los días en conflicto. */
  private mensaje(e: unknown): string {
    if (e instanceof HttpErrorResponse && e.status === 422) {
      const c = e.error as { conflicting_days?: number[]; message?: string } | null;
      const dias = (c?.conflicting_days ?? []).map((d) => NOMBRES_DIA[d] ?? d).join(', ');
      return `${c?.message ?? 'El perfil no cabe en la semana hábil.'}${dias ? ` Días: ${dias}.` : ''}`;
    }
    return mensajeDeError(e);
  }

  protected nueva(): void {
    this.dia = this.diasPermitidos()[0] ?? null;
    this.desde = '08:00';
    this.hasta = '12:00';
    this.errorPanel.set(null);
    this.edicion.set({ id: null });
  }

  protected editar(f: FilaFranja): void {
    if (f.rowid === null) return;
    this.dia = f.numeroDia;
    this.desde = f.desde;
    this.hasta = f.hasta;
    this.errorPanel.set(null);
    this.edicion.set({ id: f.rowid });
  }

  protected alClicFila(e: { rowData?: unknown }): void {
    const f = e.rowData as FilaFranja | undefined;
    if (f && !this.ocupado()) this.editar(f);
  }

  protected async guardar(e: Edicion): Promise<void> {
    if (this.dia === null) return;
    const datos = { day_of_week: this.dia, time_start: this.desde, time_end: this.hasta };
    const ok = await this.hacer(
      () =>
        e.id === null
          ? this.api.agregarFranja(this.idUsuario(), datos)
          : this.api.modificarFranja(this.idUsuario(), e.id, datos),
      e.id === null ? 'Franja agregada' : 'Franja cambiada',
      true,
    );
    if (ok) this.edicion.set(null);
  }

  protected async eliminar(f: FilaFranja): Promise<void> {
    if (f.rowid === null) return;
    const id = f.rowid;
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar franja',
      mensaje: `¿Eliminar la franja del ${f.dia.toLowerCase()} de ${f.desde} a ${f.hasta}?`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (si)
      await this.hacer(() => this.api.eliminarFranja(this.idUsuario(), id), 'Franja eliminada');
  }

  protected async activar(activa: boolean): Promise<void> {
    const ok = await this.hacer(
      () => this.api.activarJornada(this.idUsuario(), activa),
      activa ? 'Jornada activada' : 'Jornada desactivada',
    );
    // El interruptor vuelve a lo que diga el servidor
    if (!ok) this.datos.set(this.datos() ? { ...this.datos()! } : null);
  }

  protected async asignarPerfil(id: number): Promise<void> {
    const ok = await this.hacer(
      () => this.api.asignarPerfilHorario(this.idUsuario(), id || null),
      id ? 'Perfil de horario asignado' : 'Ahora usa franjas propias',
    );
    if (!ok) this.datos.set(this.datos() ? { ...this.datos()! } : null);
  }

  protected async reiniciar(): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Limpiar jornada',
      mensaje: '¿Quitar todas las franjas y el perfil de horario del empleado?',
      aceptar: 'Limpiar',
      peligro: true,
    });
    if (si) await this.hacer(() => this.api.reiniciarJornada(this.idUsuario()), 'Jornada limpia');
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filtradas().map(({ dia, desde, hasta, horas }) => ({ dia, desde, hasta, horas })),
      `nomina-jornada-${this.idUsuario()}`,
    );
  }
}
