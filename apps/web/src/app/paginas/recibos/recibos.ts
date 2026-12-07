import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  ResizeService,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import type { PagoRegistrado } from '../facturas/facturas-api';
import { CobroACliente } from './cobro-a-cliente';
import { ORDENABLES_RECIBO, type ReciboFicha, type ReciboFila, RecibosApi } from './recibos-api';

const TIPOS: Record<ReciboFila['tipo'], string> = {
  abono: 'Abono',
  anticipo: 'Anticipo',
  libre: 'Libre',
};
const ESTADOS: Record<ReciboFila['estado'], string> = {
  borrador: 'Borrador',
  validado: 'Validado',
  anulado: 'Anulado',
};
const TIPOS_FILTRO: OpcionFiltro[] = [
  { valor: '1', texto: 'Abono' },
  { valor: '2', texto: 'Anticipo' },
  { valor: '3', texto: 'Libre' },
];
const ESTADOS_FILTRO: OpcionFiltro[] = [
  { valor: '0', texto: 'Borrador' },
  { valor: '10', texto: 'Validado' },
  { valor: '20', texto: 'Anulado' },
];

type FilaGrilla = Omit<ReciboFila, 'valor'> & {
  valor: number;
  tipoTexto: string;
  estadoTexto: string;
};

type Ficha = ReciboFicha;
/** Factura u otro concepto que abonó el recibo (fila de la grilla). */
interface FilaPagado {
  idFactura: number | null;
  documento: string;
  referencia: string;
  valor: string;
  valorN: number;
}
type FilaLinea = Ficha['lineas'][number] & {
  cuentaTexto: string;
  detalleTexto: string;
  debitoN: number;
  creditoN: number;
};
type FilaAsiento = Ficha['asiento'][number] & {
  fechaIso: string | null;
  cuentaTexto: string;
  debitoN: number;
  creditoN: number;
};

type Panel = { modo: 'cobro' } | { modo: 'ficha'; id: number };

/**
 * Recibos de caja (reemplaza contabilidad_list.php?action=recibosCaja): listado del servidor de
 * todos los tipos y orígenes (los de "Registrar pago" de las facturas de venta, el POS e integros),
 * con filtros por columna, total del valor filtrado y exportar; clic o Enter en un recibo → ficha en
 * el panel con medios de pago, facturas abonadas, líneas y asiento.
 * En la ficha, lo pagado, las líneas y el asiento van en grillas con filtros, exportar y vista
 * (claves `recibo-abonado`, `recibo-lineas` y `recibo-asiento`); los totales del asiento, bajo su grilla.
 *
 * Gestionar: cobrar a un cliente (una o varias facturas, el "Registrar pago" de la factura de
 * venta) y anular los borradores que dejó integros. Los recibos validados se anulan o modifican
 * todavía en integros.
 *
 * Corrige integros: el tipo Libre se muestra y se filtra (integros lo pintaba como "Anticipo").
 *
 * Teclas: N cobrar a un cliente; en la ficha X anular borrador, Esc cierra.
 */
