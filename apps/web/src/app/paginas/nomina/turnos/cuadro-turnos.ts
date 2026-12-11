import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  FreezeService,
  GridComponent,
  GridModule,
  PageService,
  ResizeService,
  SortService,
  ToolbarService,
  type RecordClickEventArgs,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type AsignacionTurno, type CambioCeldaTurno, type ConceptoTurno, type DiaTurnos, type ExcesoEmpleadoTurnos, type MarcacionTurnos, NominaTurnosApi, type PeriodoTurnos, type SemanaMesTurnos } from './turnos-api';

const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];
const DIA_LARGO: Record<string, string> = {
  Lu: 'Lunes',
  Ma: 'Martes',
  Mi: 'Miércoles',
  Ju: 'Jueves',
  Vi: 'Viernes',
  Sa: 'Sábado',
  Do: 'Domingo',
};
/** Vacación, incapacidad, licencia e inasistencia: solo las completa el registro de la novedad. */
const SOLO_AUTOMATICOS = new Set(['V', 'I', 'L', 'X']);

/** Campo de la grilla para un día: Syncfusion no acepta guiones ni puntos en el nombre. */
const clave = (fecha: string) => `d${fecha.replaceAll('-', '')}`;

/** Una fila del cuadro: el empleado y, por cada día del período, su turno (o null). */
interface FilaCuadro {
  id: number;
  empleado: string;
  rol: string;
  idRol: number | null;
  /** Horas de los turnos laborables (las manuales si las hay). */
  horas: number;
  /** Semanas que pasan del límite de horas, con su texto. */
  excesos: string[];
  [dia: string]: unknown;
}

interface Celda {
  fila: FilaCuadro;
  dia: DiaTurnos;
  turno: AsignacionTurno | null;
}

