import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { type MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { firstValueFrom } from 'rxjs';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { Syncfusion } from '../../nucleo/syncfusion';
import { mensajeDeError } from '../../nucleo/sesion.service';

interface Turno {
  id: number;
  nombre: string;
  horaInicio: string;
  horaFin: string;
  activo: boolean;
  usos: number;
}
/** Fila de la grilla: textos para filtrar, ordenar y exportar; el turno original para las acciones. */
interface FilaTurno {
  id: number;
  nombre: string;
  horario: string;
  usos: number;
  estado: 'Sí' | 'No';
  original: Turno;
}
interface Respuesta {
  turnos: Turno[];
  mensaje: string;
}

const BASE = '/api/web/configuracion-pos/turnos';

/** 'HH:MM' → '6:00 AM' (como la tabla de integros). */
function hora12(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * Turnos del POS (reemplaza integrospos/admin/turnosPos.php): nombre y horario que el cajero elige al
 * abrir caja. Un turno puede cruzar la medianoche. Los usados en aperturas no se eliminan: se
 * desactivan.
 *
 * Grilla `pos-turnos` (barra, filtros por columna, vista y exportar). Clic o Enter en una fila la
 * edita en el formulario. Atajos: N nombre del turno, A crear / guardar, X cancelar la edición
 * (además los de la grilla: F, G, E, V, R, L, C, T).
 */
@Component({
  selector: 'erp-turnos-pos',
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
    MatSlideToggleModule,
    MatTooltipModule,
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
    <form class="tarjeta formulario" (ngSubmit)="guardar()">
      <h3>{{ editando() ? 'Editar turno' : 'Nuevo turno' }}</h3>
      <div class="fila">
        <mat-form-field class="largo">
          <mat-label>Nombre</mat-label>
          <input matInput erpAtajo="N" name="nombre" maxlength="60" required [(ngModel)]="nombre" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Hora de inicio</mat-label>
          <input matInput type="time" name="inicio" required [(ngModel)]="horaInicio" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Hora de fin</mat-label>
          <input matInput type="time" name="fin" required [(ngModel)]="horaFin" />
        </mat-form-field>
        <mat-slide-toggle name="activo" [(ngModel)]="activo">Activo</mat-slide-toggle>
        <div class="botones">
          @if (editando()) {
            <button mat-button type="button" erpAtajo="X" (click)="limpiar()">Cancelar</button>
          }
          <button mat-flat-button type="submit" erpAtajo="A" [disabled]="ocupado()">
            <mat-icon>save</mat-icon> {{ editando() ? 'Guardar cambios' : 'Crear turno' }}
          </button>
        </div>
      </div>
    </form>

    <ejs-grid
      erpVistaGrilla="pos-turnos"
      #vista="vistaGrilla"
      [dataSource]="filas()"
      locale="es"
      [allowSorting]="true"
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
      (rowDataBound)="marcarFila($event)"
    >
      <ng-template #toolbarTemplate>
        <erp-barra-grilla
          [vista]="vista"
          [filtrosActivos]="filtros.filtros().size"
          [ocupado]="ocupado()"
          (excel)="exportar(vista, 'excel')"
          (csv)="exportar(vista, 'csv')"
          (recargar)="cargar()"
          (quitarFiltros)="filtros.limpiar()"
        />
      </ng-template>
      <ng-template #emptyRecordTemplate>
        <span class="vacio">{{
          turnos().length ? 'Ningún turno cumple los filtros.' : 'Aún no hay turnos creados.'
        }}</span>
      </ng-template>
      <e-columns>
        <e-column field="nombre" headerText="Turno" width="220">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="horario" headerText="Horario" width="200">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="horario" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="usos" headerText="Aperturas" width="110" textAlign="Right" type="number">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="usos" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="estado" headerText="Activo" width="110">
          <ng-template #template let-f>
            <mat-slide-toggle
              [checked]="f.original.activo"
              (change)="activar(f.original, $event)"
              [attr.aria-label]="'Activo: ' + f.nombre"
            />
          </ng-template>
          <ng-template #filterTemplate>
            <erp-filtro-columna
              campo="estado"
              tipo="lista"
              [filtros]="filtros"
              [opciones]="opcionesEstado"
            />
          </ng-template>
        </e-column>
        <e-column headerText="" width="110" [allowFiltering]="false" [allowSorting]="false">
          <ng-template #template let-f>
            <button mat-icon-button type="button" matTooltip="Editar" (click)="editar(f.original)">
              <mat-icon>edit</mat-icon>
            </button>
            @if (f.usos === 0) {
              <button
                mat-icon-button
                type="button"
                matTooltip="Eliminar"
                (click)="eliminar(f.original)"
              >
                <mat-icon>delete</mat-icon>
              </button>
            }
          </ng-template>
        </e-column>
      </e-columns>
    </ejs-grid>
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      margin-bottom: 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      margin: 0 0 0.75rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
      align-items: center;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 12rem;
    }
    .fila .largo {
      flex: 2;
    }
    .botones {
      display: flex;
      gap: 0.5rem;
      margin-bottom: 1.25rem;
    }
    ejs-grid ::ng-deep .e-row {
      cursor: pointer;
    }
    ejs-grid ::ng-deep .e-row.inactivo .e-rowcell {
      color: var(--mat-sys-on-surface-variant);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class TurnosPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  protected readonly hora12 = hora12;

  protected readonly turnos = signal<Turno[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly editando = signal<number | null>(null);
  protected nombre = '';
  protected horaInicio = '';
  protected horaFin = '';
  protected activo = true;

  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesEstado: OpcionFiltro[] = [
    { valor: 'Sí', texto: 'Activo' },
    { valor: 'No', texto: 'Inactivo' },
  ];
  protected readonly filas = computed<FilaTurno[]>(() =>
    this.turnos()
      .map((t) => ({
        id: t.id,
        nombre: t.nombre,
        horario: `${hora12(t.horaInicio)} — ${hora12(t.horaFin)}`,
        usos: t.usos,
        estado: t.activo ? ('Sí' as const) : ('No' as const),
        original: t,
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  /** Los turnos no tienen ventana propia: el doble clic también edita. */
  protected readonly sinVentana = (): string | null => null;

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected async cargar(): Promise<void> {
    try {
      this.turnos.set(await firstValueFrom(this.http.get<Turno[]>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected alClicFila(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaTurno | undefined;
    if (f) this.editar(f.original);
  }

  protected marcarFila(a: RowDataBoundEventArgs): void {
    const f = a.data as FilaTurno | undefined;
    if (f && !f.original.activo) a.row?.classList.add('inactivo');
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas().map(({ original: _o, ...f }) => f),
      'pos-turnos',
    );
  }

  protected limpiar(): void {
    this.editando.set(null);
    this.nombre = '';
    this.horaInicio = '';
    this.horaFin = '';
    this.activo = true;
    this.error.set(null);
  }

  protected editar(t: Turno): void {
    this.editando.set(t.id);
    this.nombre = t.nombre;
    this.horaInicio = t.horaInicio;
    this.horaFin = t.horaFin;
    this.activo = t.activo;
    this.error.set(null);
  }

  private async hacer(peticion: () => Promise<Respuesta>): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await peticion();
      this.turnos.set(r.turnos);
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 4000 });
      return true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const cuerpo = {
      nombre: this.nombre,
      horaInicio: this.horaInicio,
      horaFin: this.horaFin,
      activo: this.activo,
    };
    const id = this.editando();
    const ok = await this.hacer(() =>
      firstValueFrom(
        id === null
          ? this.http.post<Respuesta>(BASE, cuerpo)
          : this.http.put<Respuesta>(`${BASE}/${id}`, cuerpo),
      ),
    );
    if (ok) this.limpiar();
  }

  protected async activar(t: Turno, e: MatSlideToggleChange): Promise<void> {
    const ok = await this.hacer(() =>
      firstValueFrom(this.http.put<Respuesta>(`${BASE}/${t.id}/activo`, { activo: e.checked })),
    );
    if (!ok) e.source.checked = !e.checked;
  }

  protected async eliminar(t: Turno): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar turno',
      mensaje: `¿Eliminar el turno "${t.nombre}"? Las cajas dejarán de ofrecerlo.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    const ok = await this.hacer(() =>
      firstValueFrom(this.http.delete<Respuesta>(`${BASE}/${t.id}`)),
    );
    if (ok && this.editando() === t.id) this.limpiar();
  }
}
