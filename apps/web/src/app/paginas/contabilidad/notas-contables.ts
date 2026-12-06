import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { pesosLibro } from './contabilidad-api';
import {
  type CatalogosNota,
  ESTADOS_NOTA,
  type Nota,
  type NotaFila,
  NotasApi,
  ORDENABLES_NOTA,
  ORIGENES_NOTA,
  type TerceroNota,
} from './notas-api';
import {
  aEntrada,
  centavos,
  desdeLinea,
  type FormLineaNota,
  lineaVacia,
  totalesLineas,
} from './notas-lineas';

type FilaGrilla = Omit<NotaFila, 'total'> & {
  total: number;
  estadoTexto: string;
  origenTexto: string;
};

/** Validación hecha en el navegador: su texto se muestra tal cual. */
class Aviso extends Error {}

/** Columnas del editor que se recorren con ↑/↓. */
type Columna = 'detalle' | 'descripcion' | 'base' | 'debito' | 'credito';

const hoy = () => new Date().toLocaleDateString('sv');

/**
 * Notas contables (reemplaza la pestaña Notas de contabilidad_list.php y notasContables_form.php):
 * listado del servidor; clic o Enter en una nota → panel con su cabecera y sus movimientos. Un
 * borrador se edita en el panel (cuenta y tercero con búsqueda, montos con máscara de moneda,
 * totales y diferencia al vuelo); validar le da el consecutivo y la contabiliza. Atajos: N nueva.
 * En el panel: A agregar movimiento, G o Ctrl+S guardar, V validar, M modificar, X anular,
 * C clonar; ↑/↓ entre movimientos y Ctrl+Supr quita el movimiento; Esc cierra.
 *
 * Aún no (se hacen en integros): notas que mueven bancos, cruces con facturas y anticipos, cargue
 * desde Excel y soportes. Permiso integros.notas.write.
 */
