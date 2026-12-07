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
import { MatSelectModule } from '@angular/material/select';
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

interface TipoDomicilio {
  id: number;
  tipo: string;
  descripcion: string;
  idServicio: number | null;
  servicio: string;
  activo: boolean;
  usos: number;
}
/** Fila de la grilla: textos para filtrar, ordenar y exportar; el tipo original para las acciones. */
interface FilaTipo {
  id: number;
  tipo: string;
  descripcion: string;
  servicio: string;
  usos: number;
  estado: 'Sí' | 'No';
  original: TipoDomicilio;
}
interface Pantalla {
  tipos: TipoDomicilio[];
  servicios: Array<{ id: number; label: string }>;
  mensaje?: string;
}

const BASE = '/api/web/configuracion-pos/domicilios';

/**
 * Tipos de domicilio (reemplaza integrospos/admin/domicilios.php): nombre, descripción y el servicio
 * que el POS cobra. Los tipos usados en domicilios no se eliminan: se desactivan.
 *
 * Grilla `pos-domicilios` (barra, filtros por columna, vista y exportar). Clic o Enter en una fila
 * la edita en el formulario. Atajos: N tipo, A agregar / guardar, X cancelar la edición (además los
 * de la grilla: F, G, E, V, R, L, C, T).
 */
@Component({
  selector: 'erp-domicilios-pos',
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
      <h3>{{ editando() ? 'Editar tipo de domicilio' : 'Agregar tipo de domicilio' }}</h3>
      <div class="fila">
        <mat-form-field>
          <mat-label>Tipo</mat-label>
          <input matInput erpAtajo="N" name="tipo" maxlength="100" required [(ngModel)]="tipo" />
        </mat-form-field>
        <mat-form-field class="largo">
          <mat-label>Descripción</mat-label>
          <input matInput name="descripcion" maxlength="255" [(ngModel)]="descripcion" />
        </mat-form-field>
        <mat-form-field class="largo">
          <mat-label>Servicio</mat-label>
          <mat-select name="servicio" [(ngModel)]="idServicio">
            <mat-option [value]="null">(ninguno)</mat-option>
            @for (s of servicios(); track s.id) {
              <mat-option [value]="s.id">{{ s.label }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <div class="botones">
          @if (editando()) {
            <button mat-button type="button" erpAtajo="X" (click)="limpiar()">Cancelar</button>
          }
          <button mat-flat-button type="submit" erpAtajo="A" [disabled]="ocupado()">
            <mat-icon>save</mat-icon> {{ editando() ? 'Guardar cambios' : 'Agregar' }}
          </button>
        </div>
      </div>
    </form>

    <ejs-grid
      erpVistaGrilla="pos-domicilios"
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
          tipos().length
            ? 'Ningún tipo de domicilio cumple los filtros.'
            : 'No hay tipos de domicilio configurados.'
        }}</span>
      </ng-template>
      <e-columns>
        <e-column field="id" headerText="#" width="80" textAlign="Right" type="number">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="id" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="tipo" headerText="Tipo" width="180">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="tipo" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="descripcion" headerText="Descripción" width="260">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="servicio" headerText="Servicio" width="220">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="servicio" tipo="texto" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="usos" headerText="Domicilios" width="120" textAlign="Right" type="number">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="usos" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="estado" headerText="Activo" width="110">
          <ng-template #template let-f>
            <mat-slide-toggle
              [checked]="f.original.activo"
              (change)="activar(f.original, $event)"
              [attr.aria-label]="'Activo: ' + f.tipo"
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
export class DomiciliosPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly tipos = signal<TipoDomicilio[]>([]);
  protected readonly servicios = signal<Pantalla['servicios']>([]);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly editando = signal<number | null>(null);
  protected tipo = '';
  protected descripcion = '';
  protected idServicio: number | null = null;

  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesEstado: OpcionFiltro[] = [
    { valor: 'Sí', texto: 'Activo' },
    { valor: 'No', texto: 'Inactivo' },
  ];
  protected readonly filas = computed<FilaTipo[]>(() =>
    this.tipos()
      .map((t) => ({
        id: t.id,
        tipo: t.tipo,
        descripcion: t.descripcion,
        servicio: t.servicio || '—',
        usos: t.usos,
        estado: t.activo ? ('Sí' as const) : ('No' as const),
        original: t,
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  /** Los tipos no tienen ventana propia: el doble clic también edita. */
  protected readonly sinVentana = (): string | null => null;

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected alClicFila(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaTipo | undefined;
    if (f) this.editar(f.original);
  }

  protected marcarFila(a: RowDataBoundEventArgs): void {
    const f = a.data as FilaTipo | undefined;
    if (f && !f.original.activo) a.row?.classList.add('inactivo');
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas().map(({ original: _o, ...f }) => f),
      'pos-domicilios',
    );
  }

  protected async cargar(): Promise<void> {
    try {
      this.poner(await firstValueFrom(this.http.get<Pantalla>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private poner(p: Pantalla): void {
    this.tipos.set(p.tipos);
    this.servicios.set(p.servicios);
    if (p.mensaje) this.aviso.open(p.mensaje, 'Cerrar', { duration: 4000 });
  }

  protected limpiar(): void {
    this.editando.set(null);
    this.tipo = '';
    this.descripcion = '';
    this.idServicio = null;
    this.error.set(null);
  }

  protected editar(t: TipoDomicilio): void {
    this.editando.set(t.id);
    this.tipo = t.tipo;
    this.descripcion = t.descripcion;
    this.idServicio = t.idServicio;
    this.error.set(null);
  }

  private async hacer(peticion: () => Promise<Pantalla>): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.poner(await peticion());
      return true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const cuerpo = { tipo: this.tipo, descripcion: this.descripcion, fkProduct: this.idServicio };
    const id = this.editando();
    const ok = await this.hacer(() =>
      firstValueFrom(
        id === null
          ? this.http.post<Pantalla>(BASE, cuerpo)
          : this.http.put<Pantalla>(`${BASE}/${id}`, cuerpo),
      ),
    );
    if (ok) this.limpiar();
  }

  protected async activar(t: TipoDomicilio, e: MatSlideToggleChange): Promise<void> {
    const ok = await this.hacer(() =>
      firstValueFrom(this.http.put<Pantalla>(`${BASE}/${t.id}/activo`, { activo: e.checked })),
    );
    if (!ok) e.source.checked = !e.checked;
  }

  protected async eliminar(t: TipoDomicilio): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar tipo de domicilio',
      mensaje: `¿Eliminar el tipo "${t.tipo}"? Las cajas dejarán de ofrecerlo.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    const ok = await this.hacer(() =>
      firstValueFrom(this.http.delete<Pantalla>(`${BASE}/${t.id}`)),
    );
    if (ok && this.editando() === t.id) this.limpiar();
  }
}
