import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import { type CatalogosCostos, type CostosUtilidadFactura, FacturasApi } from './facturas-api';
import { FormularioCosto } from './formulario-costo';
import { TiposCosto } from './tipos-costo';

type Costo = CostosUtilidadFactura['costos'][number];
/** Fila de la grilla: textos para filtrar y montos como número solo para ordenar y filtrar. */
type FilaCosto = Costo & {
  fechaIso: string | null;
  descripcionTexto: string;
  lineaTexto: string;
  centroTexto: string;
  cantidadN: number;
  valorUnitarioN: number | null;
  totalN: number;
};

/** Suma exacta de montos decimales (en centavos enteros). */
const sumar = (xs: string[]): string =>
  (xs.reduce((s, v) => s + Math.round(Number(v) * 100), 0) / 100).toFixed(2);

/**
 * Pestaña Costos y utilidad de la factura (custom/integros/facture/costos.php), en consulta:
 * utilidad real (venta − costo de productos − costos vinculados) y los costos vinculados (envíos,
 * horas, administrativos…). Con integros.costosfactura.write se agregan, editan y eliminan; los
 * tipos de costo se administran con sus permisos (tipos_*).
 *
 * Los costos van en una grilla con filtros por columna, exportar y vista (clave `factura-costos`);
 * editar abre el formulario sobre la grilla. Bajo la grilla, el
 * total de los costos vinculados y, con filtros, el de las filas filtradas.
 */
