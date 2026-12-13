import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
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
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type ConceptoTurno, type DatosConceptoTurno, NominaTurnosApi, type RolTurnos } from './turnos-api';

interface FilaConcepto {
  id: number;
  codigo: string;
  color: string;
  descripcion: string;
  alcance: string;
  general: boolean;
  horas: number;
  horario: string;
  almuerzo: string;
  descanso: string;
  laborable: string;
  tambien_en: string;
  original: ConceptoTurno;
}

/** HH:MM (la base las guarda con segundos). */
const hm = (h: string | null) => (h ? h.slice(0, 5) : '');

const aFila = (c: ConceptoTurno, roles: ReadonlyMap<number, string>): FilaConcepto => ({
  id: c.id,
  codigo: c.codigo,
  color: c.color ?? '#E0E0E0',
  descripcion: c.descripcion ?? '',
  alcance: c.fk_rol === null ? 'General' : (roles.get(c.fk_rol) ?? `Rol ${c.fk_rol}`),
  general: c.fk_rol === null,
  horas: Number(c.horas) || 0,
  horario: c.hora_inicio && c.hora_fin ? `${hm(c.hora_inicio)} – ${hm(c.hora_fin)}` : '',
  almuerzo: c.aplica_almuerzo
    ? `${hm(c.hora_inicio_almuerzo) || '—'} · ${c.duracion_almuerzo_min ?? 0} min`
    : '',
  descanso: c.aplica_break
    ? `${c.hora_inicio_break ?? '—'} · ${c.duracion_break_min ?? 0} min`
    : '',
  laborable: c.es_laborable ? 'Sí' : 'No',
  tambien_en: c.tambien_en.map((o) => `${o.rol_descripcion} (${Number(o.horas)} h)`).join(', '),
  original: c,
});

/** Formulario del panel (id null: concepto nuevo). */
interface Formulario {
  id: number | null;
  rol: number | null;
  codigo: string;
  descripcion: string;
  horas: string;
  inicio: string;
  fin: string;
  laborable: boolean;
  almuerzo: boolean;
  inicioAlmuerzo: string;
  minAlmuerzo: number | null;
  descanso: boolean;
  inicioDescanso: string;
  minDescanso: number | null;
  color: string;
}

const vacio = (rol: number | null): Formulario => ({
  id: null,
  rol,
  codigo: '',
  descripcion: '',
  horas: '8',
  inicio: '',
  fin: '',
  laborable: true,
  almuerzo: false,
  inicioAlmuerzo: '',
  minAlmuerzo: null,
  descanso: false,
  inicioDescanso: '',
  minDescanso: null,
  color: '#155FBF',
});

/**
 * Conceptos de turno (el catálogo de "Turnos" de custom/nomina): los códigos que se ponen en el
 * cuadro de turnos (M mañana, T tarde, D descanso...), con sus horas, horario, almuerzo y break.
 * Hay generales y por rol; el del rol gana sobre el general con el mismo código. Dar de baja no
 * borra: las asignaciones que ya lo usan lo conservan. Ver: nomina.turnos.read; cambiar:
 * nomina.turnos.write.
 *
 * Atajos: N nuevo concepto; en el panel, O código, H horas y G guardar.
 */