@Component({
  selector: 'erp-recibos',
  imports: [
    Atajo,
    BarraGrilla,
    CobroACliente,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>move_to_inbox</mat-icon> Recibos de caja</h1>
      <span class="espacio"></span>
      @if (puedeCobrar()) {
        <button
          mat-flat-button
          erpAtajo="N"
          erpAtajoEtiqueta="Cobrar a un cliente"
          (click)="cobrar()"
        >
          <mat-icon>add</mat-icon> Cobrar a un cliente
        </button>
      }
    </header>
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div
      class="contenedor-grilla"
      [class.cargando]="c.cargando()"
      (keydown.enter)="abrirSeleccionado()"
    >
      <ejs-grid
        #grilla
        erpVistaGrilla="recibos-caja"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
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
        (rowDataBound)="marcarFila($event)"
        (dataStateChange)="c.cargar($event)"
        (recordClick)="clic($event)"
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
          <e-column field="ref" headerText="Referencia" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fecha" headerText="Fecha" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tercero" headerText="Tercero" width="240">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipoTexto" headerText="Tipo" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="tipo"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="tiposFiltro"
              />
            </ng-template>
          </e-column>
          <e-column field="valor" headerText="Valor" width="150" textAlign="Right">
            <ng-template #template let-fila>
              {{ pesos(fila.valor) }}
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="valor" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="medioPago" headerText="Medio de pago" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="medioPago" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estadoTexto" headerText="Estado" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="estadosFiltro"
              />
            </ng-template>
          </e-column>
          <e-column field="observacion" headerText="Observación" width="280">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="observacion" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="creador" headerText="Creador" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="creador" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaModificacion" headerText="Modificado" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaModificacion" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="modificador" headerText="Modificador" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="modificador" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
    <p class="pie">
      Total de lo filtrado ({{ c.datos().count }} recibos):
      <strong>{{ pesos(valorTotal()) }}</strong>
    </p>

    @if (panel(); as pn) {
      @if (pn.modo === 'cobro') {
        <erp-panel-lateral
          titulo="Cobrar a un cliente"
          subtitulo="Recibo de caja"
          (cerrar)="panel.set(null)"
        >
          <erp-cobro-a-cliente (registrado)="alCobrar($event)" (cancelar)="panel.set(null)" />
        </erp-panel-lateral>
      } @else {
        <erp-panel-lateral
          [titulo]="ficha()?.ref ?? 'Recibo de caja'"
          subtitulo="Recibo de caja"
          (cerrar)="panel.set(null)"
        >
          @if (errorPanel(); as m) {
            <div class="error" role="alert"><mat-icon>error</mat-icon> {{ m }}</div>
          }
          @if (ficha(); as e) {
            <p class="estado">
              <span class="chip" [class]="e.estado">{{ estados[e.estado] }}</span>
              <span>{{ tipos[e.tipo] }}</span>
              <span class="tenue">· {{ e.fecha }}</span>
              @if (e.creador) {
                <span class="tenue">· creado {{ e.fechaCreacion }} por {{ e.creador }}</span>
              }
              @if (e.modificador) {
                <span class="tenue">
                  · modificado {{ e.fechaModificacion }} por {{ e.modificador }}
                </span>
              }
            </p>
            <dl class="datos">
              <dt>Tercero</dt>
              <dd>
                {{ e.tercero ?? '—' }}
                @if (e.tipoTercero === 'empleado') {
                  <span class="tenue">(empleado)</span>
                }
              </dd>
              <dt>Valor</dt>
              <dd class="num-izq">
                {{ pesos(e.valor) }}
              </dd>
              @if (e.observacion) {
                <dt>Observación</dt>
                <dd>{{ e.observacion }}</dd>
              }
            </dl>
            @if (e.estado === 'validado') {
              <p class="bloqueo">
                <mat-icon>info</mat-icon> Los recibos validados por ahora se anulan o modifican en
                integros.
              </p>
            }
            <div class="acciones">
              <span class="espacio"></span>
              @if (anulable(e)) {
                <button
                  mat-stroked-button
                  class="peligro"
                  erpAtajo="X"
                  [disabled]="ocupado()"
                  (click)="anular(e)"
                >
                  <mat-icon>block</mat-icon>
                  Anular borrador
                </button>
              }
            </div>

            @if (e.medios.length) {
              <h3>Medios de pago</h3>
              <dl class="pares">
                @for (m of e.medios; track $index) {
                  <dt>{{ m.banco }}</dt>
                  <dd>{{ pesos(m.valor) }}</dd>
                }
              </dl>
            }
            @if (e.facturas.length || e.otrosConceptos.length) {
              <h3>Abonó</h3>
              <ejs-grid
                erpVistaGrilla="recibo-abonado"
                #vistaPagado="vistaGrilla"
                [dataSource]="pagadoVista()"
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
                    [vista]="vistaPagado"
                    [filtrosActivos]="filtrosPagado.filtros().size"
                    [exportable]="true"
                    [ocupado]="ocupado()"
                    (excel)="exportarPanel(vistaPagado, pagadoVista(), 'recibo-abonado', 'excel')"
                    (csv)="exportarPanel(vistaPagado, pagadoVista(), 'recibo-abonado', 'csv')"
                    (recargar)="recargarFicha()"
                    (quitarFiltros)="filtrosPagado.limpiar()"
                  />
                </ng-template>
                <e-columns>
                  <e-column field="documento" headerText="Documento" width="200">
                    <ng-template #template let-x>
                      @if (x.idFactura) {
                        <a [href]="'/v/facturas/' + x.idFactura" target="_blank" rel="noopener">{{
                          x.documento
                        }}</a>
                      } @else {
                        {{ x.documento }}
                      }
                    </ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna
                        campo="documento"
                        tipo="texto"
                        [filtros]="filtrosPagado"
                      />
                    </ng-template>
                  </e-column>
                  <e-column field="referencia" headerText="Ref. cliente" width="160">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna
                        campo="referencia"
                        tipo="texto"
                        [filtros]="filtrosPagado"
                      />
                    </ng-template>
                  </e-column>
                  <e-column
                    field="valorN"
                    headerText="Valor"
                    width="150"
                    textAlign="Right"
                    type="number"
                  >
                    <ng-template #template let-x>{{ pesos(x.valor) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="valorN" tipo="numero" [filtros]="filtrosPagado" />
                    </ng-template>
                  </e-column>
                </e-columns>
              </ejs-grid>
            }
            @if (e.lineas.length) {
              <h3>Líneas</h3>
              <ejs-grid
                erpVistaGrilla="recibo-lineas"
                #vistaLineas="vistaGrilla"
                [dataSource]="lineasVista()"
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
                    [vista]="vistaLineas"
                    [filtrosActivos]="filtrosLineas.filtros().size"
                    [exportable]="true"
                    [ocupado]="ocupado()"
                    (excel)="exportarPanel(vistaLineas, lineasVista(), 'recibo-lineas', 'excel')"
                    (csv)="exportarPanel(vistaLineas, lineasVista(), 'recibo-lineas', 'csv')"
                    (recargar)="recargarFicha()"
                    (quitarFiltros)="filtrosLineas.limpiar()"
                  />
                </ng-template>
                <e-columns>
                  <e-column field="cuentaTexto" headerText="Cuenta" width="220">
                    <ng-template #template let-x
                      >{{ x.cuenta }}
                      <small class="tenue">{{ x.nombreCuenta ?? '' }}</small></ng-template
                    >
                    <ng-template #filterTemplate>
                      <erp-filtro-columna
                        campo="cuentaTexto"
                        tipo="texto"
                        [filtros]="filtrosLineas"
                      />
                    </ng-template>
                  </e-column>
                  <e-column field="tercero" headerText="Tercero" width="180">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosLineas" />
                    </ng-template>
                  </e-column>
                  <e-column field="detalleTexto" headerText="Detalle" width="220">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna
                        campo="detalleTexto"
                        tipo="texto"
                        [filtros]="filtrosLineas"
                      />
                    </ng-template>
                  </e-column>
                  <e-column
                    field="debitoN"
                    headerText="Débito"
                    width="140"
                    textAlign="Right"
                    type="number"
                  >
                    <ng-template #template let-x>{{ montoONada(x.debito) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="debitoN" tipo="numero" [filtros]="filtrosLineas" />
                    </ng-template>
                  </e-column>
                  <e-column
                    field="creditoN"
                    headerText="Crédito"
                    width="140"
                    textAlign="Right"
                    type="number"
                  >
                    <ng-template #template let-x>{{ montoONada(x.credito) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna
                        campo="creditoN"
                        tipo="numero"
                        [filtros]="filtrosLineas"
                      />
                    </ng-template>
                  </e-column>
                </e-columns>
              </ejs-grid>
            }
            <h3>Asiento contable</h3>
            @if (e.asiento.length) {
              <ejs-grid
                erpVistaGrilla="recibo-asiento"
                #vistaAsiento="vistaGrilla"
                [dataSource]="asientoVista()"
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
                    [vista]="vistaAsiento"
                    [filtrosActivos]="filtrosAsiento.filtros().size"
                    [exportable]="true"
                    [ocupado]="ocupado()"
                    (excel)="exportarPanel(vistaAsiento, asientoVista(), 'recibo-asiento', 'excel')"
                    (csv)="exportarPanel(vistaAsiento, asientoVista(), 'recibo-asiento', 'csv')"
                    (recargar)="recargarFicha()"
                    (quitarFiltros)="filtrosAsiento.limpiar()"
                  />
                </ng-template>
                <e-columns>
                  <e-column field="fechaIso" headerText="Fecha" width="120">
                    <ng-template #template let-x>{{ x.fecha }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna
                        campo="fechaIso"
                        tipo="fecha"
                        [filtros]="filtrosAsiento"
                      />
                    </ng-template>
                  </e-column>
                  <e-column field="cuentaTexto" headerText="Cuenta" width="240">
                    <ng-template #template let-x
                      >{{ x.cuenta }} <small class="tenue">{{ x.nombre }}</small></ng-template
                    >
                    <ng-template #filterTemplate>
                      <erp-filtro-columna
                        campo="cuentaTexto"
                        tipo="texto"
                        [filtros]="filtrosAsiento"
                      />
                    </ng-template>
                  </e-column>
                  <e-column field="tercero" headerText="Tercero" width="180">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosAsiento" />
                    </ng-template>
                  </e-column>
                  <e-column
                    field="debitoN"
                    headerText="Débito"
                    width="140"
                    textAlign="Right"
                    type="number"
                  >
                    <ng-template #template let-x>{{ montoONada(x.debito) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna
                        campo="debitoN"
                        tipo="numero"
                        [filtros]="filtrosAsiento"
                      />
                    </ng-template>
                  </e-column>
                  <e-column
                    field="creditoN"
                    headerText="Crédito"
                    width="140"
                    textAlign="Right"
                    type="number"
                  >
                    <ng-template #template let-x>{{ montoONada(x.credito) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna
                        campo="creditoN"
                        tipo="numero"
                        [filtros]="filtrosAsiento"
                      />
                    </ng-template>
                  </e-column>
                </e-columns>
              </ejs-grid>
              <div class="totales">
                <span>Totales{{ filtrosAsiento.filtros().size ? ' (filas filtradas)' : '' }}</span>
                <span
                  >Débito <strong>{{ pesos(sumaAsiento().debito) }}</strong></span
                >
                <span
                  >Crédito <strong>{{ pesos(sumaAsiento().credito) }}</strong></span
                >
              </div>
            } @else {
              <p class="tenue">Sin asiento contable.</p>
            }
            <p class="teclas">
              @if (anulable(e)) {
                X anular ·
              }
              Esc cerrar
            </p>
          } @else if (!errorPanel()) {
            <p class="tenue">Cargando…</p>
          }
        </erp-panel-lateral>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 1rem;
      height: calc(100vh - 6rem);
      box-sizing: border-box;
    }
    .cabecera,
    .acciones,
    .estado {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.4rem;
    }
    .espacio {
      flex: 1;
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .contenedor-grilla ::ng-deep .e-row.anulado td {
      color: var(--mat-sys-on-surface-variant);
      text-decoration: line-through;
    }
    .pie {
      margin: 0;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .bloqueo {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 0.75rem;
      background: var(--mat-sys-surface-container-high);
    }
    .chip {
      padding: 0.15rem 0.6rem;
      font-size: 0.8rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .chip.validado {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.anulado {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .datos {
      display: grid;
      grid-template-columns: 8rem 1fr;
      gap: 0.25rem 0.75rem;
      margin: 0.75rem 0;
    }
    .datos dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
    }
    h3 {
      margin: 1rem 0 0.25rem;
      font-size: 1rem;
    }
    .pares {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 0;
      margin: 0;
      font-size: 0.875rem;
    }
    .pares dt,
    .pares dd {
      margin: 0;
      padding: 0.3rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .pares dd {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 0.4rem 1.5rem;
      padding: 0.5rem 0.6rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .tenue,
    .teclas {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .pista {
      display: block;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.75rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
  `,
})
export class RecibosPagina {
  private readonly api = inject(RecibosApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild<VistaGrilla>('vista');

  protected readonly pesos = formatoPesos;
  protected readonly tipos = TIPOS;
  protected readonly estados = ESTADOS;
  protected readonly tiposFiltro = TIPOS_FILTRO;
  protected readonly estadosFiltro = ESTADOS_FILTRO;
  protected readonly valorTotal = signal('0');
  protected readonly c = new CargadorGrilla<ReciboFila, FilaGrilla>(
    async (q) => {
      const r = await this.api.consultar(q);
      this.valorTotal.set(r.valorTotal);
      return r;
    },
    (f) => ({
      ...f,
      valor: Number(f.valor),
      tipoTexto: TIPOS[f.tipo],
      estadoTexto: ESTADOS[f.estado],
    }),
    ORDENABLES_RECIBO,
  );

  /** Cobrar: el mismo permiso que "Registrar pago" en la factura de venta. */
  protected readonly puedeCobrar = computed(
    () => this.sesion.tiene('facture.lire') && this.sesion.tiene('facture.paiement'),
  );
  protected readonly panel = signal<Panel | null>(null);
  protected readonly ficha = signal<ReciboFicha | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly filtrosPagado = new FiltrosGrilla();
  protected readonly filtrosLineas = new FiltrosGrilla();
  protected readonly filtrosAsiento = new FiltrosGrilla();
  protected readonly pagadoVista = computed<FilaPagado[]>(() => {
    const e = this.ficha();
    if (!e) return [];
    return [
      ...e.facturas.map((f) => ({
        idFactura: f.id,
        documento: f.ref,
        referencia: f.refCliente ?? '',
        valor: f.valor,
        valorN: Number(f.valor),
      })),
      ...e.otrosConceptos.map((o) => ({
        idFactura: null,
        documento: o.concepto,
        referencia: '',
        valor: o.valor,
        valorN: Number(o.valor),
      })),
    ].filter((x) => this.filtrosPagado.cumple(x as unknown as Record<string, unknown>));
  });
  protected readonly lineasVista = computed<FilaLinea[]>(() =>
    (this.ficha()?.lineas ?? [])
      .map((l) => ({
        ...l,
        cuentaTexto: `${l.cuenta} ${l.nombreCuenta ?? ''}`.trim(),
        detalleTexto: `${l.detalle ?? ''} ${l.descripcion ?? ''}`.trim(),
        debitoN: Number(l.debito),
        creditoN: Number(l.credito),
      }))
      .filter((x) => this.filtrosLineas.cumple(x as unknown as Record<string, unknown>)),
  );
  protected readonly asientoVista = computed<FilaAsiento[]>(() =>
    (this.ficha()?.asiento ?? [])
      .map((a) => ({
        ...a,
        fechaIso: a.fecha ? a.fecha.slice(0, 10) : null,
        cuentaTexto: `${a.cuenta} ${a.nombre}`.trim(),
        debitoN: Number(a.debito),
        creditoN: Number(a.credito),
      }))
      .filter((x) => this.filtrosAsiento.cumple(x as unknown as Record<string, unknown>)),
  );
  /** Totales del asiento (de las filas filtradas), en centavos enteros. */
  protected readonly sumaAsiento = computed(() => {
    let d = 0;
    let cr = 0;
    for (const a of this.asientoVista()) {
      d += Math.round(Number(a.debito) * 100);
      cr += Math.round(Number(a.credito) * 100);
    }
    return { debito: String(d / 100), credito: String(cr / 100) };
  });

  protected marcarFila(a: RowDataBoundEventArgs): void {
    const f = a.data as FilaGrilla | undefined;
    if (f?.estado === 'anulado') a.row?.classList.add('anulado');
  }

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.c.filtros.filtros();
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  protected montoONada(v: string): string {
    return Number(v) === 0 ? '' : this.pesos(v);
  }

  protected cobrar(): void {
    this.panel.set({ modo: 'cobro' });
  }

  protected clic(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaGrilla | undefined;
    if (f) void this.abrir(f.id);
  }

  protected abrirSeleccionado(): void {
    if (this.panel()) return;
    const f = this.grilla()?.getSelectedRecords()[0] as FilaGrilla | undefined;
    if (f) void this.abrir(f.id);
  }

  private async abrir(id: number): Promise<void> {
    this.filtrosPagado.limpiar();
    this.filtrosLineas.limpiar();
    this.filtrosAsiento.limpiar();
    this.errorPanel.set(null);
    this.ficha.set(null);
    this.panel.set({ modo: 'ficha', id });
    try {
      this.ficha.set(await this.api.ficha(id));
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    }
  }

  /** Aquí solo se anulan borradores (los que deja integros); los validados, en integros. */
  protected anulable(e: ReciboFicha): boolean {
    return e.estado === 'borrador';
  }

  protected alCobrar(r: PagoRegistrado): void {
    this.panel.set(null);
    this.aviso.open(
      `Pago ${r.refPago} registrado con el recibo de caja ${r.refRecibo}.`,
      'Cerrar',
      { duration: 8000 },
    );
    void this.c.cargar();
  }

  protected async anular(e: ReciboFicha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Anular el borrador',
      mensaje: `¿Anular el borrador ${e.ref}? No tiene pago, movimientos de banco ni asiento: solo queda anulado.`,
      aceptar: 'Anular',
      peligro: true,
      icono: 'block',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const r = await this.api.anular(e.id);
      this.aviso.open(`${r.ref}: ${r.mensaje}`, 'Cerrar', { duration: 8000 });
      await this.c.cargar();
      this.ficha.set(await this.api.ficha(e.id));
    } catch (err) {
      this.errorPanel.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Vuelve a pedir la ficha abierta (botón recargar de las grillas del panel). */
  protected async recargarFicha(): Promise<void> {
    const pn = this.panel();
    if (pn?.modo !== 'ficha') return;
    try {
      this.ficha.set(await this.api.ficha(pn.id));
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    }
  }

  /** Exporta una grilla del panel con sus filas filtradas. */
  protected exportarPanel(
    vista: VistaGrilla,
    filas: object[],
    nombre: string,
    formato: 'excel' | 'csv',
  ): void {
    void vista.exportar(formato, filas, nombre);
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'recibos-caja', (f) => ({
      ...f,
      tipo: TIPOS[f.tipo],
      estado: ESTADOS[f.estado],
      valor: Number(f.valor),
    }));
  }
}