const numero = (t: string | null | undefined) => Number(t ?? 0) || 0;
const horasTexto = (h: number) =>
  h.toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const ddmm = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}`;
const fechaLarga = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;

/**
 * Cuadro de turnos rotativos (la pantalla "Turnos" de custom/nomina): una fila por empleado
 * rotativo y una columna por día del período (semana, quincena o mes según TIPO_NOMINA). Al
 * abrir el período, con permiso de edición, se crea y se completan los F (domingos y festivos) y
 * los días de vacaciones, incapacidades, licencias e inasistencias registradas; nunca se pisa lo ya
 * cargado. Un período vinculado no se edita. Ver: nomina.turnos.read; editar: nomina.turnos.write.
 *
 * Atajos: P / S período anterior / siguiente, A año, M mes, Q quincena o semana, O rol, U vincular
 * o desvincular, X limpiar. En la grilla las flechas mueven la casilla y Enter (o clic) abre el
 * panel del día: O concepto, G guardar, Q quitar el turno, I / F horas manuales, H guardarlas y
 * S quitarlas, T confirmar que trabajó sin fichar. Clic o Enter en el nombre abre su exceso
 * semanal: W semana, H horas, N nota y G confirmar.
 */
@Component({
  selector: 'erp-cuadro-turnos',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [
    PageService,
    SortService,
    FilterService,
    ToolbarService,
    FreezeService,
    ResizeService,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cabecera">
      <button
        mat-icon-button
        type="button"
        erpAtajo="P"
        erpAtajoEtiqueta="Período anterior"
        matTooltip="Período anterior"
        aria-label="Período anterior"
        [disabled]="cargando() || !periodo()"
        (click)="mover(-1)"
      >
        <mat-icon>chevron_left</mat-icon>
      </button>
      <mat-form-field class="anio" subscriptSizing="dynamic">
        <mat-label>Año</mat-label>
        <input
          matInput
          erpAtajo="A"
          type="number"
          min="2000"
          max="2100"
          [ngModel]="anio()"
          (change)="cambiarAnio($any($event.target).value)"
        />
      </mat-form-field>
      <mat-form-field class="mes" subscriptSizing="dynamic">
        <mat-label>Mes</mat-label>
        <mat-select erpAtajo="M" [value]="mes()" (selectionChange)="cambiarMes($event.value)">
          @for (m of meses; track $index) {
            <mat-option [value]="$index + 1">{{ m }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      @if (tipoNomina() !== 3) {
        <mat-form-field class="sub" subscriptSizing="dynamic">
          <mat-label>{{ tipoNomina() === 1 ? 'Semana' : 'Quincena' }}</mat-label>
          <mat-select
            erpAtajo="Q"
            [value]="subperiodo()"
            (selectionChange)="cambiarSub($event.value)"
          >
            @if (tipoNomina() === 1) {
              @for (s of semanas(); track s.numero) {
                <mat-option [value]="s.numero">{{ s.numero }} · {{ s.label }}</mat-option>
              }
            } @else {
              <mat-option [value]="1">Primera (1 – 15)</mat-option>
              <mat-option [value]="2">Segunda (16 – fin)</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      <button
        mat-icon-button
        type="button"
        erpAtajo="S"
        erpAtajoEtiqueta="Período siguiente"
        matTooltip="Período siguiente"
        aria-label="Período siguiente"
        [disabled]="cargando() || !periodo()"
        (click)="mover(1)"
      >
        <mat-icon>chevron_right</mat-icon>
      </button>
      <mat-form-field class="rol" subscriptSizing="dynamic">
        <mat-label>Rol</mat-label>
        <mat-select erpAtajo="O" [value]="rol()" (selectionChange)="rol.set($event.value)">
          <mat-option [value]="0">Todos los roles</mat-option>
          @for (r of rolesDelCuadro(); track r.id) {
            <mat-option [value]="r.id">{{ r.descripcion }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      @if (periodo(); as p) {
        <span class="estado" [class.vinculado]="p.vinculado">
          <mat-icon>{{ p.vinculado ? 'lock' : 'edit_calendar' }}</mat-icon>
          {{ p.vinculado ? 'Vinculado a la nómina' : 'Borrador' }}
        </span>
        <span class="espacio"></span>
        @if (puedeEditar()) {
          <button
            mat-stroked-button
            type="button"
            erpAtajo="X"
            [disabled]="ocupado() || p.vinculado"
            (click)="limpiar(p)"
          >
            <mat-icon>layers_clear</mat-icon> Limpiar
          </button>
          <button
            mat-flat-button
            type="button"
            erpAtajo="U"
            [disabled]="ocupado()"
            (click)="vincular(p)"
          >
            <mat-icon>{{ p.vinculado ? 'lock_open' : 'lock' }}</mat-icon>
            {{ p.vinculado ? 'Desvincular' : 'Vincular' }}
          </button>
        }
      }
    </div>
    @if (periodo(); as p) {
      <p class="ayuda">
        {{ fechaLarga(p.periodo_inicio) }} a {{ fechaLarga(p.periodo_fin) }} ·
        {{ filtradas().length }} empleado(s) rotativo(s) · límite {{ p.limite_horas_semanal }} h por
        semana
        @if (conExceso() > 0) {
          · <strong class="alerta">{{ conExceso() }} con semanas por encima del límite</strong>
        }
        @if (!puedeEditar()) {
          · Solo lectura: sin permiso de edición no se generan los F ni las novedades.
        }
      </p>
    }
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <!-- Una grilla por período: Syncfusion no rehace las columnas si cambian después de crearse -->
    @for (p of periodos(); track p.periodo_inicio + p.periodo_fin) {
      <div class="contenedor-grilla" [class.cargando]="cargando()">
        <ejs-grid
          [erpVistaGrilla]="'nomina-turnos-cuadro-' + p.dias.length"
          #vistaG="vistaGrilla"
          [dataSource]="filtradas()"
          locale="es"
          height="100%"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200] }"
          [allowSorting]="true"
          [allowMultiSorting]="false"
          [allowFiltering]="true"
          [filterSettings]="{
            type: 'FilterBar',
            showFilterBarOperator: false,
            showFilterBarStatus: false,
          }"
          [allowResizing]="true"
          [showColumnChooser]="true"
          [frozenColumns]="1"
          [selectionSettings]="{ mode: 'Cell', type: 'Single' }"
          gridLines="Both"
          [enableHover]="true"
          (recordClick)="alClic($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaG"
              [filtrosActivos]="filtros.filtros().size"
              (excel)="exportar(vistaG, 'excel')"
              (csv)="exportar(vistaG, 'csv')"
              (recargar)="recargar()"
              (quitarFiltros)="filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="empleado" headerText="Empleado" width="200">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="empleado" tipo="texto" [filtros]="filtros" />
              </ng-template>
              <ng-template #template let-data>
                <span class="empleado">
                  {{ data.empleado }}
                  @if (data.excesos.length) {
                    <mat-icon class="alerta" [matTooltip]="data.excesos.join('\\n')">
                      warning
                    </mat-icon>
                  }
                </span>
              </ng-template>
            </e-column>
            <e-column field="rol" headerText="Rol" width="150" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="rol"
                  tipo="lista"
                  [opciones]="opcionesRol()"
                  [filtros]="filtros"
                />
              </ng-template>
            </e-column>
            <e-column
              field="horas"
              headerText="Horas"
              width="85"
              type="number"
              textAlign="Right"
              format="N1"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="horas" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            @for (d of p.dias; track d.fecha) {
              <e-column
                [field]="clave(d.fecha)"
                [headerText]="d.dow + ' ' + d.fecha.slice(8, 10)"
                width="62"
                textAlign="Center"
                headerTextAlign="Center"
                [allowFiltering]="false"
                [allowSorting]="false"
                [customAttributes]="{ class: d.tipo_dia === 'normal' ? 'dia' : 'dia-festivo' }"
              >
                <ng-template #headerTemplate>
                  <span
                    class="cabeza-dia"
                    [class.festivo]="d.tipo_dia !== 'normal'"
                    [matTooltip]="d.festivo_nombre ?? ''"
                    >{{ d.dow }}<br />{{ d.fecha.slice(8, 10) }}</span
                  >
                </ng-template>
                <ng-template #template let-data>
                  @let a = turnoDe(data, d.fecha);
                  @if (a) {
                    <span
                      class="turno"
                      [class.bloqueada]="a.bloqueada"
                      [style.background]="a.color || '#607d8b'"
                      [matTooltip]="descripcionTurno(a)"
                    >
                      {{ a.codigo }}
                      @if (a.horas_manual !== null) {
                        <sup>m</sup>
                      }
                    </span>
                  } @else {
                    <span class="vacia">·</span>
                  }
                </ng-template>
              </e-column>
            }
          </e-columns>
        </ejs-grid>
      </div>
    }

    @if (celda(); as c) {
      <erp-panel-lateral
        [titulo]="c.fila.empleado"
        [subtitulo]="tituloDia(c.dia)"
        (cerrar)="cerrarPanel()"
      >
        <div class="formulario">
          @if (c.turno; as a) {
            <p class="actual">
              <span class="turno" [style.background]="a.color || '#607d8b'">{{ a.codigo }}</span>
              {{ a.descripcion || 'Sin descripción' }} · {{ horas(numero(a.horas)) }} h
              @if (a.hora_inicio) {
                · {{ a.hora_inicio }} – {{ a.hora_fin }}
              }
            </p>
            @if (a.horas_manual !== null) {
              <p class="ayuda">
                Horas manuales: {{ a.horas_manual_inicio }} – {{ a.horas_manual_fin }} ({{
                  horas(numero(a.horas_manual))
                }}
                h)
              </p>
            }
            @if (a.bloqueada) {
              <p class="aviso">
                <mat-icon>lock</mat-icon> Viene de una novedad registrada; se cambia desde la
                pestaña Novedades.
              </p>
            }
          } @else {
            <p class="ayuda">Sin turno asignado.</p>
          }
          @if (periodo()?.vinculado) {
            <p class="aviso">
              <mat-icon>lock</mat-icon> El período está vinculado a la nómina; para cambiarlo,
              desvincúlelo.
            </p>
          }

          @if (editable(c)) {
            <mat-form-field>
              <mat-label>Concepto</mat-label>
              <mat-select
                erpAtajo="O"
                [value]="conceptoElegido()"
                (selectionChange)="conceptoElegido.set($event.value)"
              >
                @for (k of conceptosCelda(); track k.id) {
                  <mat-option [value]="k.id">
                    {{ k.codigo }} · {{ k.descripcion || 'Sin descripción' }} ({{
                      horas(numero(k.horas))
                    }}
                    h)
                  </mat-option>
                }
              </mat-select>
              <mat-hint
                >Vacaciones, incapacidades, licencias e inasistencias se completan solas desde
                Novedades.</mat-hint
              >
            </mat-form-field>
            <div class="acciones">
              @if (c.turno) {
                <button
                  mat-stroked-button
                  type="button"
                  erpAtajo="Q"
                  [disabled]="ocupado()"
                  (click)="quitar(c)"
                >
                  <mat-icon>delete</mat-icon> Quitar turno
                </button>
              }
              <button
                mat-flat-button
                type="button"
                erpAtajo="G"
                [disabled]="
                  ocupado() || !conceptoElegido() || conceptoElegido() === c.turno?.fk_turno_tipo
                "
                (click)="guardar(c)"
              >
                <mat-icon>save</mat-icon> Guardar turno
              </button>
            </div>
          }

          @if (c.turno && puedeEditar() && !periodo()?.vinculado) {
            <h3>Horas trabajadas a mano</h3>
            <p class="ayuda">
              Para cuando alguien trabajó un día sin cambiarle el concepto (por ejemplo, un F).
            </p>
            <div class="horas">
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>Desde</mat-label>
                <input matInput erpAtajo="I" type="time" name="desde" [(ngModel)]="manualDesde" />
              </mat-form-field>
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>Hasta</mat-label>
                <input matInput erpAtajo="F" type="time" name="hasta" [(ngModel)]="manualHasta" />
              </mat-form-field>
            </div>
            <div class="acciones">
              @if (c.turno.horas_manual !== null) {
                <button
                  mat-stroked-button
                  type="button"
                  erpAtajo="S"
                  [disabled]="ocupado()"
                  (click)="horasManuales(c, '', '')"
                >
                  <mat-icon>backspace</mat-icon> Quitar horas
                </button>
              }
              <button
                mat-flat-button
                type="button"
                erpAtajo="H"
                [disabled]="ocupado() || !manualDesde || !manualHasta"
                (click)="horasManuales(c, manualDesde, manualHasta)"
              >
                <mat-icon>schedule</mat-icon> Guardar horas
              </button>
            </div>
          }

          <h3>Marcaciones del día</h3>
          @if (marcaciones().length === 0) {
            <p class="ayuda">Sin marcaciones en integrostime.</p>
          } @else {
            <ul class="historial">
              @for (m of marcaciones(); track $index) {
                <li>
                  <strong>{{ m.tipo_label }}</strong> {{ m.fecha_hora }}
                  <span class="ayuda"
                    >· {{ m.origen || 'sin origen' }}
                    @if (m.observaciones) {
                      · {{ m.observaciones }}
                    }
                  </span>
                </li>
              }
            </ul>
          }
          @if (c.turno?.es_laborable && !c.turno?.fichado && !c.turno?.bloqueada) {
            @if (c.turno?.confirmado_sin_fichaje) {
              <p class="aviso"><mat-icon>task_alt</mat-icon> Confirmado: trabajó sin fichar.</p>
            } @else if (puedeEditar() && !periodo()?.vinculado) {
              <div class="acciones">
                <button
                  mat-stroked-button
                  type="button"
                  erpAtajo="T"
                  [disabled]="ocupado()"
                  (click)="confirmarSinFichaje(c)"
                >
                  <mat-icon>task_alt</mat-icon> Sí trabajó (sin fichaje)
                </button>
              </div>
            }
          }

          @if (errorPanel(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
          @if (ocupado()) {
            <mat-progress-bar mode="indeterminate" />
          }

          <h3>Historial del día</h3>
          @if (historial().length === 0) {
            <p class="ayuda">Sin cambios registrados.</p>
          } @else {
            <ul class="historial">
              @for (h of historial(); track $index) {
                <li>
                  <strong>{{ h.accion_label }}</strong>
                  {{ h.codigo_anterior ?? '' }}
                  @if (h.codigo_anterior && h.codigo_nuevo) {
                    →
                  }
                  {{ h.codigo_nuevo ?? '' }}
                  <span class="ayuda">· {{ h.usuario || 'Sin usuario' }} · {{ h.fecha_hora }}</span>
                </li>
              }
            </ul>
          }
        </div>
      </erp-panel-lateral>
    }

    @if (exceso(); as x) {
      <erp-panel-lateral
        [titulo]="x.fila.empleado"
        subtitulo="Exceso semanal"
        (cerrar)="exceso.set(null)"
      >
        <div class="formulario">
          @if (!x.datos) {
            <mat-progress-bar mode="indeterminate" />
          } @else {
            <p class="ayuda">
              Semanas que tocan el período. Pasa del límite ({{ x.datos.limite }} h) lo trabajado de
              lunes a domingo; nómina confirma cuántas de esas horas se pagan como extra.
            </p>
            @for (s of x.datos.semanas; track s.semana_inicio) {
              <div class="semana" [class.con-exceso]="numero(s.exceso) > 0">
                <strong>{{ fechaLarga(s.semana_inicio) }} – {{ fechaLarga(s.semana_fin) }}</strong>
                <span
                  >Programadas {{ horas(numero(s.programadas)) }} h · trabajadas
                  {{ horas(numero(s.trabajadas)) }} h · exceso
                  <strong>{{ horas(numero(s.exceso)) }} h</strong></span
                >
                @if (s.confirmado; as k) {
                  <span class="ayuda"
                    >Confirmadas {{ horas(numero(k.horas)) }} h por {{ k.usuario }}
                    @if (k.fecha) {
                      el {{ k.fecha }}
                    }
                    @if (k.nota) {
                      · {{ k.nota }}
                    }
                  </span>
                  @if (s.cambio) {
                    <span class="alerta">El exceso cambió después de confirmarlo.</span>
                  }
                }
                @for (d of s.diasNoCuentan; track d.fecha) {
                  <span class="ayuda">{{ fechaLarga(d.fecha) }} no cuenta: {{ d.motivo }}</span>
                }
              </div>
            } @empty {
              <p class="ayuda">Sin turnos laborables en esas semanas.</p>
            }
            @if (puedeEditar() && semanasConExceso().length > 0) {
              <h3>Confirmar horas extra</h3>
              <mat-form-field>
                <mat-label>Semana</mat-label>
                <mat-select
                  erpAtajo="W"
                  [value]="semanaElegida()"
                  (selectionChange)="elegirSemana($event.value)"
                >
                  @for (s of semanasConExceso(); track s.semana_inicio) {
                    <mat-option [value]="s.semana_inicio"
                      >{{ fechaLarga(s.semana_inicio) }} ({{ horas(numero(s.exceso)) }} h de
                      exceso)</mat-option
                    >
                  }
                </mat-select>
              </mat-form-field>
              <mat-form-field>
                <mat-label>Horas que se pagan como extra</mat-label>
                <input
                  matInput
                  erpAtajo="H"
                  name="horasExceso"
                  inputmode="decimal"
                  (focus)="$any($event.target).select()"
                  [(ngModel)]="horasExceso"
                />
                <mat-hint>0 deja registrado que no se pagan.</mat-hint>
              </mat-form-field>
              <mat-form-field>
                <mat-label>Nota</mat-label>
                <input
                  matInput
                  erpAtajo="N"
                  name="notaExceso"
                  maxlength="255"
                  [(ngModel)]="notaExceso"
                />
              </mat-form-field>
              <div class="acciones">
                <button
                  mat-flat-button
                  type="button"
                  erpAtajo="G"
                  [disabled]="ocupado() || !semanaElegida() || !horasExcesoValidas()"
                  (click)="confirmarExceso(x.fila)"
                >
                  <mat-icon>check</mat-icon> Confirmar
                </button>
              </div>
            }
          }
          @if (errorPanel(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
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
      min-height: 0;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 0.75rem;
    }
    .anio {
      width: 6.5rem;
    }
    .mes {
      width: 9.5rem;
    }
    .sub {
      width: 13rem;
    }
    .rol {
      width: 14rem;
    }
    .espacio {
      flex: 1;
    }
    .estado {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.25rem 0.5rem;
      background: var(--mat-sys-surface-container-high);
    }
    .estado.vinculado {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      color: var(--mat-sys-error);
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .alerta {
      color: #b26a00;
    }
    .empleado {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
    }
    .empleado mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
    }
    .turno {
      display: inline-block;
      min-width: 2rem;
      padding: 0.1rem 0.25rem;
      color: #fff;
      font-weight: 600;
      text-align: center;
    }
    .turno.bloqueada {
      outline: 2px dashed rgba(0, 0, 0, 0.45);
      outline-offset: -2px;
    }
    .turno sup {
      font-weight: 400;
    }
    .cabeza-dia {
      display: inline-block;
      line-height: 1.1;
      text-align: center;
    }
    .cabeza-dia.festivo {
      color: #b71c1c;
    }
    .vacia {
      color: var(--mat-sys-outline);
    }
    :host ::ng-deep td.e-rowcell.dia-festivo {
      background-color: rgba(183, 28, 28, 0.06);
    }
    :host ::ng-deep td.e-rowcell.dia,
    :host ::ng-deep td.e-rowcell.dia-festivo {
      padding: 0.25rem 0.125rem;
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.5rem 0;
    }
    .formulario h3 {
      margin: 0.5rem 0 0;
      font-size: 1rem;
    }
    .actual {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
    }
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .horas {
      display: flex;
      gap: 0.75rem;
    }
    .horas mat-form-field {
      flex: 1;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
    .semana {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      padding: 0.5rem;
      background: var(--mat-sys-surface-container);
    }
    .semana.con-exceso {
      border-left: 3px solid #b26a00;
    }
    .historial {
      margin: 0;
      padding-left: 1.25rem;
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
  `,
})
export class CuadroTurnos {
  private readonly api = inject(NominaTurnosApi);
  private readonly sesion = inject(SesionService);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly grilla = viewChild(GridComponent);

