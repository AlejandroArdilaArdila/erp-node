import { ChangeDetectionStrategy, Component, computed, inject, type OnInit, signal } from '@angular/core';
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
import { InputMoneda } from '../../../nucleo/moneda/input-moneda';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { NominaConfiguracionApi, type ValoresAnio } from './configuracion-api';

interface Fila {
  id: number;
  anio: number;
  salarioMinimo: number;
  auxilioTransporte: number;
  uvt: number | null;
  uvtRetencion: number | null;
  estado: 'Sí' | 'No';
  original: ValoresAnio;
}

/**
 * Valores de cada año para la liquidación (pestaña "Valores del año" del liquidador de Dolibarr,
 * nomina_configuracion): salario mínimo, auxilio de transporte, UVT y UVT de retención. Solo
 * administradores. Clic o Enter en un año lo edita en el formulario.
 *
 * Atajos: N año, A crear / guardar, X cancelar la edición (y los de la grilla).
 */
@Component({
  selector: 'erp-valores-anuales-nomina',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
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
    <form class="tarjeta" (ngSubmit)="guardar()" (keydown.control.s)="atajoGuardar($event)">
      <h3>{{ editando() ? 'Editar valores del año' : 'Nuevo año' }}</h3>
      <div class="fila">
        <mat-form-field>
          <mat-label>Año</mat-label>
          <input
            matInput
            erpAtajo="N"
            type="number"
            name="anio"
            min="2000"
            max="2100"
            required
            [(ngModel)]="anio"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Salario mínimo</mat-label>
          <input matInput erpMoneda name="smmlv" required [(ngModel)]="salarioMinimo" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Auxilio de transporte</mat-label>
          <input matInput erpMoneda name="aux" required [(ngModel)]="auxilioTransporte" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>UVT</mat-label>
          <input matInput erpMoneda name="uvt" required [(ngModel)]="uvt" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>UVT de retención</mat-label>
          <input matInput erpMoneda name="uvtr" required [(ngModel)]="uvtRetencion" />
        </mat-form-field>
        <div class="botones">
          @if (editando()) {
            <button mat-button type="button" erpAtajo="X" (click)="limpiar()">Cancelar</button>
          }
          <button mat-flat-button type="submit" erpAtajo="A" [disabled]="ocupado()">
            <mat-icon>save</mat-icon> {{ editando() ? 'Guardar cambios' : 'Crear año' }}
          </button>
        </div>
      </div>
    </form>

    <div class="contenedor-grilla">
    <ejs-grid
      erpVistaGrilla="nomina-valores-anuales"
      #vista="vistaGrilla"
      [dataSource]="filas()"
      locale="es"
      height="100%"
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
          valores().length ? 'Ningún año cumple los filtros.' : 'Aún no hay años configurados.'
        }}</span>
      </ng-template>
      <e-columns>
        <e-column field="anio" headerText="Año" width="100" type="number">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="anio" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="salarioMinimo" headerText="Salario mínimo" width="160" textAlign="Right" format="N2" type="number">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="salarioMinimo" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="auxilioTransporte" headerText="Auxilio de transporte" width="180" textAlign="Right" format="N2" type="number">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="auxilioTransporte" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="uvt" headerText="UVT" width="130" textAlign="Right" format="N2" type="number">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="uvt" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="uvtRetencion" headerText="UVT de retención" width="160" textAlign="Right" format="N2" type="number">
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="uvtRetencion" tipo="numero" [filtros]="filtros" />
          </ng-template>
        </e-column>
        <e-column field="estado" headerText="Activo" width="110">
          <ng-template #template let-f>
            <mat-slide-toggle
              [checked]="f.original.activo"
              (change)="activar(f.original, $event)"
              [attr.aria-label]="'Activo: ' + f.anio"
            />
          </ng-template>
          <ng-template #filterTemplate>
            <erp-filtro-columna campo="estado" tipo="lista" [filtros]="filtros" [opciones]="opcionesEstado" />
          </ng-template>
        </e-column>
        <e-column headerText="" width="110" [allowFiltering]="false" [allowSorting]="false">
          <ng-template #template let-f>
            <button mat-icon-button type="button" matTooltip="Editar" (click)="editar(f.original)">
              <mat-icon>edit</mat-icon>
            </button>
            <button mat-icon-button type="button" matTooltip="Eliminar" (click)="eliminar(f.original)">
              <mat-icon>delete</mat-icon>
            </button>
          </ng-template>
        </e-column>
      </e-columns>
    </ejs-grid>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 26rem;
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
    }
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
      min-width: 10rem;
    }
    .botones {
      display: flex;
      gap: 0.5rem;
      margin-bottom: 1.25rem;
    }
    ejs-grid ::ng-deep .e-row {
      cursor: pointer;
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class ValoresAnualesNomina implements OnInit {
  private readonly api = inject(NominaConfiguracionApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly valores = signal<ValoresAnio[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly editando = signal<number | null>(null);
  protected anio: number | null = null;
  protected salarioMinimo = '';
  protected auxilioTransporte = '';
  protected uvt = '';
  protected uvtRetencion = '';

  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesEstado: OpcionFiltro[] = [
    { valor: 'Sí', texto: 'Activo' },
    { valor: 'No', texto: 'Inactivo' },
  ];
  protected readonly filas = computed<Fila[]>(() =>
    this.valores()
      .map((v) => ({
        id: v.id,
        anio: v.anio,
        salarioMinimo: Number(v.salarioMinimo),
        auxilioTransporte: Number(v.auxilioTransporte),
        uvt: v.uvt === null ? null : Number(v.uvt),
        uvtRetencion: v.uvtRetencion === null ? null : Number(v.uvtRetencion),
        estado: v.activo ? ('Sí' as const) : ('No' as const),
        original: v,
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly sinVentana = (): string | null => null;

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected async cargar(): Promise<void> {
    try {
      this.valores.set(await this.api.valoresAnuales());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected alClicFila(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) this.editar(f.original);
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas().map(({ original: _o, ...f }) => f),
      'nomina-valores-anuales',
    );
  }

  protected limpiar(): void {
    this.editando.set(null);
    this.anio = null;
    this.salarioMinimo = '';
    this.auxilioTransporte = '';
    this.uvt = '';
    this.uvtRetencion = '';
    this.error.set(null);
  }

  protected editar(v: ValoresAnio): void {
    this.editando.set(v.id);
    this.anio = v.anio;
    this.salarioMinimo = v.salarioMinimo;
    this.auxilioTransporte = v.auxilioTransporte;
    this.uvt = v.uvt ?? '';
    this.uvtRetencion = v.uvtRetencion ?? '';
    this.error.set(null);
  }

  private async hacer(peticion: () => Promise<ValoresAnio[]>, mensaje: string): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.valores.set(await peticion());
      this.aviso.open(mensaje, 'Cerrar', { duration: 4000 });
      return true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (!this.ocupado()) void this.guardar();
  }

  protected async guardar(): Promise<void> {
    const datos = {
      anio: Number(this.anio),
      salarioMinimo: this.salarioMinimo,
      auxilioTransporte: this.auxilioTransporte,
      uvt: this.uvt,
      uvtRetencion: this.uvtRetencion,
    };
    const id = this.editando();
    const ok = await this.hacer(
      () => (id === null ? this.api.crearAnio(datos) : this.api.modificarAnio(id, datos)),
      id === null ? `Año ${datos.anio} creado` : `Año ${datos.anio} actualizado`,
    );
    if (ok) this.limpiar();
  }

  protected async activar(v: ValoresAnio, e: MatSlideToggleChange): Promise<void> {
    const ok = await this.hacer(
      () => this.api.activarAnio(v.id, e.checked),
      e.checked ? `Año ${v.anio} activado` : `Año ${v.anio} desactivado`,
    );
    if (!ok) e.source.checked = !e.checked;
  }

  protected async eliminar(v: ValoresAnio): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar año',
      mensaje: `¿Eliminar los valores del año ${v.anio}? La liquidación de ese año ya no los encontrará.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    const ok = await this.hacer(() => this.api.eliminarAnio(v.id), `Año ${v.anio} eliminado`);
    if (ok && this.editando() === v.id) this.limpiar();
  }
}