@Component({
  selector: 'erp-conceptos-turno',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cabecera">
      <mat-form-field class="rol" subscriptSizing="dynamic">
        <mat-label>Rol</mat-label>
        <mat-select [value]="rol()" (valueChange)="rol.set($event)">
          <mat-option [value]="null">Solo generales</mat-option>
          @for (r of roles(); track r.id) {
            <mat-option [value]="r.id">{{ r.descripcion }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <p class="ayuda">
        {{ filas().length }} concepto(s).
        @if (rol() !== null) {
          Generales más los del rol: el del rol gana si tiene el mismo código.
        }
      </p>
      <span class="espacio"></span>
      @if (puedeEditar()) {
        <button mat-flat-button type="button" erpAtajo="N" [disabled]="ocupado()" (click)="nuevo()">
          <mat-icon>add</mat-icon> Nuevo concepto
        </button>
      }
    </div>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="cargando()">
      <ejs-grid
        erpVistaGrilla="nomina-turnos-conceptos"
        #vista="vistaGrilla"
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
          <e-column field="codigo" headerText="Código" width="110">
            <ng-template #template let-f>
              <span class="codigo" [style.background]="f.color">{{ f.codigo }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="codigo" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="descripcion" headerText="Descripción" width="190">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="alcance" headerText="Alcance" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="alcance" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="horas"
            headerText="Horas"
            width="90"
            type="number"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="horas" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="horario" headerText="Horario" width="120" [allowFiltering]="false" />
          <e-column field="almuerzo" headerText="Almuerzo" width="140" [allowFiltering]="false" />
          <e-column field="descanso" headerText="Break" width="130" [allowFiltering]="false" />
          <e-column field="laborable" headerText="Laborable" width="110">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="laborable"
                tipo="lista"
                [opciones]="siNo"
                [filtros]="filtros"
              />
            </ng-template>
          </e-column>
          <e-column
            field="tambien_en"
            headerText="También en"
            width="220"
            [allowFiltering]="false"
          />
          @if (puedeEditar()) {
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
                  [attr.aria-label]="'Cambiar ' + f.codigo"
                  (click)="$event.stopPropagation(); editar(f)"
                >
                  <mat-icon>edit</mat-icon>
                </button>
                <button
                  mat-icon-button
                  type="button"
                  matTooltip="Dar de baja"
                  [attr.aria-label]="'Dar de baja ' + f.codigo"
                  [disabled]="ocupado()"
                  (click)="$event.stopPropagation(); darDeBaja(f)"
                >
                  <mat-icon>delete</mat-icon>
                </button>
              </ng-template>
            </e-column>
          }
        </e-columns>
      </ejs-grid>
    </div>

    @if (formulario(); as f) {
      <erp-panel-lateral
        [titulo]="f.id ? 'Cambiar ' + f.codigo : 'Nuevo concepto de turno'"
        subtitulo="Turnos"
        (cerrar)="formulario.set(null)"
      >
        <div class="formulario">
          <div class="fila">
            <mat-form-field>
              <mat-label>Código</mat-label>
              <input matInput erpAtajo="O" name="codigo" maxlength="10" [(ngModel)]="f.codigo" />
            </mat-form-field>
            <mat-form-field class="ancho">
              <mat-label>Descripción</mat-label>
              <input matInput name="descripcion" maxlength="255" [(ngModel)]="f.descripcion" />
            </mat-form-field>
            <mat-form-field class="color">
              <mat-label>Color</mat-label>
              <input matInput type="color" name="color" [(ngModel)]="f.color" />
            </mat-form-field>
          </div>
          @if (!f.id) {
            <mat-form-field>
              <mat-label>Alcance</mat-label>
              <mat-select name="rol" [(ngModel)]="f.rol">
                <mat-option [value]="null">General (todos los roles)</mat-option>
                @for (r of roles(); track r.id) {
                  <mat-option [value]="r.id">Solo {{ r.descripcion }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          }
          <div class="fila">
            <mat-form-field>
              <mat-label>Horas</mat-label>
              <input matInput erpAtajo="H" name="horas" inputmode="decimal" [(ngModel)]="f.horas" />
              <mat-hint>Las que cuenta el turno, con hasta 2 decimales.</mat-hint>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Inicio</mat-label>
              <input matInput type="time" name="inicio" [(ngModel)]="f.inicio" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Fin</mat-label>
              <input matInput type="time" name="fin" [(ngModel)]="f.fin" />
              <mat-hint>Puede terminar al día siguiente.</mat-hint>
            </mat-form-field>
          </div>
          <mat-checkbox name="laborable" [(ngModel)]="f.laborable"
            >Es laborable (cuenta como día trabajado)</mat-checkbox
          >
          <mat-checkbox name="almuerzo" [(ngModel)]="f.almuerzo">Tiene almuerzo</mat-checkbox>
          @if (f.almuerzo) {
            <div class="fila">
              <mat-form-field>
                <mat-label>Inicio del almuerzo</mat-label>
                <input matInput type="time" name="inicioAlmuerzo" [(ngModel)]="f.inicioAlmuerzo" />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Minutos</mat-label>
                <input
                  matInput
                  type="number"
                  min="0"
                  name="minAlmuerzo"
                  [(ngModel)]="f.minAlmuerzo"
                />
              </mat-form-field>
            </div>
          }
          <mat-checkbox name="descanso" [(ngModel)]="f.descanso">Tiene break</mat-checkbox>
          @if (f.descanso) {
            <div class="fila">
              <mat-form-field>
                <mat-label>Inicio del break</mat-label>
                <input matInput type="time" name="inicioDescanso" [(ngModel)]="f.inicioDescanso" />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Minutos</mat-label>
                <input
                  matInput
                  type="number"
                  min="0"
                  name="minDescanso"
                  [(ngModel)]="f.minDescanso"
                />
              </mat-form-field>
            </div>
          }
          @if (errorPanel(); as e) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
          }
          <div class="acciones">
            <button
              mat-flat-button
              type="button"
              erpAtajo="G"
              [disabled]="ocupado() || !f.codigo.trim()"
              (click)="guardar(f)"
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
      min-height: 0;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .rol {
      width: 16rem;
    }
    .espacio {
      flex: 1;
    }
    .codigo {
      display: inline-block;
      min-width: 2.5rem;
      padding: 0.1rem 0.4rem;
      text-align: center;
      font-weight: 600;
      color: #fff;
      text-shadow: 0 0 2px rgb(0 0 0 / 60%);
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
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.5rem 0;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 9rem;
    }
    .fila .ancho {
      flex: 3;
    }
    .fila .color {
      flex: 0 0 7rem;
      min-width: 7rem;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class ConceptosTurno {
  private readonly api = inject(NominaTurnosApi);
  private readonly sesion = inject(SesionService);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly siNo: OpcionFiltro[] = [
    { valor: 'Sí', texto: 'Sí' },
    { valor: 'No', texto: 'No' },
  ];
  protected readonly roles = signal<RolTurnos[]>([]);
  protected readonly rol = signal<number | null>(null);
  private readonly conceptos = signal<ConceptoTurno[]>([]);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly puedeEditar = computed(() => this.sesion.tiene('nomina.turnos.write'));
  protected readonly sinVentana = (): string | null => null;
  protected readonly filtros = new FiltrosGrilla();
  private readonly nombresRol = computed(
    () => new Map(this.roles().map((r) => [r.id, r.descripcion])),
  );
  protected readonly filas = computed(() =>
    this.conceptos()
      .map((c) => aFila(c, this.nombresRol()))
      .sort((a, b) => a.codigo.localeCompare(b.codigo)),
  );
  protected readonly filtradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly formulario = signal<Formulario | null>(null);

  constructor() {
    inject(Syncfusion).preparar();
    void this.cargarRoles();
    effect(() => {
      this.rol();
      untracked(() => void this.cargar());
    });
  }

  private async cargarRoles(): Promise<void> {
    try {
      this.roles.set(await this.api.rolesTurnos());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.conceptos.set(await this.api.conceptosTurno(this.rol()));
    } catch (e) {
      this.conceptos.set([]);
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected nuevo(): void {
    this.errorPanel.set(null);
    this.formulario.set(vacio(this.rol()));
  }

  protected editar(f: FilaConcepto): void {
    const c = f.original;
    this.errorPanel.set(null);
    this.formulario.set({
      id: c.id,
      rol: c.fk_rol,
      codigo: c.codigo,
      descripcion: c.descripcion ?? '',
      horas: String(Number(c.horas)),
      inicio: hm(c.hora_inicio),
      fin: hm(c.hora_fin),
      laborable: c.es_laborable,
      almuerzo: c.aplica_almuerzo,
      inicioAlmuerzo: hm(c.hora_inicio_almuerzo),
      minAlmuerzo: c.duracion_almuerzo_min,
      descanso: c.aplica_break,
      inicioDescanso: hm(c.hora_inicio_break),
      minDescanso: c.duracion_break_min,
      color: c.color ?? '#E0E0E0',
    });
  }

  protected alClicFila(e: { rowData?: unknown }): void {
    const f = e.rowData as FilaConcepto | undefined;
    if (f && this.puedeEditar() && !this.ocupado()) this.editar(f);
  }

  protected async guardar(f: Formulario): Promise<void> {
    const datos: DatosConceptoTurno = {
      codigo: f.codigo.trim(),
      descripcion: f.descripcion.trim(),
      horas:
        String(f.horas ?? '')
          .trim()
          .replace(',', '.') || '0',
      hora_inicio: f.inicio || null,
      hora_fin: f.fin || null,
      es_laborable: f.laborable,
      aplica_almuerzo: f.almuerzo,
      hora_inicio_almuerzo: f.almuerzo ? f.inicioAlmuerzo || null : null,
      duracion_almuerzo_min: f.almuerzo ? f.minAlmuerzo : null,
      aplica_break: f.descanso,
      hora_inicio_break: f.descanso ? f.inicioDescanso || null : null,
      duracion_break_min: f.descanso ? f.minDescanso : null,
      color: f.color,
    };
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      if (f.id === null) {
        await this.api.crearConceptoTurno({ ...datos, fk_rol: f.rol });
        this.snack.open(`Concepto ${datos.codigo} creado`, 'Cerrar', { duration: 4000 });
      } else {
        await this.api.cambiarConceptoTurno(f.id, datos);
        this.snack.open(`Concepto ${datos.codigo} cambiado`, 'Cerrar', { duration: 4000 });
      }
      this.formulario.set(null);
      await this.cargar();
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async darDeBaja(f: FilaConcepto): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Dar de baja el concepto',
      mensaje: `¿Dar de baja ${f.codigo} (${f.descripcion || 'sin descripción'}, ${f.alcance})? Los turnos ya asignados con él no cambian.`,
      aceptar: 'Dar de baja',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.bajaConceptoTurno(f.id);
      this.snack.open(`Concepto ${f.codigo} dado de baja`, 'Cerrar', { duration: 4000 });
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filtradas().map(({ id: _i, color: _c, general: _g, original: _o, ...f }) => f),
      'nomina-turnos-conceptos',
    );
  }
}