  protected readonly meses = MESES;
  protected readonly clave = clave;
  protected readonly horas = horasTexto;
  protected readonly numero = numero;
  protected readonly fechaLarga = fechaLarga;

  protected readonly periodo = signal<PeriodoTurnos | null>(null);
  /** El período como lista, para recrear la grilla cuando cambian los días. */
  protected readonly periodos = computed(() => {
    const p = this.periodo();
    return p ? [p] : [];
  });
  protected readonly tipoNomina = computed(() => this.periodo()?.tipo_nomina ?? 2);
  protected readonly anio = signal(new Date().getFullYear());
  protected readonly mes = signal(new Date().getMonth() + 1);
  protected readonly subperiodo = signal<number | null>(null);
  protected readonly semanas = signal<SemanaMesTurnos[]>([]);
  /** Rol que se muestra (0: todos); también el que se limpia. */
  protected readonly rol = signal(0);

  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly puedeEditar = computed(() => this.sesion.tiene('nomina.turnos.write'));

  protected readonly filtros = new FiltrosGrilla();
  private readonly filas = computed<FilaCuadro[]>(() => {
    const p = this.periodo();
    if (!p) return [];
    const porEmpleado = new Map<number, AsignacionTurno[]>();
    for (const a of p.asignaciones) {
      const l = porEmpleado.get(a.fk_user) ?? [];
      l.push(a);
      porEmpleado.set(a.fk_user, l);
    }
    return p.empleados.map((e) => {
      const fila: FilaCuadro = {
        id: e.id,
        empleado: e.nombre,
        rol: e.rol_descripcion ?? 'Sin rol',
        idRol: e.fk_rol,
        horas: 0,
        excesos: (p.excesos_semana[String(e.id)] ?? []).map(
          (s) =>
            `Semana ${ddmm(s.semana_inicio)} – ${ddmm(s.semana_fin)}: ${horasTexto(numero(s.programadas))} h programadas` +
            (s.confirmado ? ` (confirmadas ${horasTexto(numero(s.confirmado.horas))} h)` : ''),
        ),
      };
      for (const a of porEmpleado.get(e.id) ?? []) {
        fila[clave(a.fecha)] = a;
        if (a.es_laborable || a.horas_manual !== null) {
          fila.horas += numero(a.horas_manual ?? a.horas);
        }
      }
      return fila;
    });
  });
  protected readonly rolesDelCuadro = computed(() => {
    const vistos = new Map<number, string>();
    for (const e of this.periodo()?.empleados ?? []) {
      if (e.fk_rol !== null) vistos.set(e.fk_rol, e.rol_descripcion ?? `Rol ${e.fk_rol}`);
    }
    return [...vistos].map(([id, descripcion]) => ({ id, descripcion }));
  });
  protected readonly opcionesRol = computed<OpcionFiltro[]>(() =>
    [...new Set(this.filas().map((f) => f.rol))].map((r) => ({ valor: r, texto: r })),
  );
  protected readonly filtradas = computed(() =>
    this.filas().filter(
      (f) =>
        (this.rol() === 0 || f.idRol === this.rol()) &&
        this.filtros.cumple(f as unknown as Record<string, unknown>),
    ),
  );
  protected readonly conExceso = computed(
    () => this.filtradas().filter((f) => f.excesos.length > 0).length,
  );

