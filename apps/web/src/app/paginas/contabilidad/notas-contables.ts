import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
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
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { pesosLibro } from './contabilidad-api';
import { type EleccionPdfNota, OpcionesPdfNota, urlPdfNota } from './opciones-pdf-nota';
import {
  type CatalogosNota,
  ESTADOS_NOTA,
  type LineaNota,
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
/** Cualquier control de una fila del editor (para sus teclas). */
type ControlFila = Columna | 'cuenta' | 'tercero' | 'centro' | 'quitar';
const VERTICALES: readonly string[] = ['detalle', 'descripcion', 'base', 'debito', 'credito'];

/**
 * Fila de la grilla del editor: envuelve el movimiento en edición (`l`, el mismo objeto de
 * `lineas`, que es lo que se guarda); `id` estable para enfocar sus casillas y `n` su número.
 */
interface FilaEditor {
  id: number;
  n: number;
  l: FormLineaNota;
}

/** Fila de la grilla de solo lectura: montos como número para ordenar y filtrar. */
type FilaLectura = Omit<LineaNota, 'base' | 'debito' | 'credito' | 'tercero'> & {
  n: number;
  tercero: string;
  base: number;
  debito: number;
  credito: number;
  original: LineaNota;
};

const hoy = () => new Date().toLocaleDateString('sv');

/**
 * Notas contables (reemplaza la pestaña Notas de contabilidad_list.php y notasContables_form.php):
 * listado del servidor; clic o Enter en una nota → panel con su cabecera y sus movimientos. Un
 * borrador se edita en el panel (cuenta y tercero con búsqueda, montos con máscara de moneda,
 * totales y diferencia al vuelo); validar le da el consecutivo y la contabiliza. Atajos: N nueva.
 * En el panel: A agregar movimiento, G o Ctrl+S guardar, V validar, M modificar, X anular,
 * C clonar, P el PDF (carta u oficio, copias y columnas, como el de integros); ↑/↓ entre movimientos y Ctrl+Supr quita el movimiento; Esc cierra.
 *
 * Los movimientos son una grilla: editable en un borrador (`notas-contables-movimientos-edicion`,
 * casillas en las celdas; dentro de una casilla las teclas son de la casilla, no de la grilla) o de
 * solo lectura (`notas-contables-movimientos`). Traen las teclas de toda grilla (F filtrar,
 * G ir a la grilla, C columnas, T vista), pero en el panel G (guardar) y C (clonar) son de sus
 * botones; quedan F y T.
 *
 * Una línea en la cuenta contable de un banco conciliable deja su movimiento de banco al validar;
 * si varios bancos comparten la cuenta, bajo la cuenta aparece la lista para elegir el banco.
 *
 * Aún no (se hacen en integros): cruces con facturas y anticipos, cargue desde Excel y soportes.
 * Permiso integros.notas.write.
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
                  <button
                    mat-stroked-button
                    erpAtajo="G"
                    [disabled]="ocupado()"
                    (click)="guardar()"
                  >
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
                  <button
                    mat-stroked-button
                    erpAtajo="P"
                    erpAtajoEtiqueta="Ver el PDF"
                    [disabled]="ocupado()"
                    (click)="verPdf(n)"
                  >
                    <mat-icon>picture_as_pdf</mat-icon> PDF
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

            @if (editable()) {
              <!-- Se vuelve a crear al cambiar de nota o de estado: así sus teclas (C columnas…)
                   se registran después de las del panel (C clonar) y no les ganan. -->
              @for (k of [claveEditor()]; track k) {
                <div class="tabla">
                  <ejs-grid
                    #grillaEditor
                    erpVistaGrilla="notas-contables-movimientos-edicion"
                    #vistaE="vistaGrilla"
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
                    (dataBound)="alPintarEditor()"
                  >
                    <ng-template #toolbarTemplate>
                      <erp-barra-grilla
                        [vista]="vistaE"
                        [filtrosActivos]="filtrosL.filtros().size"
                        [exportable]="true"
                        (excel)="exportarLineas(vistaE, 'excel')"
                        (csv)="exportarLineas(vistaE, 'csv')"
                        (recargar)="recargarNota()"
                        (quitarFiltros)="filtrosL.limpiar()"
                      />
                    </ng-template>
                    <e-columns>
                      <e-column
                        field="n"
                        headerText="#"
                        width="48"
                        textAlign="Right"
                        [allowFiltering]="false"
                      />
                      <e-column field="l.cuenta" headerText="Cuenta" width="130">
                        <ng-template #template let-f>
                          <input
                            class="celda"
                            [attr.data-fila]="f.id"
                            data-col="cuenta"
                            inputmode="numeric"
                            [attr.aria-label]="'Cuenta del movimiento ' + f.n"
                            [ngModel]="f.l.cuenta"
                            (ngModelChange)="escribirCuenta(f.l, $event)"
                            (focus)="cuentas.set([]); seleccionar($event)"
                            (keydown)="teclaCelda($event, f.l, 'cuenta')"
                            (click)="$event.stopPropagation()"
                            [matAutocomplete]="acCuenta"
                          />
                          <mat-autocomplete
                            #acCuenta="matAutocomplete"
                            [displayWith]="mostrarCuenta"
                            panelWidth="26rem"
                            (optionSelected)="elegirCuenta(f.l, $event.option.value)"
                          >
                            @for (x of cuentas(); track x.codigo) {
                              <mat-option [value]="x">{{ x.codigo }} · {{ x.nombre }}</mat-option>
                            }
                          </mat-autocomplete>
                          @if (f.l.nombreCuenta) {
                            <small class="tenue">{{ f.l.nombreCuenta }}</small>
                          }
                          @if (bancosDe(f.l.cuenta); as bs) {
                            @if (bs.length > 1) {
                              <select
                                class="celda banco"
                                [class.mal]="!f.l.idBanco"
                                [attr.aria-label]="'Banco del movimiento ' + f.n"
                                [(ngModel)]="f.l.idBanco"
                                (click)="$event.stopPropagation()"
                              >
                                <option value="">Elija el banco…</option>
                                @for (b of bs; track b.id) {
                                  <option [value]="'' + b.id">{{ b.label }}</option>
                                }
                              </select>
                            } @else {
                              <small class="tenue">Banco: {{ bs[0]?.label }}</small>
                            }
                          }
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="cuenta" tipo="texto" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      <e-column field="l.tercero" headerText="Tercero" width="160">
                        <ng-template #template let-f>
                          <input
                            class="celda"
                            [attr.data-fila]="f.id"
                            data-col="tercero"
                            [attr.aria-label]="'Tercero del movimiento ' + f.n"
                            [class.mal]="f.l.tipoTercero !== 0 && f.l.idTercero === 0"
                            [ngModel]="f.l.tercero"
                            (ngModelChange)="escribirTercero(f.l, $event)"
                            (focus)="terceros.set([]); seleccionar($event)"
                            (keydown)="teclaCelda($event, f.l, 'tercero')"
                            (click)="$event.stopPropagation()"
                            [matAutocomplete]="acTercero"
                          />
                          <mat-autocomplete
                            #acTercero="matAutocomplete"
                            [displayWith]="mostrarTercero"
                            panelWidth="26rem"
                            (optionSelected)="elegirTercero(f.l, $event.option.value)"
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
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      <e-column field="l.detalle" headerText="Detalle" width="140">
                        <ng-template #template let-f>
                          <input
                            class="celda"
                            maxlength="128"
                            [attr.data-fila]="f.id"
                            data-col="detalle"
                            [attr.aria-label]="'Detalle del movimiento ' + f.n"
                            [(ngModel)]="f.l.detalle"
                            (keydown)="teclaCelda($event, f.l, 'detalle')"
                            (click)="$event.stopPropagation()"
                          />
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="detalle" tipo="texto" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      <e-column field="l.descripcion" headerText="Descripción" width="140">
                        <ng-template #template let-f>
                          <input
                            class="celda"
                            maxlength="128"
                            [attr.data-fila]="f.id"
                            data-col="descripcion"
                            [attr.aria-label]="'Descripción del movimiento ' + f.n"
                            [(ngModel)]="f.l.descripcion"
                            (keydown)="teclaCelda($event, f.l, 'descripcion')"
                            (click)="$event.stopPropagation()"
                          />
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="descripcion"
                            tipo="texto"
                            [filtros]="filtrosL"
                          />
                        </ng-template>
                      </e-column>
                      @if (catalogos()?.centrosActivos) {
                        <e-column
                          field="l.idCentroCostos"
                          headerText="Centro de costos"
                          width="150"
                        >
                          <ng-template #template let-f>
                            <select
                              class="celda"
                              [attr.aria-label]="'Centro de costos del movimiento ' + f.n"
                              [(ngModel)]="f.l.idCentroCostos"
                              (keydown)="teclaCelda($event, f.l, 'centro')"
                              (click)="$event.stopPropagation()"
                            >
                              <option value="">—</option>
                              @for (x of catalogos()?.centros ?? []; track x.id) {
                                <option [value]="'' + x.id">{{ x.nombre }}</option>
                              }
                            </select>
                          </ng-template>
                          <ng-template #filterTemplate>
                            <erp-filtro-columna
                              campo="centroCostos"
                              tipo="texto"
                              [filtros]="filtrosL"
                            />
                          </ng-template>
                        </e-column>
                      }
                      <e-column
                        field="l.base"
                        headerText="Base"
                        width="110"
                        textAlign="Right"
                        [sortComparer]="compararMonto"
                      >
                        <ng-template #template let-f>
                          <input
                            class="celda"
                            erpMoneda
                            [attr.data-fila]="f.id"
                            data-col="base"
                            [attr.aria-label]="'Base del movimiento ' + f.n"
                            [(ngModel)]="f.l.base"
                            (keydown)="teclaCelda($event, f.l, 'base')"
                            (click)="$event.stopPropagation()"
                          />
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="base" tipo="numero" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="l.debito"
                        headerText="Débito"
                        width="130"
                        textAlign="Right"
                        [sortComparer]="compararMonto"
                      >
                        <ng-template #template let-f>
                          <input
                            class="celda"
                            erpMoneda
                            [attr.data-fila]="f.id"
                            data-col="debito"
                            [attr.aria-label]="'Débito del movimiento ' + f.n"
                            [ngModel]="f.l.debito"
                            (ngModelChange)="f.l.debito = $event; recalcular()"
                            (keydown)="teclaCelda($event, f.l, 'debito')"
                            (click)="$event.stopPropagation()"
                          />
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="debito" tipo="numero" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="l.credito"
                        headerText="Crédito"
                        width="130"
                        textAlign="Right"
                        [sortComparer]="compararMonto"
                      >
                        <ng-template #template let-f>
                          <input
                            class="celda"
                            erpMoneda
                            [attr.data-fila]="f.id"
                            data-col="credito"
                            [attr.aria-label]="'Crédito del movimiento ' + f.n"
                            [ngModel]="f.l.credito"
                            (ngModelChange)="f.l.credito = $event; recalcular()"
                            (keydown)="teclaCelda($event, f.l, 'credito')"
                            (click)="$event.stopPropagation()"
                          />
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna campo="credito" tipo="numero" [filtros]="filtrosL" />
                        </ng-template>
                      </e-column>
                      <e-column
                        headerText=""
                        width="52"
                        textAlign="Center"
                        [allowFiltering]="false"
                        [allowSorting]="false"
                        [showInColumnChooser]="false"
                      >
                        <ng-template #template let-f>
                          <button
                            mat-icon-button
                            type="button"
                            class="quitar"
                            matTooltip="Quitar movimiento (Ctrl+Supr)"
                            [attr.aria-label]="'Quitar el movimiento ' + f.n"
                            (keydown)="teclaCelda($event, f.l, 'quitar')"
                            (click)="$event.stopPropagation(); quitar(f.l)"
                          >
                            <mat-icon>close</mat-icon>
                          </button>
                        </ng-template>
                      </e-column>
                    </e-columns>
                  </ejs-grid>
                </div>
              }
            } @else if ((nota()?.lineas ?? []).length === 0) {
              <p class="tenue">La nota no tiene movimientos.</p>
            } @else {
              <div class="tabla">
                <ejs-grid
                  erpVistaGrilla="notas-contables-movimientos"
                  #vistaL="vistaGrilla"
                  [dataSource]="lineasLectura()"
                  locale="es"
                  [allowPaging]="lineasLectura().length > 100"
                  [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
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
                      [vista]="vistaL"
                      [filtrosActivos]="filtrosL.filtros().size"
                      [exportable]="true"
                      [ocupado]="ocupado()"
                      (excel)="exportarLineas(vistaL, 'excel')"
                      (csv)="exportarLineas(vistaL, 'csv')"
                      (recargar)="recargarNota()"
                      (quitarFiltros)="filtrosL.limpiar()"
                    />
                  </ng-template>
                  <e-columns>
                    <e-column
                      field="n"
                      headerText="#"
                      width="48"
                      textAlign="Right"
                      [allowFiltering]="false"
                    />
                    <e-column field="cuenta" headerText="Cuenta" width="150">
                      <ng-template #template let-f>
                        {{ f.cuenta }}
                        <small class="tenue">{{ f.nombreCuenta ?? '' }}</small>
                        @if (f.original.banco) {
                          <small class="tenue">Banco: {{ f.original.banco }}</small>
                        }
                      </ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="cuenta" tipo="texto" [filtros]="filtrosL" />
                      </ng-template>
                    </e-column>
                    <e-column field="tercero" headerText="Tercero" width="170">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosL" />
                      </ng-template>
                    </e-column>
                    <e-column field="detalle" headerText="Detalle" width="150">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="detalle" tipo="texto" [filtros]="filtrosL" />
                      </ng-template>
                    </e-column>
                    <e-column field="descripcion" headerText="Descripción" width="150">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="filtrosL" />
                      </ng-template>
                    </e-column>
                    @if (catalogos()?.centrosActivos) {
                      <e-column field="centroCostos" headerText="Centro de costos" width="150">
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="centroCostos"
                            tipo="texto"
                            [filtros]="filtrosL"
                          />
                        </ng-template>
                      </e-column>
                    }
                    <e-column field="base" headerText="Base" width="120" textAlign="Right">
                      <ng-template #template let-f>{{ montoONada(f.original.base) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="base" tipo="numero" [filtros]="filtrosL" />
                      </ng-template>
                    </e-column>
                    <e-column field="debito" headerText="Débito" width="140" textAlign="Right">
                      <ng-template #template let-f>{{ montoONada(f.original.debito) }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="debito" tipo="numero" [filtros]="filtrosL" />
                      </ng-template>
                    </e-column>
                    <e-column field="credito" headerText="Crédito" width="140" textAlign="Right">
                      <ng-template #template let-f>{{
                        montoONada(f.original.credito)
                      }}</ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="credito" tipo="numero" [filtros]="filtrosL" />
                      </ng-template>
                    </e-column>
                  </e-columns>
                </ejs-grid>
              </div>
            }
            <div class="totales">
              <span>Totales</span>
              <span class="monto"><small>Débito</small> {{ pesos(totales().debito) }}</span>
              <span class="monto"><small>Crédito</small> {{ pesos(totales().credito) }}</span>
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
    }
    .tabla ::ng-deep td.e-rowcell {
      vertical-align: top;
    }
    .tabla small {
      display: block;
      font-size: 0.72rem;
    }
    .quitar {
      width: 2rem;
      height: 2rem;
      padding: 0.25rem;
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      gap: 2rem;
      padding: 0.4rem 0.5rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container);
      border: 1px solid var(--mat-sys-outline-variant);
      border-top: 0;
    }
    .totales .monto {
      min-width: 10rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .totales small {
      font-weight: 400;
      color: var(--mat-sys-on-surface-variant);
    }
    select.celda.banco {
      display: block;
      margin-top: 0.2rem;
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
  private readonly grillaEditor = viewChild<GridComponent>('grillaEditor');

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
  /** Filtros de la grilla de movimientos (editable o de solo lectura). */
  protected readonly filtrosL = new FiltrosGrilla();
  /** Id estable de cada movimiento en edición (para enfocar sus casillas tras repintar). */
  private readonly ids = new WeakMap<FormLineaNota, number>();
  private siguienteId = 0;
  /** Casilla a enfocar cuando la grilla termine de pintar (tras agregar o quitar). */
  private pendiente: { l: FormLineaNota; col: ControlFila } | null = null;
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
  /** Cambia con la nota y su estado: la grilla del editor se vuelve a crear (ver plantilla). */
  protected readonly claveEditor = computed(
    () => `${this.nuevo() ? 'nueva' : (this.nota()?.id ?? '')}-${this.nota()?.estado ?? ''}`,
  );

  /**
   * Filas del editor. Solo cambia al agregar, quitar o cargar movimientos (no al escribir): cada
   * cambio repinta la grilla entera y se llevaría la casilla con el foco.
   */
  protected readonly lineasVista = computed<FilaEditor[]>(() =>
    this.lineas()
      .map((l, i) => ({ id: this.idDe(l), n: i + 1, l }))
      .filter((f) =>
        this.filtrosL.cumple({
          cuenta: f.l.cuenta,
          tercero: f.l.tercero,
          detalle: f.l.detalle,
          descripcion: f.l.descripcion,
          centroCostos: this.nombreCentro(f.l.idCentroCostos),
          base: f.l.base,
          debito: f.l.debito,
          credito: f.l.credito,
        }),
      ),
  );

  protected readonly lineasLectura = computed<FilaLectura[]>(() =>
    (this.nota()?.lineas ?? [])
      .map((l, i) => ({
        ...l,
        n: i + 1,
        tercero: l.tipoTercero === 0 ? this.empresa() : (l.tercero ?? '#' + l.idTercero),
        base: Number(l.base),
        debito: Number(l.debito),
        credito: Number(l.credito),
        original: l,
      }))
      .filter((f) => this.filtrosL.cumple(f as unknown as Record<string, unknown>)),
  );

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

  private idDe(l: FormLineaNota): number {
    let id = this.ids.get(l);
    if (id === undefined) {
      id = ++this.siguienteId;
      this.ids.set(l, id);
    }
    return id;
  }

  private nombreCentro(id: string): string {
    return this.catalogos()?.centros.find((c) => String(c.id) === id)?.nombre ?? '';
  }

  /** Orden de las columnas de dinero del editor (texto decimal, vacío = 0). */
  protected readonly compararMonto = (a: unknown, b: unknown): number => {
    const x = centavos(String(a ?? ''));
    const y = centavos(String(b ?? ''));
    return x < y ? -1 : x > y ? 1 : 0;
  };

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
    this.filtrosL.limpiar();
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
    const nueva = lineaVacia(this.empresa(), ultima);
    this.lineas.update((ls) => [...ls, nueva]);
    this.enfocarAlPintar(nueva, 'cuenta');
  }

  protected enterEnCredito(l: FormLineaNota): void {
    if (l === this.lineas().at(-1)) this.agregar();
  }

  protected quitar(l: FormLineaNota, ev?: Event): void {
    ev?.preventDefault();
    const i = this.lineas().indexOf(l);
    if (i < 0) return;
    this.lineas.update((ls) => ls.filter((x) => x !== l));
    if (this.lineas().length === 0) this.lineas.set([lineaVacia(this.empresa())]);
    this.recalcular();
    const destino = this.lineas()[Math.min(i, this.lineas().length - 1)];
    if (destino) this.enfocarAlPintar(destino, 'cuenta');
  }

  /**
   * Cambiar las filas repinta la grilla (asíncrono): la casilla se enfoca cuando termina de pintar
   * (`alPintarEditor`); si no repinta (el movimiento no cambió de lugar), un poco después.
   */
  private enfocarAlPintar(l: FormLineaNota, col: ControlFila): void {
    this.pendiente = { l, col };
    setTimeout(() => this.alPintarEditor(), 50);
  }

  protected alPintarEditor(): void {
    const p = this.pendiente;
    if (!p) return;
    setTimeout(() => {
      const el = this.grillaEditor()?.element.querySelector<HTMLElement>(
        `[data-fila="${this.idDe(p.l)}"][data-col="${p.col}"]`,
      );
      if (!el) return;
      this.pendiente = null;
      el.focus();
    });
  }

  /** ↑/↓: la casilla de la misma columna en la fila de arriba o de abajo (orden en pantalla). */
  protected mover(ev: Event, paso: 1 | -1, col: Columna): void {
    ev.preventDefault();
    const raiz = this.grillaEditor()?.element;
    if (!raiz) return;
    const todas = [...raiz.querySelectorAll<HTMLElement>(`.e-content [data-col="${col}"]`)];
    todas[todas.indexOf(ev.target as HTMLElement) + paso]?.focus();
  }

  /**
   * Teclas en una casilla del editor. Son de la casilla y no de la grilla (Syncfusion movería el
   * foco con las flechas, Enter, Tab…), salvo Esc, que cierra el autocompletar o el panel. Se
   * atienden aquí las que antes llegaban a la fila o al editor: Ctrl+S guarda, Ctrl+Supr quita el
   * movimiento, ↑/↓ cambian de movimiento (salvo en cuenta y tercero, donde recorren las opciones)
   * y Enter en el crédito del último agrega otro.
   */
  protected teclaCelda(ev: KeyboardEvent, l: FormLineaNota, col: ControlFila): void {
    if (ev.key === 'Escape') return;
    ev.stopPropagation();
    const soloCtrl = ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey;
    if (soloCtrl && ev.key.toLowerCase() === 's') {
      this.atajoGuardar(ev);
      return;
    }
    if (soloCtrl && ev.key === 'Delete') {
      this.quitar(l, ev);
      return;
    }
    if (ev.ctrlKey || ev.altKey || ev.shiftKey || ev.metaKey) return;
    if (VERTICALES.includes(col) && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
      this.mover(ev, ev.key === 'ArrowDown' ? 1 : -1, col as Columna);
    } else if (col === 'credito' && ev.key === 'Enter') {
      this.enterEnCredito(l);
    }
  }

  /** Recargar de la barra de la grilla: vuelve a leer la nota (descarta lo no guardado). */
  protected async recargarNota(): Promise<void> {
    const n = this.nota();
    if (n) await this.abrir(n.id);
  }

  protected exportarLineas(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    const filas = this.editable()
      ? // Los campos de la grilla son `l.cuenta`, `l.debito`…: Syncfusion los lee anidados.
        this.lineasVista().map(({ n, l }) => ({
          n,
          l: {
            cuenta: l.cuenta,
            tercero: l.tercero,
            detalle: l.detalle,
            descripcion: l.descripcion,
            idCentroCostos: this.nombreCentro(l.idCentroCostos),
            base: l.base ? Number(l.base) : null,
            debito: l.debito ? Number(l.debito) : null,
            credito: l.credito ? Number(l.credito) : null,
          },
        }))
      : this.lineasLectura().map(({ original: _o, ...f }) => f);
    return vista.exportar(formato, filas, `nota-${this.nota()?.ref ?? 'nueva'}`);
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

  /** Bancos conciliables que tienen la cuenta contable (la línea deja movimiento en uno de ellos). */
  protected bancosDe(cuenta: string): Array<{ id: number; label: string }> | null {
    const c = cuenta.trim();
    if (!c) return null;
    const bs = (this.catalogos()?.bancos ?? []).filter((b) => b.cuenta === c);
    return bs.length ? bs : null;
  }

  protected elegirCuenta(l: FormLineaNota, x: { codigo: string; nombre: string }): void {
    l.cuenta = x.codigo;
    l.nombreCuenta = x.nombre;
    l.idBanco = '';
    // Sin copiar la lista: repintaría la grilla y se perdería el foco de la casilla.
    this.recalcular();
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
    this.recalcular();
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
      if (centavos(l.debito) > 0n === centavos(l.credito) > 0n) {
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

  /** El PDF de la nota con las opciones del diálogo de integros, en otra pestaña. */
  protected async verPdf(n: { id: number; ref: string }): Promise<void> {
    const o = await firstValueFrom(
      this.dialogo
        .open<OpcionesPdfNota, unknown, EleccionPdfNota>(OpcionesPdfNota, {
          data: { titulo: `PDF de ${n.ref}`, columnas: true },
          width: '28rem',
        })
        .afterClosed(),
    );
    if (o) window.open(urlPdfNota(`/api/web/contabilidad/notas/${n.id}/pdf`, o), '_blank', 'noopener');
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
