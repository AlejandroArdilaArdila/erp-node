import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  ContabilidadApi,
  ORDENABLES_REGISTRO,
  pesosLibro,
  type RegistroContable,
  TIPOS_DOCUMENTO_LIBRO,
  type TotalesLibro,
  urlDocumentoLibro,
} from './contabilidad-api';
import { Conteo } from '../../nucleo/conteo';

type Fila = Omit<RegistroContable, 'debito' | 'credito'> & { debito: number; credito: number };
const aFila = (f: RegistroContable): Fila => ({
  ...f,
  debito: Number(f.debito),
  credito: Number(f.credito),
});
const nombreTipo = (t: string | null) => (t ? (TIPOS_DOCUMENTO_LIBRO[t] ?? t) : '');

/**
 * Movimientos del libro contable de un año (y opcionalmente de una cuenta), con filtros por
 * columna, orden y totales de todo lo filtrado. Los documentos y terceros migrados se abren en una
 * ventana nueva.
 */
@Component({
  selector: 'erp-movimientos-libro',
  imports: [Conteo, GridModule, BarraGrilla, FiltroColumnaComponente, VistaGrilla],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (c.error(); as e) {
      <div class="error" role="alert">{{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        [erpVistaGrilla]="cuenta() ? 'libro-cuenta' : 'libro-movimientos'"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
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
        (dataStateChange)="c.cargar($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
            [ocupado]="c.exportando()"
            (excel)="exportar('excel')"
            (csv)="exportar('csv')"
            (recargar)="c.cargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          @if (!cuenta()) {
            <e-column field="cuenta" headerText="Número cuenta" width="130">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="cuenta" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
            <e-column field="nombreCuenta" headerText="Cuenta" width="220">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nombreCuenta" tipo="texto" [filtros]="c.filtros" />
              </ng-template>
            </e-column>
          }
          <e-column field="tipo" headerText="Tipo documento" width="170">
            <ng-template #template let-fila>{{ nombreTipo(fila.tipo) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="tipo"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesTipo"
              />
            </ng-template>
          </e-column>
          <e-column field="tercero" headerText="Tercero" width="220">
            <ng-template #template let-fila>
              @if (urlTercero(fila); as u) {
                <a [href]="u" target="_blank" rel="noopener">{{ fila.tercero }}</a>
              } @else {
                {{ fila.tercero }}
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="documento" headerText="Documento" width="160">
            <ng-template #template let-fila>
              @if (url(fila.tipo, fila.idDocumento); as u) {
                <a [href]="u" target="_blank" rel="noopener">{{ fila.documento }}</a>
              } @else {
                {{ fila.documento }}
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="documento" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipoAmarre" headerText="Tipo doc. amarre" width="160" [visible]="false">
            <ng-template #template let-fila>{{ nombreTipo(fila.tipoAmarre) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="tipoAmarre"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesTipo"
              />
            </ng-template>
          </e-column>
          <e-column field="documentoAmarre" headerText="Documento amarre" width="160">
            <ng-template #template let-fila>
              @if (url(fila.tipoAmarre, fila.idDocumentoAmarre); as u) {
                <a [href]="u" target="_blank" rel="noopener">{{ fila.documentoAmarre }}</a>
              } @else {
                {{ fila.documentoAmarre }}
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="documentoAmarre" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fecha" headerText="Fecha" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="descripcion" headerText="Descripción" width="260">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="centroCostos" headerText="Centro de costos" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="centroCostos" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="debito" headerText="Débito" width="150" textAlign="Right">
            <ng-template #template let-fila>{{ pesos(fila.debito) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="debito" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="credito" headerText="Crédito" width="150" textAlign="Right">
            <ng-template #template let-fila>{{ pesos(fila.credito) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="credito" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
    <footer class="totales" aria-label="Totales de lo filtrado">
      <span>{{ c.datos().count | conteo: 'movimiento' : 'movimientos' }}</span>
      <span class="espacio"></span>
      <span>Débito <strong>{{ pesos(totales().debito) }}</strong></span>
      <span>Crédito <strong>{{ pesos(totales().credito) }}</strong></span>
      <span>
        {{ cuenta() ? 'Saldo' : 'Diferencia' }}
        <strong [class.descuadre]="!cuenta() && diferencia() !== 0">{{ pesos(diferencia()) }}</strong>
      </span>
    </footer>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: 100%;
      min-height: 22rem;
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .error {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .totales {
      display: flex;
      gap: 1.5rem;
      align-items: baseline;
      padding: 0.5rem 0.75rem;
      background: var(--mat-sys-surface-container);
      font-variant-numeric: tabular-nums;
    }
    .totales span {
      white-space: nowrap;
    }
    .espacio {
      flex: 1;
    }
    .descuadre {
      color: var(--mat-sys-error);
    }
    a {
      color: var(--mat-sys-primary);
    }
  `,
})
export class MovimientosLibro {
  private readonly api = inject(ContabilidadApi);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  readonly anio = input.required<number>();
  /** Solo los movimientos de esta cuenta (sin las columnas de la cuenta). */
  readonly cuenta = input<string | null>(null);

  protected readonly totales = signal<TotalesLibro>({ debito: '0', credito: '0' });
  protected readonly diferencia = () =>
    Math.round((Number(this.totales().debito) - Number(this.totales().credito)) * 100) / 100;
  protected readonly opcionesTipo = Object.entries(TIPOS_DOCUMENTO_LIBRO).map(([valor, texto]) => ({
    valor,
    texto,
  }));
  protected readonly nombreTipo = nombreTipo;
  protected readonly pesos = pesosLibro;
  protected readonly url = urlDocumentoLibro;
  protected readonly c = new CargadorGrilla<RegistroContable, Fila>(
    async (q) => {
      const r = await this.api.registros(this.anio(), this.cuenta(), q);
      this.totales.set(r.totales);
      return r;
    },
    aFila,
    ORDENABLES_REGISTRO,
  );

  constructor() {
    inject(Syncfusion).preparar();
    // Año, cuenta o filtros cambiados: desde la primera página.
    effect(() => {
      this.anio();
      this.cuenta();
      this.c.filtros.filtros();
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  protected urlTercero(f: Fila): string | null {
    return (f.tipoTercero === 1 || f.tipoTercero === 2) && f.idTercero
      ? `/v/terceros/${f.idTercero}`
      : null;
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    const nombre = this.cuenta()
      ? `registros-contables-${this.anio()}-${this.cuenta()}`
      : `registros-contables-${this.anio()}`;
    return this.c.exportar(this.vista(), formato, nombre, (f) => ({
      ...aFila(f),
      tipo: nombreTipo(f.tipo),
      tipoAmarre: nombreTipo(f.tipoAmarre),
    }));
  }
}