@Component({
  selector: 'erp-notas-contables',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="barra">
      <span class="ayuda">Clic o Enter en una nota para verla o editarla.</span>
      <span class="espacio"></span>
      <button mat-flat-button erpAtajo="N" (click)="nueva()">
        <mat-icon>add</mat-icon> Nueva nota
      </button>
    </div>
    @if (c.error(); as e) {
      <div class="error" role="alert">{{ e }}</div>
    }
    <div
      class="contenedor-grilla"
      [class.cargando]="c.cargando()"
      (keydown.enter)="abrirSeleccionada()"
    >
      <ejs-grid
        #grilla
        erpVistaGrilla="notas-contables"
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
          <e-column field="ref" headerText="Referencia" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fecha" headerText="Fecha" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estadoTexto" headerText="Estado" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesEstado"
              />
            </ng-template>
          </e-column>
          <e-column field="total" headerText="Total" width="150" textAlign="Right">
            <ng-template #template let-fila>{{ pesos(fila.total) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="total" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="observacion" headerText="Observación" width="320">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="observacion" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="origenTexto" headerText="Origen" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="origen"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesOrigen"
              />
            </ng-template>
          </e-column>
          <e-column field="creador" headerText="Creador" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="creador" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaModificacion" headerText="Modificada" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaModificacion" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="modificador" headerText="Modificador" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="modificador" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (abierto()) {
      <erp-panel-lateral [titulo]="titulo()" subtitulo="Nota contable" (cerrar)="cerrarPanel()">
        @if (errorPanel(); as m) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ m }}</div>
        }
        @if (nota() || nuevo()) {
          <div class="editor" (keydown.control.s)="atajoGuardar($event)">
            <section class="cabecera">
              @if (nota(); as n) {
                <p class="estado">
                  <span class="chip" [class]="'e' + n.estado">{{ estados[n.estado] }}</span>
                  @if (n.origen) {
                    <span class="tenue">· {{ origenes[n.origen] ?? n.origen }}</span>
                  }
                  @if (n.creador) {
                    <span class="tenue">· creada {{ n.fechaCreacion }} por {{ n.creador }}</span>
                  }
                  @if (n.modificador) {
                    <span class="tenue">
                      · modificada {{ n.fechaModificacion }} por {{ n.modificador }}
                    </span>
                  }
                </p>
              }
              <div class="fila-cabecera">
                <mat-form-field class="fecha">
                  <mat-label>Fecha</mat-label>
                  <input
                    matInput
                    type="date"
                    name="fecha"
                    required
                    data-primero
                    [readonly]="!editable()"
                    [(ngModel)]="fecha"
                  />
                </mat-form-field>
                <mat-form-field class="crece">
                  <mat-label>Observación</mat-label>
                  <input
                    matInput
                    name="observacion"
                    maxlength="5000"
                    [readonly]="!editable()"
                    [(ngModel)]="observacion"
                  />
                </mat-form-field>
              </div>
              <div class="acciones">
                @if (editable()) {
                  <button mat-stroked-button erpAtajo="A" (click)="agregar()">
                    <mat-icon>add</mat-icon> Agregar movimiento
                  </button>
                  <button mat-stroked-button erpAtajo="G" [disabled]="ocupado()" (click)="guardar()">
                    <mat-icon>save</mat-icon> Guardar borrador
                  </button>
                  <button
                    mat-flat-button
                    erpAtajo="V"
                    [disabled]="ocupado() || !totales().cuadra"
                    (click)="validar()"
                  >
                    <mat-icon>task_alt</mat-icon> Validar
                  </button>
                }
                @if (nota(); as n) {
                  @if (gestionable() && n.estado === 10) {
                    <button
                      mat-stroked-button
                      erpAtajo="M"
                      [disabled]="ocupado()"
                      (click)="accion('modificar')"
                    >
                      <mat-icon>edit</mat-icon> Modificar
                    </button>
                  }
                  <button
                    mat-stroked-button
                    erpAtajo="C"
                    [disabled]="ocupado()"
                    (click)="accion('clonar')"
                  >
                    <mat-icon>content_copy</mat-icon> Clonar
                  </button>
                  <span class="espacio"></span>
                  @if (gestionable() && n.estado !== 20) {
                    <button
                      mat-stroked-button
                      class="peligro"
                      erpAtajo="X"
                      [disabled]="ocupado()"
                      (click)="anular()"
                    >
                      <mat-icon>block</mat-icon> Anular
                    </button>
                  }
                }
              </div>
            </section>

            <div class="tabla">
              <table #tabla class="lineas">
                <thead>
                  <tr>
                    <th class="n">#</th>
                    <th class="cuenta">Cuenta</th>
                    <th class="tercero">Tercero</th>
                    <th class="texto">Detalle</th>
                    <th class="texto">Descripción</th>
                    @if (catalogos()?.centrosActivos) {
                      <th class="texto">Centro de costos</th>
                    }
                    <th class="num base">Base</th>
                    <th class="num monto">Débito</th>
                    <th class="num monto">Crédito</th>
                    @if (editable()) {
                      <th class="quitar"></th>
                    }
                  </tr>
                </thead>
                <tbody>
                  @if (editable()) {
                    @for (l of lineas(); track l; let i = $index) {
                      <tr (keydown.control.delete)="quitar(i, $event)">
                        <td class="n">{{ i + 1 }}</td>
                        <td class="cuenta">
                          <input
                            class="celda"
                            [attr.data-fila]="i"
                            data-col="cuenta"
                            inputmode="numeric"
                            [attr.aria-label]="'Cuenta del movimiento ' + (i + 1)"
                            [ngModel]="l.cuenta"
                            (ngModelChange)="escribirCuenta(l, $event)"
                            (focus)="cuentas.set([]); seleccionar($event)"
                            [matAutocomplete]="acCuenta"
                          />
                          <mat-autocomplete
                            #acCuenta="matAutocomplete"
                            [displayWith]="mostrarCuenta"
                            panelWidth="26rem"
                            (optionSelected)="elegirCuenta(l, $event.option.value)"
                          >
                            @for (x of cuentas(); track x.codigo) {
                              <mat-option [value]="x">{{ x.codigo }} · {{ x.nombre }}</mat-option>
                            }
                          </mat-autocomplete>
                          @if (l.nombreCuenta) {
                            <small class="tenue">{{ l.nombreCuenta }}</small>
                          }
                        </td>
                        <td class="tercero">
                          <input
                            class="celda"
                            [attr.data-fila]="i"
                            data-col="tercero"
                            [attr.aria-label]="'Tercero del movimiento ' + (i + 1)"
                            [class.mal]="l.tipoTercero !== 0 && l.idTercero === 0"
                            [ngModel]="l.tercero"
                            (ngModelChange)="escribirTercero(l, $event)"
                            (focus)="terceros.set([]); seleccionar($event)"
                            [matAutocomplete]="acTercero"
                          />
                          <mat-autocomplete
                            #acTercero="matAutocomplete"
                            [displayWith]="mostrarTercero"
                            panelWidth="26rem"
                            (optionSelected)="elegirTercero(l, $event.option.value)"
                          >
                            <mat-option [value]="null">{{ empresa() }} (la empresa)</mat-option>
                            @for (x of terceros(); track x.tipo + '-' + x.id) {
                              <mat-option [value]="x">
                                {{ x.nombre }}
                                <span class="tenue">
                                  {{ x.documento ?? '' }} {{ x.tipo === 3 ? '· empleado' : '' }}
                                </span>
                              </mat-option>
                            }
                          </mat-autocomplete>
                        </td>
                        <td>
                          <input
                            class="celda"
                            maxlength="128"
                            [attr.data-fila]="i"
                            data-col="detalle"
                            [attr.aria-label]="'Detalle del movimiento ' + (i + 1)"
                            [(ngModel)]="l.detalle"
                            (keydown.arrowdown)="mover($event, i + 1, 'detalle')"
                            (keydown.arrowup)="mover($event, i - 1, 'detalle')"
                          />
                        </td>
                        <td>
                          <input
                            class="celda"
                            maxlength="128"
                            [attr.data-fila]="i"
                            data-col="descripcion"
                            [attr.aria-label]="'Descripción del movimiento ' + (i + 1)"
                            [(ngModel)]="l.descripcion"
                            (keydown.arrowdown)="mover($event, i + 1, 'descripcion')"
                            (keydown.arrowup)="mover($event, i - 1, 'descripcion')"
                          />
                        </td>
                        @if (catalogos()?.centrosActivos) {
                          <td>
                            <select
                              class="celda"
                              [attr.aria-label]="'Centro de costos del movimiento ' + (i + 1)"
                              [(ngModel)]="l.idCentroCostos"
                            >
                              <option value="">—</option>
                              @for (x of catalogos()?.centros ?? []; track x.id) {
                                <option [value]="'' + x.id">{{ x.nombre }}</option>
                              }
                            </select>
                          </td>
                        }
                        <td class="num">
                          <input
                            class="celda"
                            erpMoneda
                            [attr.data-fila]="i"
                            data-col="base"
                            [attr.aria-label]="'Base del movimiento ' + (i + 1)"
                            [(ngModel)]="l.base"
                            (keydown.arrowdown)="mover($event, i + 1, 'base')"
                            (keydown.arrowup)="mover($event, i - 1, 'base')"
                          />
                        </td>
                        <td class="num">
                          <input
                            class="celda"
                            erpMoneda
                            [attr.data-fila]="i"
                            data-col="debito"
                            [attr.aria-label]="'Débito del movimiento ' + (i + 1)"
                            [ngModel]="l.debito"
                            (ngModelChange)="l.debito = $event; recalcular()"
                            (keydown.arrowdown)="mover($event, i + 1, 'debito')"
                            (keydown.arrowup)="mover($event, i - 1, 'debito')"
                          />
                        </td>
                        <td class="num">
                          <input
                            class="celda"
                            erpMoneda
                            [attr.data-fila]="i"
                            data-col="credito"
                            [attr.aria-label]="'Crédito del movimiento ' + (i + 1)"
                            [ngModel]="l.credito"
                            (ngModelChange)="l.credito = $event; recalcular()"
                            (keydown.arrowdown)="mover($event, i + 1, 'credito')"
                            (keydown.arrowup)="mover($event, i - 1, 'credito')"
                            (keydown.enter)="enterEnCredito(i)"
                          />
                        </td>
                        <td>
                          <button
                            mat-icon-button
                            type="button"
                            matTooltip="Quitar movimiento (Ctrl+Supr)"
                            [attr.aria-label]="'Quitar el movimiento ' + (i + 1)"
                            (click)="quitar(i)"
                          >
                            <mat-icon>close</mat-icon>
                          </button>
                        </td>
                      </tr>
                    }
                  } @else {
                    @for (l of nota()?.lineas ?? []; track $index; let i = $index) {
                      <tr>
                        <td class="n">{{ i + 1 }}</td>
                        <td class="cuenta">
                          {{ l.cuenta }}
                          <small class="tenue">{{ l.nombreCuenta ?? '' }}</small>
                        </td>
                        <td class="tercero">
                          {{ l.tipoTercero === 0 ? empresa() : (l.tercero ?? '#' + l.idTercero) }}
                        </td>
                        <td>{{ l.detalle }}</td>
                        <td>{{ l.descripcion }}</td>
                        @if (catalogos()?.centrosActivos) {
                          <td>{{ l.centroCostos ?? '' }}</td>
                        }
                        <td class="num">{{ montoONada(l.base) }}</td>
                        <td class="num">{{ montoONada(l.debito) }}</td>
                        <td class="num">{{ montoONada(l.credito) }}</td>
                      </tr>
                    } @empty {
                      <tr>
                        <td colspan="9" class="tenue">La nota no tiene movimientos.</td>
                      </tr>
                    }
                  }
                </tbody>
                <tfoot>
                  <tr>
                    <td [attr.colspan]="catalogos()?.centrosActivos ? 7 : 6" class="num">Totales</td>
                    <td class="num">{{ pesos(totales().debito) }}</td>
                    <td class="num">{{ pesos(totales().credito) }}</td>
                    @if (editable()) {
                      <td></td>
                    }
                  </tr>
                </tfoot>
              </table>
            </div>
            <p class="diferencia" [class.descuadre]="!totales().cuadra">
              @if (totales().cuadra) {
                <mat-icon>check_circle</mat-icon> La nota cuadra.
              } @else {
                <mat-icon>warning</mat-icon>
                Diferencia (débito − crédito): <strong>{{ pesos(totales().diferencia) }}</strong>
              }
            </p>
            <p class="teclas">
              @if (editable()) {
                A agregar movimiento · G o Ctrl+S guardar · V validar · ↑/↓ entre movimientos ·
                Enter en el crédito del último agrega otro · Ctrl+Supr quita el movimiento ·
              }
              @if (nota()?.estado === 10) {
                M modificar ·
              }
              @if (nota()) {
                C clonar · X anular ·
              }
              Esc cerrar
            </p>
          </div>
        } @else {
          <p class="tenue">Cargando…</p>
        }
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100vh - 14rem);
      min-height: 24rem;
    }
    .barra,
    .acciones,
    .fila-cabecera,
    .estado {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .estado {
      margin: 0 0 0.75rem;
    }
    .crece {
      flex: 1;
    }
    .fecha {
      width: 11rem;
    }
    .ayuda,
    .tenue {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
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
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      margin-bottom: 0.5rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .chip {
      padding: 0.15rem 0.6rem;
      font-size: 0.8rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .chip.e10 {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.e20 {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .tabla {
      margin-top: 0.75rem;
      overflow-x: auto;
    }
    .lineas {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .lineas th,
    .lineas td {
      text-align: left;
      padding: 0.25rem 0.35rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      vertical-align: top;
    }
    .lineas th {
      background: var(--mat-sys-surface-container-high);
      white-space: nowrap;
    }
    .lineas .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .lineas .n {
      width: 2rem;
      color: var(--mat-sys-on-surface-variant);
    }
    /* Anchos fijos: caben en el panel de 800 px sin barra horizontal (maximizado, más aire). */
    .lineas {
      table-layout: fixed;
      min-width: 46rem;
    }
    .lineas th.n {
      width: 1.75rem;
    }
    .lineas th.cuenta {
      width: 13%;
    }
    .lineas th.tercero {
      width: 16%;
    }
    .lineas th.base {
      width: 9%;
    }
    .lineas th.monto {
      width: 15.5%;
    }
    .lineas th.quitar {
      width: 2.5rem;
    }
    .lineas td {
      overflow-wrap: break-word;
    }
    .lineas td button {
      width: 2rem;
      height: 2rem;
      padding: 0.25rem;
    }
    .lineas small {
      display: block;
      font-size: 0.72rem;
      overflow-wrap: normal;
    }
    .lineas tfoot td {
      font-weight: 600;
      background: var(--mat-sys-surface-container);
    }
    .celda {
      width: 100%;
      box-sizing: border-box;
      padding: 0.35rem 0.3rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0;
      background: var(--mat-sys-surface);
      color: var(--mat-sys-on-surface);
      font: inherit;
    }
    .celda:focus {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: -1px;
    }
    .celda.mal {
      border-color: var(--mat-sys-error);
    }
    .diferencia {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      color: var(--mat-sys-primary);
    }
    .diferencia.descuadre {
      color: var(--mat-sys-error);
    }
    .teclas {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.8rem;
    }
  `,
})
export class NotasContables implements OnInit {
  private readonly api = inject(NotasApi);
  private readonly dialogo = inject(MatDialog);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);
  private readonly tabla = viewChild<ElementRef<HTMLTableElement>>('tabla');

  protected readonly estados = ESTADOS_NOTA;
  protected readonly origenes = ORIGENES_NOTA;
  protected readonly opcionesEstado: OpcionFiltro[] = Object.entries(ESTADOS_NOTA).map(
    ([valor, texto]) => ({ valor, texto }),
  );
  protected readonly opcionesOrigen: OpcionFiltro[] = Object.entries(ORIGENES_NOTA).map(
    ([valor, texto]) => ({ valor, texto }),
  );
  protected readonly pesos = pesosLibro;
  protected readonly c = new CargadorGrilla<NotaFila, FilaGrilla>(
    (q) => this.api.consultar(q),
    (f) => ({
      ...f,
      total: Number(f.total),
      estadoTexto: ESTADOS_NOTA[f.estado] ?? String(f.estado),
      origenTexto: ORIGENES_NOTA[f.origen ?? ''] ?? f.origen ?? '',
    }),
    ORDENABLES_NOTA,
  );

  protected readonly catalogos = signal<CatalogosNota | null>(null);
  protected readonly empresa = computed(() => this.catalogos()?.empresa ?? 'Empresa');
  protected readonly abierto = signal(false);
  protected readonly nuevo = signal(false);
  protected readonly nota = signal<Nota | null>(null);
  protected readonly lineas = signal<FormLineaNota[]>([]);
  protected readonly cuentas = signal<Array<{ codigo: string; nombre: string }>>([]);
  protected readonly terceros = signal<TerceroNota[]>([]);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  /** Se incrementa al cambiar un monto para recalcular los totales. */
  private readonly version = signal(0);
  protected fecha = hoy();
  protected observacion = '';

  /** La nota se gestiona aquí: sin origen especial (cierre, consolidación). */
  protected readonly gestionable = computed(() => !this.nota()?.origen);
  protected readonly editable = computed(
    () => this.nuevo() || (this.nota()?.estado === 0 && this.gestionable()),
  );
  protected readonly totales = computed(() => {
    this.version();
    return this.editable()
      ? totalesLineas(this.lineas())
      : {
          ...(this.nota()?.totales ?? { debito: '0', credito: '0', diferencia: '0' }),
          cuadra: centavos(this.nota()?.totales.diferencia.replace('-', '') ?? '0') === 0n,
        };
  });
  protected readonly titulo = computed(() =>
    this.nuevo() ? 'Nueva nota contable' : (this.nota()?.ref ?? 'Nota contable'),
  );

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.c.filtros.filtros();
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  async ngOnInit(): Promise<void> {
    try {
      this.catalogos.set(await this.api.catalogos());
    } catch (e) {
      this.c.error.set(mensajeDeError(e));
    }
  }

  protected montoONada(v: string): string {
    return centavos(v) === 0n ? '' : pesosLibro(v);
  }

  private enfocar(selector: string): void {
    setTimeout(() => document.querySelector<HTMLElement>(`erp-panel-lateral ${selector}`)?.focus());
  }

  /** Al entrar a la caja se selecciona su texto: lo que se escriba lo reemplaza. */
  protected seleccionar(ev: Event): void {
    (ev.target as HTMLInputElement).select();
  }

  protected recalcular(): void {
    this.version.update((v) => v + 1);
  }

  protected nueva(): void {
    this.errorPanel.set(null);
    this.nota.set(null);
    this.nuevo.set(true);
    this.fecha = hoy();
    this.observacion = '';
    const e = this.empresa();
    this.lineas.set([lineaVacia(e), lineaVacia(e)]);
    this.abierto.set(true);
    this.enfocar('[data-primero]');
  }

  protected clic(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaGrilla | undefined;
    if (f) void this.abrir(f.id);
  }

  protected abrirSeleccionada(): void {
    if (this.abierto()) return;
    const f = this.grilla()?.getSelectedRecords()[0] as FilaGrilla | undefined;
    if (f) void this.abrir(f.id);
  }

  private async abrir(id: number): Promise<void> {
    this.errorPanel.set(null);
    this.nuevo.set(false);
    this.nota.set(null);
    this.abierto.set(true);
    try {
      this.mostrar(await this.api.ficha(id));
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    }
  }

  private mostrar(n: Nota): void {
    this.nuevo.set(false);
    this.nota.set(n);
    this.fecha = n.fecha ?? hoy();
    this.observacion = n.observacion;
    const e = this.empresa();
    const lineas = n.lineas.map((l) => desdeLinea(l, e));
    if (n.estado === 0 && lineas.length === 0) lineas.push(lineaVacia(e));
    this.lineas.set(lineas);
    this.recalcular();
  }

  protected cerrarPanel(): void {
    this.abierto.set(false);
    this.nuevo.set(false);
    this.nota.set(null);
    this.lineas.set([]);
  }

  /** Ejecuta una acción del panel con el indicador y el error en el panel. */
  private async hacer(f: () => Promise<void>): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      await f();
    } catch (e) {
      this.errorPanel.set(e instanceof Aviso ? e.message : mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected agregar(): void {
    const ultima = this.lineas().at(-1);
    this.lineas.update((ls) => [...ls, lineaVacia(this.empresa(), ultima)]);
    const i = this.lineas().length - 1;
    setTimeout(() =>
      this.tabla()
        ?.nativeElement.querySelector<HTMLElement>(`[data-fila="${i}"][data-col="cuenta"]`)
        ?.focus(),
    );
  }

  protected enterEnCredito(i: number): void {
    if (i === this.lineas().length - 1) this.agregar();
  }

  protected quitar(i: number, ev?: Event): void {
    ev?.preventDefault();
    this.lineas.update((ls) => ls.filter((_, j) => j !== i));
    if (this.lineas().length === 0) this.lineas.set([lineaVacia(this.empresa())]);
    this.recalcular();
    const destino = Math.min(i, this.lineas().length - 1);
    setTimeout(() =>
      this.tabla()
        ?.nativeElement.querySelector<HTMLElement>(`[data-fila="${destino}"][data-col="cuenta"]`)
        ?.focus(),
    );
  }

  protected mover(ev: Event, i: number, col: Columna): void {
    ev.preventDefault();
    this.tabla()
      ?.nativeElement.querySelector<HTMLElement>(`[data-fila="${i}"][data-col="${col}"]`)
      ?.focus();
  }

  protected readonly mostrarCuenta = (x: string | { codigo: string } | null): string =>
    typeof x === 'string' ? x : (x?.codigo ?? '');
  protected readonly mostrarTercero = (x: string | TerceroNota | null): string =>
    typeof x === 'string' ? x : x === null ? this.empresa() : x.nombre;

  protected escribirCuenta(l: FormLineaNota, v: string | { codigo: string } | null): void {
    // Al elegir una opción llega el objeto: lo resuelve elegirCuenta.
    if (typeof v !== 'string') return;
    l.cuenta = v;
    l.nombreCuenta = null;
    void this.buscarCuenta(v);
  }

  private async buscarCuenta(q: string): Promise<void> {
    const texto = (q ?? '').trim();
    if (texto.length < 2) {
      this.cuentas.set([]);
      return;
    }
    try {
      this.cuentas.set(await this.api.cuentas(texto));
    } catch {
      this.cuentas.set([]);
    }
  }

  protected elegirCuenta(l: FormLineaNota, x: { codigo: string; nombre: string }): void {
    l.cuenta = x.codigo;
    l.nombreCuenta = x.nombre;
    this.lineas.update((ls) => [...ls]);
  }

  protected escribirTercero(l: FormLineaNota, texto: string | TerceroNota | null): void {
    // Al elegir una opción, el autocompletar escribe primero su valor: lo resuelve elegirTercero.
    if (typeof texto !== 'string') return;
    l.tercero = texto;
    l.tipoTercero = 2;
    l.idTercero = 0;
    void this.buscarTercero(texto);
  }

  private async buscarTercero(q: string): Promise<void> {
    const texto = q.trim();
    if (texto.length < 2) {
      this.terceros.set([]);
      return;
    }
    try {
      this.terceros.set(await this.api.terceros(texto));
    } catch {
      this.terceros.set([]);
    }
  }

  protected elegirTercero(l: FormLineaNota, x: TerceroNota | null): void {
    if (x === null) {
      l.tipoTercero = 0;
      l.idTercero = 0;
      l.tercero = this.empresa();
    } else {
      l.tipoTercero = x.tipo;
      l.idTercero = x.id;
      l.tercero = x.nombre;
    }
    this.lineas.update((ls) => [...ls]);
  }

  /** Revisión en el navegador antes de enviar (el servidor revisa todo de nuevo). */
  private entrada() {
    if (!this.fecha) throw new Aviso('Escriba la fecha de la nota.');
    const e = aEntrada(this.fecha, this.observacion, this.lineas());
    if (e.lineas.length === 0) throw new Aviso('Agregue al menos un movimiento.');
    const lineas = this.lineas();
    for (const [i, l] of lineas.entries()) {
      const vacia =
        !l.cuenta.trim() && !centavos(l.debito) && !centavos(l.credito) && !l.detalle.trim();
      if (vacia) continue;
      const donde = `Movimiento ${i + 1}`;
      if (!l.cuenta.trim()) throw new Aviso(`${donde}: elija la cuenta.`);
      if (l.tipoTercero !== 0 && l.idTercero === 0) {
        throw new Aviso(`${donde}: elija el tercero de la lista.`);
      }
      if (!l.detalle.trim()) throw new Aviso(`${donde}: escriba el detalle.`);
      if (!l.descripcion.trim()) throw new Aviso(`${donde}: escriba la descripción.`);
      if ((centavos(l.debito) > 0n) === (centavos(l.credito) > 0n)) {
        throw new Aviso(`${donde}: escriba un valor en débito o en crédito (solo uno).`);
      }
    }
    return e;
  }

  protected atajoGuardar(ev: Event): void {
    ev.preventDefault();
    if (this.editable()) void this.guardar();
  }

  /** Guarda el borrador; devuelve el id o null si falló. */
  private async guardarBorrador(): Promise<number> {
    const datos = this.entrada();
    const n = this.nota();
    const r = n ? await this.api.guardar(n.id, datos) : await this.api.crear(datos);
    this.mostrar(r);
    return r.id;
  }

  protected guardar(): Promise<void> {
    return this.hacer(async () => {
      await this.guardarBorrador();
      await this.c.cargar();
    });
  }

  protected validar(): Promise<void> {
    return this.hacer(async () => {
      const id = await this.guardarBorrador();
      this.mostrar(await this.api.accion(id, 'validar'));
      await this.c.cargar();
    });
  }

  protected accion(a: 'modificar' | 'clonar'): Promise<void> {
    const n = this.nota();
    if (!n) return Promise.resolve();
    return this.hacer(async () => {
      this.mostrar(await this.api.accion(n.id, a));
      await this.c.cargar();
    });
  }

  protected async anular(): Promise<void> {
    const n = this.nota();
    if (!n) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Anular nota contable',
      mensaje:
        n.estado === 10
          ? `¿Anular ${n.ref}? Se quita su asiento; si su mes está cerrado, queda un asiento contrario con fecha de hoy.`
          : `¿Anular el borrador ${n.ref}?`,
      aceptar: 'Anular',
      peligro: true,
    });
    if (!ok) return;
    await this.hacer(async () => {
      this.mostrar(await this.api.accion(n.id, 'anular'));
      await this.c.cargar();
    });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'notas-contables', (f) => ({
      ...f,
      estado: ESTADOS_NOTA[f.estado] ?? f.estado,
      origen: ORIGENES_NOTA[f.origen ?? ''] ?? f.origen,
      total: Number(f.total),
    }));
  }
}
