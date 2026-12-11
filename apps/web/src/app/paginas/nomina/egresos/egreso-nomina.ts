import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  SelectionService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { NominaEgresosApi } from './egresos-api';
import { NominaLiquidacionApi } from '../liquidacion/liquidacion-api';

interface Fila {
  idFila: number;
  nombre: string;
  cedula: string;
  neto: number;
  estado: string;
  clase: 'pendiente' | 'pagado' | 'error';
}

const hoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Egreso de nómina (el modal "Egreso de nómina" de liquidador_list.php): paga a los empleados de una
 * liquidación validada su neto, uno por uno, con un comprobante de egreso cada uno (registrado y
 * validado, con su asiento), desde el banco elegido. Muestra el resultado de cada empleado.
 *
 * Atajos: F fecha, B banco, P pagar los seleccionados.
 */
@Component({
  selector: 'erp-egreso-nomina',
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
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, SelectionService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="tarjeta">
      <div class="titulo">
        <h3>Egreso de nómina</h3>
        <button mat-icon-button type="button" matTooltip="Cerrar" (click)="cerrar.emit()">
          <mat-icon>close</mat-icon>
        </button>
      </div>
      @if (cargando()) {
        <mat-progress-bar mode="indeterminate" />
      }
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      <div class="campos">
        <mat-form-field>
          <mat-label>Fecha del pago</mat-label>
          <input matInput type="date" erpAtajo="F" name="fecha" [(ngModel)]="fecha" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Banco</mat-label>
          <mat-select erpAtajo="B" name="banco" [(ngModel)]="banco">
            @for (b of bancos(); track b.id) {
              <mat-option [value]="b.id">{{ b.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <span class="ayuda">
          {{ seleccionados() }} seleccionado(s) · {{ pagados() }} pagado(s)
        </span>
        <button
          mat-flat-button
          type="button"
          erpAtajo="P"
          [disabled]="pagando() || !banco || !fecha || seleccionados() === 0"
          (click)="pagar()"
        >
          <mat-icon>payments</mat-icon> Pagar los seleccionados
        </button>
      </div>
      @if (pagando()) {
        <mat-progress-bar mode="determinate" [value]="progreso()" />
      }
      <ejs-grid
        #grilla
        erpVistaGrilla="nomina-egreso-empleados"
        #vista="vistaGrilla"
        [dataSource]="filasFiltradas()"
        locale="es"
        height="320"
        [allowSorting]="true"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
        [allowResizing]="true"
        [allowReordering]="true"
        [showColumnChooser]="true"
        [selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"
        gridLines="Both"
        [enableHover]="true"
        [urlFila]="sinVentana"
        (rowSelected)="contarSeleccion()"
        (rowDeselected)="contarSeleccion()"
        (dataBound)="contarSeleccion()"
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
          <e-column type="checkbox" width="50" />
          <e-column field="idFila" [isPrimaryKey]="true" [visible]="false" />
          <e-column field="nombre" headerText="Empleado" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="cedula" headerText="Cédula" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cedula" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="neto" headerText="Neto a pagar" width="150" textAlign="Right" format="N0">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="neto" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Estado" width="260">
            <ng-template #template let-f>
              <span class="estado" [class]="f.clase">{{ f.estado }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="estado" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
      <p class="ayuda">
        Cada empleado queda con su comprobante de egreso (débito a salarios por pagar, crédito al
        banco). Los ya pagados no aparecen.
      </p>
    </section>
  `,
  styles: `
    .tarjeta {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .titulo {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    h3 {
      margin: 0;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
      margin: 0;
    }
    .campos {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 1rem;
    }
    .campos button {
      white-space: nowrap;
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
      margin: 0;
    }
    .estado {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      background: var(--mat-sys-surface-variant);
    }
    .estado.pagado {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado.error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
  `,
})
export class EgresoNomina implements OnInit {
  private readonly api = inject(NominaEgresosApi);
  private readonly apiLiquidacion = inject(NominaLiquidacionApi);
  private readonly grilla = viewChild<GridComponent>('grilla');

  readonly idNomina = input.required<number>();
  readonly cerrar = output<void>();
  /** Se pagó a alguien: el detalle recarga sus empleados. */
  readonly pagado = output<void>();

  protected readonly bancos = signal<Array<{ id: number; nombre: string }>>([]);
  protected readonly filas = signal<Fila[]>([]);
  protected readonly cargando = signal(false);
  protected readonly pagando = signal(false);
  protected readonly progreso = signal(0);
  protected readonly error = signal<string | null>(null);
  protected readonly seleccionados = signal(0);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly sinVentana = (): string | null => null;
  protected fecha = hoy();
  protected banco: number | null = null;

  protected readonly filasFiltradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly pagados = computed(() => this.filas().filter((f) => f.clase === 'pagado').length);

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [bancos, empleados] = await Promise.all([
        this.api.bancosEgreso(),
        this.apiLiquidacion.empleadosLiquidacion(
          this.idNomina(),
          { desde: 0, cantidad: 500, orden: { campo: 'fullname', descendente: false }, filtros: [] },
          true,
        ),
      ]);
      this.bancos.set(bancos);
      if (this.banco === null && bancos.length === 1) this.banco = bancos[0].id;
      this.filas.set(
        empleados.filas.map((e) => ({
          idFila: e.t_rowid,
          nombre: e.fullname ?? '',
          cedula: e.ue_cedula ?? '',
          neto: Number(e.t_total_neto ?? 0),
          estado: 'Pendiente',
          clase: 'pendiente',
        })),
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected contarSeleccion(): void {
    this.seleccionados.set(this.grilla()?.getSelectedRecords().length ?? 0);
  }

  /** Uno por uno, como el modal de Dolibarr; el resultado de cada uno queda en su fila. */
  protected async pagar(): Promise<void> {
    const banco = this.banco;
    if (!banco) return;
    const lista = ((this.grilla()?.getSelectedRecords() ?? []) as Fila[]).filter(
      (f) => f.clase !== 'pagado',
    );
    this.pagando.set(true);
    this.progreso.set(0);
    let alguno = false;
    try {
      for (let i = 0; i < lista.length; i++) {
        const f = lista[i];
        let estado: Pick<Fila, 'estado' | 'clase'>;
        try {
          const r = await this.api.pagarEmpleado({
            idFila: f.idFila,
            fecha: this.fecha,
            metodosPago: [{ idCuenta: banco, valor: String(f.neto) }],
          });
          estado =
            r.status === 0
              ? { estado: `Pagado: egreso ${r.ref ?? `#${r.idEgreso ?? ''}`}`, clase: 'pagado' }
              : { estado: r.msg, clase: 'error' };
          alguno ||= r.status === 0;
        } catch (e) {
          estado = { estado: mensajeDeError(e), clase: 'error' };
        }
        this.filas.update((fs) => fs.map((x) => (x.idFila === f.idFila ? { ...x, ...estado } : x)));
        this.progreso.set(Math.round(((i + 1) / lista.length) * 100));
      }
    } finally {
      this.pagando.set(false);
      this.grilla()?.clearSelection();
      if (alguno) this.pagado.emit();
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasFiltradas().map(({ clase: _c, ...f }) => f),
      'nomina-egreso',
    );
  }
}