  protected readonly celda = signal<Celda | null>(null);
  protected readonly historial = signal<CambioCeldaTurno[]>([]);
  protected readonly conceptoElegido = signal<number | null>(null);
  protected readonly conceptosCelda = signal<ConceptoTurno[]>([]);
  private readonly conceptosPorRol = new Map<number, ConceptoTurno[]>();
  protected manualDesde = '';
  protected manualHasta = '';
  protected readonly marcaciones = signal<MarcacionTurnos[]>([]);

  protected readonly exceso = signal<{
    fila: FilaCuadro;
    datos: ExcesoEmpleadoTurnos | null;
  } | null>(null);
  protected readonly semanasConExceso = computed(() =>
    (this.exceso()?.datos?.semanas ?? []).filter((s) => numero(s.exceso) > 0),
  );
  protected readonly semanaElegida = signal<string | null>(null);
  protected horasExceso = '';
  protected notaExceso = '';

  constructor() {
    inject(Syncfusion).preparar();
    void this.cargar();
    // Enter en una casilla del día abre su panel (fase de captura: Syncfusion usa Enter para bajar)
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const teclado = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('input, textarea, button, erp-panel-lateral')) return;
      const td = t?.closest?.('td.e-rowcell');
      const g = this.grilla();
      if (!td || !g) return;
      const info = g.getRowInfo(td);
      const campo = (info.column as { field?: string } | undefined)?.field;
      if (!info.rowData || !campo) return;
      e.preventDefault();
      e.stopPropagation();
      this.abrirCelda(info.rowData as FilaCuadro, campo);
    };
    afterNextRender(() => host.addEventListener('keydown', teclado, true));
    inject(DestroyRef).onDestroy(() => host.removeEventListener('keydown', teclado, true));
  }

  /** Abre el período pedido (sin parámetros, el actual) y deja los selectores en él. */
  private async cargar(p?: { anio: number; mes: number; subperiodo: number | null }) {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.abrirPeriodoTurnos(p);
      if (r.tipo_nomina === 1 && (r.anio !== this.anio() || r.mes !== this.mes() || !p)) {
        this.semanas.set(await this.api.semanasMesTurnos(r.anio, r.mes));
      }
      this.anio.set(r.anio);
      this.mes.set(r.mes);
      this.subperiodo.set(r.subperiodo);
      this.periodo.set(r);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  private actual() {
    return { anio: this.anio(), mes: this.mes(), subperiodo: this.subperiodo() };
  }

  protected recargar(): Promise<void> {
    return this.cargar(this.actual());
  }

  protected cambiarAnio(valor: string): void {
    const a = Math.trunc(Number(valor));
    if (!a || a < 2000 || a > 2100) return;
    void this.irA(a, this.mes(), this.tipoNomina() === 3 ? null : 1);
  }

  protected cambiarMes(m: number): void {
    void this.irA(this.anio(), m, this.tipoNomina() === 3 ? null : 1);
  }

  protected cambiarSub(s: number): void {
    void this.cargar({ anio: this.anio(), mes: this.mes(), subperiodo: s });
  }

  private async irA(anio: number, mes: number, sub: number | null): Promise<void> {
    if (this.tipoNomina() === 1) this.semanas.set(await this.api.semanasMesTurnos(anio, mes));
    await this.cargar({ anio, mes, subperiodo: sub });
  }

  /** Período anterior o siguiente: otra semana / quincena o, al pasar el borde, otro mes. */
  protected async mover(paso: -1 | 1): Promise<void> {
    let anio = this.anio();
    let mes = this.mes();
    let sub = this.subperiodo();
    const ultimoSub = this.tipoNomina() === 2 ? 2 : this.semanas().length;
    const cambiarMes = () => {
      mes += paso;
      if (mes === 0) {
        mes = 12;
        anio--;
      } else if (mes === 13) {
        mes = 1;
        anio++;
      }
    };
    if (this.tipoNomina() === 3 || sub === null) {
      cambiarMes();
      return this.irA(anio, mes, null);
    }
    sub += paso;
    if (sub >= 1 && sub <= ultimoSub) return this.cargar({ anio, mes, subperiodo: sub });
    cambiarMes();
    if (this.tipoNomina() === 1) {
      const semanas = await this.api.semanasMesTurnos(anio, mes);
      this.semanas.set(semanas);
      // La semana que cruza el cambio de mes está en los dos: se salta para no repetirla
      const actual = this.periodo();
      let s = paso === 1 ? 1 : semanas.length;
      if (actual && semanas[s - 1]?.inicio === actual.periodo_inicio) s += paso;
      return this.cargar({ anio, mes, subperiodo: s });
    }
    return this.cargar({ anio, mes, subperiodo: paso === 1 ? 1 : 2 });
  }

  protected turnoDe(fila: FilaCuadro, fecha: string): AsignacionTurno | null {
    return (fila[clave(fecha)] as AsignacionTurno | undefined) ?? null;
  }

  protected descripcionTurno(a: AsignacionTurno): string {
    const partes = [`${a.codigo}: ${a.descripcion || 'Sin descripción'}`];
    if (a.hora_inicio) partes.push(`${a.hora_inicio} – ${a.hora_fin}`);
    if (a.horas_manual !== null) {
      partes.push(`Manual ${a.horas_manual_inicio} – ${a.horas_manual_fin}`);
    }
    if (a.bloqueada) partes.push('Viene de una novedad');
    return partes.join(' · ');
  }

  protected tituloDia(d: DiaTurnos): string {
    const base = `${DIA_LARGO[d.dow] ?? d.dow} ${fechaLarga(d.fecha)}`;
    return d.festivo_nombre ? `${base} · ${d.festivo_nombre}` : base;
  }

  protected editable(c: Celda): boolean {
    return this.puedeEditar() && !this.periodo()?.vinculado && !c.turno?.bloqueada;
  }

  protected alClic(e: RecordClickEventArgs): void {
    const campo = (e.column as { field?: string } | undefined)?.field;
    if (!e.rowData || !campo) return;
    this.abrirCelda(e.rowData as FilaCuadro, campo);
  }

  private abrirCelda(fila: FilaCuadro, campo: string): void {
    if (campo === 'empleado') {
      void this.abrirExceso(fila);
      return;
    }
    const dia = this.periodo()?.dias.find((d) => clave(d.fecha) === campo);
    if (!dia || this.ocupado()) return;
    const turno = this.turnoDe(fila, dia.fecha);
    this.errorPanel.set(null);
    this.historial.set([]);
    this.marcaciones.set([]);
    this.exceso.set(null);
    this.conceptoElegido.set(turno?.fk_turno_tipo ?? null);
    this.manualDesde = turno?.horas_manual_inicio ?? turno?.hora_inicio ?? '';
    this.manualHasta = turno?.horas_manual_fin ?? turno?.hora_fin ?? '';
    this.celda.set({ fila, dia, turno });
    void this.cargarDetalle(fila, dia);
  }

  private async cargarDetalle(fila: FilaCuadro, dia: DiaTurnos): Promise<void> {
    try {
      const rol = fila.idRol ?? 0;
      if (!this.conceptosPorRol.has(rol)) {
        const lista = await this.api.conceptosTurno(fila.idRol);
        this.conceptosPorRol.set(
          rol,
          lista.filter((k) => !SOLO_AUTOMATICOS.has(k.codigo)),
        );
      }
      const [historial, marcaciones] = await Promise.all([
        this.api.historialCeldaTurno(fila.id, dia.fecha),
        this.api.marcacionesDiaTurnos(fila.id, dia.fecha),
      ]);
      if (this.celda()?.fila.id !== fila.id || this.celda()?.dia.fecha !== dia.fecha) return;
      this.conceptosCelda.set(this.conceptosPorRol.get(rol) ?? []);
      this.historial.set(historial);
      this.marcaciones.set(marcaciones);
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    }
  }

  protected cerrarPanel(): void {
    this.celda.set(null);
  }

  /** Panel del exceso semanal del empleado en las semanas que tocan el período. */
  private async abrirExceso(fila: FilaCuadro): Promise<void> {
    const p = this.periodo();
    if (!p || this.ocupado()) return;
    this.celda.set(null);
    this.errorPanel.set(null);
    this.exceso.set({ fila, datos: null });
    try {
      const datos = await this.api.excesoSemanaTurnos(fila.id, p.periodo_inicio, p.periodo_fin);
      if (this.exceso()?.fila.id !== fila.id) return;
      this.exceso.set({ fila, datos });
      const primera = datos.semanas.find((s) => numero(s.exceso) > 0) ?? null;
      this.elegirSemana(primera?.semana_inicio ?? null);
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    }
  }

  protected elegirSemana(semana: string | null): void {
    this.semanaElegida.set(semana);
    const s = this.semanasConExceso().find((x) => x.semana_inicio === semana);
    this.horasExceso = s ? String(numero(s.confirmado?.horas ?? s.exceso)) : '';
    this.notaExceso = s?.confirmado?.nota ?? '';
  }

  /** Lo que acepta el servidor: hasta 2 decimales, entre 0 y el exceso de la semana. */
  protected horasExcesoValidas(): boolean {
    const t = String(this.horasExceso ?? '')
      .trim()
      .replace(',', '.');
    const s = this.semanasConExceso().find((x) => x.semana_inicio === this.semanaElegida());
    return !!s && /^\d{1,3}(\.\d{1,2})?$/.test(t) && Number(t) <= numero(s.exceso);
  }

  protected async confirmarExceso(fila: FilaCuadro): Promise<void> {
    const semana = this.semanaElegida();
    if (!semana) return;
    const horas = String(this.horasExceso).trim().replace(',', '.');
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      await this.api.confirmarExcesoSemanaTurno(fila.id, semana, horas, this.notaExceso.trim());
      this.snack.open(
        `Confirmadas ${horasTexto(Number(horas))} h de exceso de ${fila.empleado}`,
        'Cerrar',
        { duration: 4000 },
      );
      await this.recargar();
      this.ocupado.set(false);
      const actualizada = this.filas().find((f) => f.id === fila.id) ?? fila;
      await this.abrirExceso(actualizada);
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected confirmarSinFichaje(c: Celda): Promise<void> {
    if (!c.turno) return Promise.resolve();
    const id = c.turno.id;
    return this.cambiar(
      c,
      () => this.api.confirmarSinFichajeTurno(id),
      `Confirmado que ${c.fila.empleado} trabajó el ${ddmm(c.dia.fecha)}`,
    );
  }

  /** Hace un cambio, vuelve a abrir el período y deja el panel en el mismo día, ya actualizado. */
  private async cambiar(c: Celda, accion: () => Promise<unknown>, mensaje: string) {
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      await accion();
      this.snack.open(mensaje, 'Cerrar', { duration: 4000 });
      await this.recargar();
      const fila = this.filas().find((f) => f.id === c.fila.id);
      if (fila && this.celda()) {
        this.ocupado.set(false);
        this.abrirCelda(fila, clave(c.dia.fecha));
      }
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected guardar(c: Celda): Promise<void> {
    const id = this.conceptoElegido();
    if (!id) return Promise.resolve();
    const k = this.conceptosCelda().find((x) => x.id === id);
    return this.cambiar(
      c,
      () => this.api.guardarTurno(c.fila.id, c.dia.fecha, id),
      `${k?.codigo ?? 'Turno'} el ${ddmm(c.dia.fecha)} para ${c.fila.empleado}`,
    );
  }

  protected async quitar(c: Celda): Promise<void> {
    if (!c.turno) return;
    const id = c.turno.id;
    await this.cambiar(
      c,
      () => this.api.quitarTurno(id),
      `Quitado el turno del ${ddmm(c.dia.fecha)} de ${c.fila.empleado}`,
    );
  }

  protected async horasManuales(c: Celda, desde: string, hasta: string): Promise<void> {
    let cruces: Array<{ fecha: string; hora_desde: string; hora_hasta: string; estado: string }> =
      [];
    await this.cambiar(
      c,
      async () => {
        cruces = (await this.api.horasManualesTurno(c.fila.id, c.dia.fecha, desde, hasta)).cruces;
      },
      desde ? `Horas manuales guardadas: ${desde} – ${hasta}` : 'Horas manuales quitadas',
    );
    if (cruces.length > 0) {
      await confirmar(this.dialogo, {
        titulo: 'Ya hay horas extra en ese rango',
        mensaje:
          'Estas solicitudes de horas extra se cruzan con las horas manuales. La nómina paga el tramo una sola vez: revise que no quede doble.',
        detalles: cruces.map(
          (x) => `${fechaLarga(x.fecha)} de ${x.hora_desde} a ${x.hora_hasta} (${x.estado})`,
        ),
        aceptar: 'Entendido',
        cancelar: null,
        icono: 'warning',
      });
    }
  }

  protected async vincular(p: PeriodoTurnos): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: p.vinculado ? 'Desvincular el período' : 'Vincular el período',
      mensaje: p.vinculado
        ? `¿Volver a borrador el período del ${fechaLarga(p.periodo_inicio)} al ${fechaLarga(p.periodo_fin)}? Se podrá editar de nuevo.`
        : `¿Vincular el período del ${fechaLarga(p.periodo_inicio)} al ${fechaLarga(p.periodo_fin)} a la nómina? Mientras esté vinculado no se podrá editar.`,
      aceptar: p.vinculado ? 'Desvincular' : 'Vincular',
      icono: p.vinculado ? 'lock_open' : 'lock',
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.vincularPeriodoTurnos(p.periodo_inicio, p.periodo_fin);
      this.snack.open(r.vinculado ? 'Período vinculado' : 'Período en borrador', 'Cerrar', {
        duration: 4000,
      });
      await this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async limpiar(p: PeriodoTurnos): Promise<void> {
    const rol = this.rol();
    const nombreRol = this.rolesDelCuadro().find((r) => r.id === rol)?.descripcion;
    const si = await confirmar(this.dialogo, {
      titulo: 'Limpiar el período',
      mensaje: `¿Quitar los turnos del ${fechaLarga(p.periodo_inicio)} al ${fechaLarga(p.periodo_fin)} de ${
        nombreRol ? `los empleados de ${nombreRol}` : 'todos los empleados'
      }? Después se vuelven a generar los F y los días de novedades; los días que vienen de una novedad no se tocan.`,
      aceptar: 'Limpiar',
      peligro: true,
      icono: 'layers_clear',
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.limpiarPeriodoTurnos(p.periodo_inicio, p.periodo_fin, rol || null);
      this.snack.open('Período limpiado', 'Cerrar', { duration: 4000 });
      await this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const dias = this.periodo()?.dias ?? [];
    void vista.exportar(
      formato,
      this.filtradas().map((f) => {
        const fila: Record<string, unknown> = { empleado: f.empleado, rol: f.rol, horas: f.horas };
        for (const d of dias) fila[clave(d.fecha)] = this.turnoDe(f, d.fecha)?.codigo ?? '';
        return fila;
      }),
      `nomina-turnos-${this.periodo()?.periodo_inicio ?? ''}`,
    );
  }
}