@Component({
  selector: 'erp-costos-factura',
  imports: [
    BarraGrilla,
    FiltroColumnaComponente,
    FormularioCosto,
    GridModule,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
    TiposCosto,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (c(); as c) {
      <div class="resumen">
        <div>
          <span>Venta (sin IVA)</span><strong class="moneda">{{ pesos(c.resumen.venta) }}</strong>
        </div>
        <div>
          <span>Costo de productos</span
          ><strong class="moneda">{{ pesos(c.resumen.costoProductos) }}</strong>
        </div>
        <div>
          <span>Costos vinculados</span
          ><strong class="moneda">{{ pesos(c.resumen.costosVinculados) }}</strong>
        </div>
        <div>
          <span>Costo total</span><strong class="moneda">{{ pesos(c.resumen.costoTotal) }}</strong>
        </div>
        <div class="destacado" [class.negativo]="+c.resumen.utilidad < 0">
          <span>Utilidad</span><strong class="moneda">{{ pesos(c.resumen.utilidad) }}</strong>
        </div>
        <div class="destacado" [class.negativo]="+c.resumen.utilidad < 0">
          <span>Margen</span><strong>{{ porcentaje(c.resumen.margen) }}</strong>
        </div>
      </div>

      <div class="titulo">
        <h3>Costos vinculados</h3>
        <span class="espacio"></span>
        @if (cat(); as k) {
          @if (k.permisos.escribir && editando() === null) {
            <button mat-stroked-button (click)="editando.set(0)">
              <mat-icon>add</mat-icon> Agregar costo
            </button>
          }
          <button mat-button (click)="verTipos.set(!verTipos())">
            <mat-icon>category</mat-icon> Tipos de costo
          </button>
        }
      </div>
      @if (verTipos()) {
        <erp-tipos-costo (cerrar)="verTipos.set(false)" (cambiaron)="cargarCatalogos()" />
      }
      @if (editando() === 0 && cat(); as k) {
        <erp-formulario-costo
          [idFactura]="idFactura()"
          [catalogos]="k"
          (guardado)="guardado()"
          (cancelar)="editando.set(null)"
        />
      }
      @if (enEdicion(); as x) {
        @if (cat(); as k) {
          <div class="en-edicion">
            <span class="tenue">Editando el costo {{ x.tipo }} del {{ fecha(x.fecha) }}</span>
            <erp-formulario-costo
              [idFactura]="idFactura()"
              [catalogos]="k"
              [costo]="x"
              (guardado)="guardado()"
              (cancelar)="editando.set(null)"
            />
          </div>
        }
      }
      @if (c.costos.length === 0) {
        <p class="vacio">
          Esta factura no tiene costos vinculados (envíos, horas de trabajo, administrativos…).
        </p>
      } @else {
        <ejs-grid
          erpVistaGrilla="factura-costos"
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
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="filtros.filtros().size"
              [exportable]="true"
              [ocupado]="cargando()"
              (excel)="exportar(vista, 'excel')"
              (csv)="exportar(vista, 'csv')"
              (recargar)="cargar()"
              (quitarFiltros)="filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="id" [isPrimaryKey]="true" [visible]="false" />
            <e-column field="fechaIso" headerText="Fecha" width="110">
              <ng-template #template let-x>{{ fecha(x.fecha) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fechaIso" tipo="fecha" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="tipo" headerText="Tipo" width="170">
              <ng-template #template let-x>
                {{ x.tipo }}
                @if (x.tipoHoraTexto) {
                  <small>{{ x.tipoHoraTexto }}</small>
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tipo" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="descripcionTexto" headerText="Descripción" width="240">
              <ng-template #template let-x>
                {{ x.descripcion }}
                @if (x.empleado) {
                  <small>{{ x.empleado }}</small>
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="descripcionTexto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="lineaTexto" headerText="Línea de la factura" width="200">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="lineaTexto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="centroTexto" headerText="Centro de costos" width="160">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="centroTexto" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="cantidadN"
              headerText="Cantidad"
              width="110"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>{{ numero(x.cantidad) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="cantidadN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              field="valorUnitarioN"
              headerText="Valor unitario"
              width="140"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-x>{{
                x.valorUnitario === null ? '—' : pesos(x.valorUnitario)
              }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="valorUnitarioN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="totalN" headerText="Total" width="140" textAlign="Right" type="number">
              <ng-template #template let-x>{{ pesos(x.total) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="totalN" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column
              headerText=""
              [visible]="!!cat()?.permisos?.escribir"
              [showInColumnChooser]="false"
              width="110"
              textAlign="Center"
              [allowFiltering]="false"
              [allowSorting]="false"
              [allowReordering]="false"
            >
              <ng-template #template let-x>
                @if (cat()?.permisos?.escribir) {
                  <span class="acciones">
                    <button
                      mat-icon-button
                      matTooltip="Editar"
                      [attr.aria-label]="'Editar el costo ' + x.tipo"
                      (click)="editando.set(x.id)"
                    >
                      <mat-icon>edit</mat-icon>
                    </button>
                    <button
                      mat-icon-button
                      matTooltip="Eliminar"
                      [attr.aria-label]="'Eliminar el costo ' + x.tipo"
                      (click)="eliminar(x.id)"
                    >
                      <mat-icon>delete</mat-icon>
                    </button>
                  </span>
                }
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
        <div class="totales">
          @if (filtros.filtros().size) {
            <span
              >Filas filtradas <strong>{{ pesos(totalFiltrado()) }}</strong></span
            >
            <span class="separador"></span>
          }
          <span
            >Total costos vinculados <strong>{{ pesos(c.resumen.costosVinculados) }}</strong></span
          >
        </div>
      }
    }
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .resumen {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
      gap: 1px;
      background: color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .resumen > div {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      padding: 0.6rem 0.9rem;
      background: var(--mat-sys-surface);
    }
    .resumen span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen strong {
      font: var(--mat-sys-title-medium);
      font-variant-numeric: tabular-nums;
    }
    .resumen .destacado {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .resumen .destacado span {
      color: inherit;
    }
    .resumen .destacado.negativo {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .titulo {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 1.25rem 0 0.5rem;
    }
    .espacio {
      flex: 1;
    }
    .acciones {
      display: inline-flex;
      white-space: nowrap;
    }
    .en-edicion {
      margin-bottom: 0.5rem;
    }
    .tenue {
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    h3 {
      margin: 0;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    ejs-grid small {
      display: block;
      color: var(--mat-sys-on-surface-variant);
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.4rem 1.5rem;
      padding: 0.5rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .separador {
      width: 1px;
      height: 1.2rem;
      background: var(--mat-sys-outline-variant);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class PestanaCostosFactura implements OnInit {
  private readonly api = inject(FacturasApi);
  readonly idFactura = input.required<number>();
  protected readonly c = signal<CostosUtilidadFactura | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pesos = formatoPesos;

  private readonly dialogo = inject(MatDialog);
  protected readonly cat = signal<CatalogosCostos | null>(null);
  /** Costo en edición: 0 = nuevo, null = ninguno. */
  protected readonly editando = signal<number | null>(null);
  protected readonly verTipos = signal(false);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly filas = computed<FilaCosto[]>(() =>
    (this.c()?.costos ?? [])
      .map((x) => ({
        ...x,
        fechaIso: x.fecha ? x.fecha.slice(0, 10) : null,
        descripcionTexto: [x.descripcion, x.empleado].filter(Boolean).join(' · '),
        lineaTexto: x.linea ?? '',
        centroTexto: x.centroCostos ?? '',
        cantidadN: Number(x.cantidad),
        valorUnitarioN: x.valorUnitario === null ? null : Number(x.valorUnitario),
        totalN: Number(x.total),
      }))
      .filter((x) => this.filtros.cumple(x as unknown as Record<string, unknown>)),
  );
  protected readonly totalFiltrado = computed(() => sumar(this.filas().map((x) => x.total)));
  /** El costo que se está editando (el formulario va sobre la grilla). */
  protected readonly enEdicion = computed(() => {
    const id = this.editando();
    return id ? (this.c()?.costos.find((x) => x.id === id) ?? null) : null;
  });

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await Promise.all([this.cargar(), this.cargarCatalogos()]);
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.c.set(await this.api.costos(this.idFactura()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected async cargarCatalogos(): Promise<void> {
    try {
      this.cat.set(await this.api.catalogosCostos(this.idFactura()));
    } catch {
      this.cat.set(null);
    }
  }

  protected async guardado(): Promise<void> {
    this.editando.set(null);
    await this.cargar();
  }

  protected async eliminar(idCosto: number): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar costo',
      mensaje: '¿Eliminar este costo de la factura?',
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    try {
      await this.api.eliminarCosto(this.idFactura(), idCosto);
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filas().map((x) => ({
        ...x,
        fechaIso: this.fecha(x.fecha),
        tipo: x.tipoHoraTexto ? `${x.tipo} (${x.tipoHoraTexto})` : x.tipo,
      })),
      'factura-costos',
    );
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 2 }) : t;
  }

  protected porcentaje(t: string): string {
    return `${Number(t).toLocaleString('es-CO', { maximumFractionDigits: 2 })} %`;
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [a, m, d] = t.slice(0, 10).split('-');
    return `${d}/${m}/${a}`;
  }
}
