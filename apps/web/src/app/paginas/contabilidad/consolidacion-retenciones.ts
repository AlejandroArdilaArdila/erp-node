import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTabsModule } from '@angular/material/tabs';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { pesosLibro } from './contabilidad-api';
import {
  type ConfigConsolidacion,
  type Consolidacion,
  ConsolidacionRetencionesApi,
  type Disponible,
  type EntradaConfigConsolidacion,
  type LineaConsolidada,
  OPCIONES_SIN_CERTIFICADO,
  type PeriodoDeclaracion,
  RetencionesApi,
  type SinCertificado,
  TEXTO_SOPORTE,
  TEXTO_VENTANA,
  TIPOS_RETENCION,
  type TipoRetencion,
} from './retenciones-api';

/** Montos como número para ordenar y filtrar; el texto exacto queda en `original`. */
type DispVista = Omit<Disponible, 'registrado' | 'consolidado' | 'disponible'> & {
  registrado: number;
  consolidado: number;
  disponible: number;
  ventanaTexto: string;
  soporteTexto: string;
  original: Disponible;
};
type ConsVista = Omit<Consolidacion, 'total'> & {
  total: number;
  tipoTexto: string;
  original: Consolidacion;
};
type LineaVista = Omit<LineaConsolidada, 'valor'> & { valor: number };

type Panel =
  { modo: 'consolidar' } | { modo: 'config' } | { modo: 'consolidacion'; c: Consolidacion };

/** Centavos enteros de un texto decimal ("1234.5" → 123450); sin coma flotante. */
function centavos(v: string): bigint {
  const m = /^(-?)(\d*)(?:\.(\d{0,2}))?/.exec(v.trim());
  if (!m || (m[2] === '' && !m[3])) return 0n;
  const n = BigInt(m[2] || '0') * 100n + BigInt((m[3] ?? '').padEnd(2, '0') || '0');
  return m[1] === '-' ? -n : n;
}
function textoCentavos(c: bigint): string {
  const neg = c < 0n;
  const a = neg ? -c : c;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}

/**
 * Consolidar las retenciones que me practicaron (fase 2 de retencionesRecibidas.php de integros):
 * elegir lo que se descuenta en la declaración de un periodo y generar la nota contable (crédito a
 * cada retención, débito al impuesto por pagar). Historial con detalle y anular.
 *
 * Teclas: I impuesto, A año, P periodo, U municipio (ICA), O configuración (J retenciones de
 * tarjetas), N consolidar,
 * T usar todo lo disponible, L limpiar. En la columna «Usar», ↑/↓ y Enter recorren las casillas.
 * Paneles: G o Ctrl+S consolidar / guardar; X anular una consolidación. Además, las teclas de toda
 * grilla (F filtrar, C columnas…).
 */
@Component({
  selector: 'erp-consolidacion-retenciones',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTabsModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="barra">
      <mat-form-field class="corto" subscriptSizing="dynamic">
        <mat-label>Impuesto</mat-label>
        <mat-select erpAtajo="I" [ngModel]="tipo()" (ngModelChange)="cambiarTipo($event)">
          @for (t of tipos; track t[0]) {
            <mat-option [value]="t[0]">{{ t[1] }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field class="corto" subscriptSizing="dynamic">
        <mat-label>Año</mat-label>
        <mat-select erpAtajo="A" [ngModel]="anio()" (ngModelChange)="cambiarAnio($event)">
          @for (a of anios(); track a) {
            <mat-option [value]="a">{{ a }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field class="periodo" subscriptSizing="dynamic">
        <mat-label>Periodo de la declaración</mat-label>
        <mat-select
          erpAtajo="P"
          [ngModel]="periodo()"
          (ngModelChange)="periodo.set($event); cargar()"
        >
          @for (p of periodos(); track p.clave) {
            <mat-option [value]="p.clave">{{ p.texto }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      @if (tipo() === 'ica') {
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Municipio de la declaración</mat-label>
          <input
            matInput
            erpAtajo="U"
            [ngModel]="textoCiudad()"
            (ngModelChange)="buscarCiudad($event)"
            (focus)="$any($event.target).select()"
            [matAutocomplete]="acC"
          />
          <mat-autocomplete
            #acC="matAutocomplete"
            (optionSelected)="elegirCiudad($event.option.value)"
          >
            @for (c of ciudades(); track c.id) {
              <mat-option [value]="c">{{ c.nombre }}</mat-option>
            }
          </mat-autocomplete>
        </mat-form-field>
      }
      <span class="espacio"></span>
      <button mat-stroked-button erpAtajo="O" (click)="abrirConfig()">
        <mat-icon>settings</mat-icon> Configuración
      </button>
      @if (puedeGestionar()) {
        <button
          mat-flat-button
          erpAtajo="N"
          [disabled]="seleccion().lineas.length === 0"
          (click)="abrirConsolidar()"
        >
          <mat-icon>playlist_add_check</mat-icon> Consolidar {{ pesos(seleccion().total) }}
        </button>
      }
    </div>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (faltaConfig()) {
      <div class="aviso">
        <mat-icon>info</mat-icon> Falta la cuenta del impuesto por pagar o el tercero de
        {{ tipos[indiceTipo()]?.[1] }}: configúrelos (O) antes de consolidar.
      </div>
    }

    <mat-tab-group animationDuration="0ms" mat-stretch-tabs="false" class="pestanas">
      <mat-tab label="Por consolidar">
        <ng-template matTabContent>
          <div class="contenedor-grilla" [class.cargando]="cargando()">
            <ejs-grid
              erpVistaGrilla="retenciones-consolidacion-disponibles"
              #vistaD="vistaGrilla"
              [dataSource]="dispVista()"
              locale="es"
              height="100%"
              [allowPaging]="true"
              [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 500] }"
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
              (keydown)="navegar($event)"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaD"
                  [filtrosActivos]="filtrosD.filtros().size"
                  [exportable]="true"
                  [ocupado]="cargando()"
                  (excel)="exportarDisp(vistaD, 'excel')"
                  (csv)="exportarDisp(vistaD, 'csv')"
                  (recargar)="cargar()"
                  (quitarFiltros)="filtrosD.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="tercero" headerText="Agente retenedor" width="220">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosD" />
                  </ng-template>
                </e-column>
                <e-column field="nit" headerText="NIT" width="115">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="nit" tipo="texto" [filtros]="filtrosD" />
                  </ng-template>
                </e-column>
                <e-column field="cuenta" headerText="Cuenta" width="110">
                  <ng-template #template let-f
                    ><span [title]="f.nombreCuenta">{{ f.cuenta }}</span></ng-template
                  >
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="cuenta" tipo="texto" [filtros]="filtrosD" />
                  </ng-template>
                </e-column>
                @if (tipo() === 'ica') {
                  <e-column field="municipio" headerText="Municipio" width="150">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="municipio" tipo="texto" [filtros]="filtrosD" />
                    </ng-template>
                  </e-column>
                }
                <e-column field="periodoTexto" headerText="Practicada en" width="150">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="periodoTexto" tipo="texto" [filtros]="filtrosD" />
                  </ng-template>
                </e-column>
                @for (c of columnasMonto; track c[0]) {
                  <e-column [field]="c[0]" [headerText]="c[1]" width="125" textAlign="Right">
                    <ng-template #template let-f>{{ pesos(f[c[0]]) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna [campo]="c[0]" tipo="numero" [filtros]="filtrosD" />
                    </ng-template>
                  </e-column>
                }
                <e-column
                  headerText="Usar"
                  width="140"
                  textAlign="Right"
                  [allowSorting]="false"
                  [allowFiltering]="false"
                >
                  <ng-template #template let-f>
                    <input
                      class="celda usar"
                      erpMoneda
                      [attr.aria-label]="'Valor a usar de ' + f.tercero"
                      [disabled]="!f.seleccionable || !puedeGestionar()"
                      [ngModel]="usar()[f.clave] ?? ''"
                      (ngModelChange)="ponerUso(f.clave, $event)"
                    />
                  </ng-template>
                </e-column>
                <e-column field="ventanaTexto" headerText="Plazo" width="125">
                  <ng-template #template let-f>
                    <span [class]="'ventana v-' + f.ventana">{{ f.ventanaTexto }}</span>
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="ventanaTexto"
                      tipo="lista"
                      [filtros]="filtrosD"
                      [opciones]="opcionesVentana"
                    />
                  </ng-template>
                </e-column>
                <e-column field="soporteTexto" headerText="Soporte" width="140">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="soporteTexto"
                      tipo="lista"
                      [filtros]="filtrosD"
                      [opciones]="opcionesSoporte"
                    />
                  </ng-template>
                </e-column>
                <e-column field="avisos" headerText="Avisos" width="320">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="avisos" tipo="texto" [filtros]="filtrosD" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          </div>
          <div class="resumen">
            @if (puedeGestionar()) {
              <button mat-button erpAtajo="T" (click)="usarTodo()">Usar todo lo disponible</button>
              <button mat-button erpAtajo="L" (click)="usar.set({})">Limpiar</button>
            }
            <span class="espacio"></span>
            <span>{{ seleccion().lineas.length }} retenciones elegidas</span>
            <strong class="monto">Total {{ pesos(seleccion().total) }}</strong>
          </div>
        </ng-template>
      </mat-tab>
      <mat-tab label="Historial">
        <ng-template matTabContent>
          <div class="contenedor-grilla" [class.cargando]="cargandoH()">
            <ejs-grid
              erpVistaGrilla="retenciones-consolidaciones"
              #vistaH="vistaGrilla"
              [dataSource]="histVista()"
              locale="es"
              height="100%"
              [allowPaging]="true"
              [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100] }"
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
              (clicFila)="abrirConsolidacion($event)"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaH"
                  [filtrosActivos]="filtrosH.filtros().size"
                  [exportable]="true"
                  [ocupado]="cargandoH()"
                  (excel)="exportarHist(vistaH, 'excel')"
                  (csv)="exportarHist(vistaH, 'csv')"
                  (recargar)="cargarHistorial()"
                  (quitarFiltros)="filtrosH.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="tipoTexto" headerText="Impuesto" width="140">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="tipoTexto"
                      tipo="lista"
                      [filtros]="filtrosH"
                      [opciones]="opcionesTipo"
                    />
                  </ng-template>
                </e-column>
                <e-column field="periodoTexto" headerText="Periodo" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="periodoTexto" tipo="texto" [filtros]="filtrosH" />
                  </ng-template>
                </e-column>
                <e-column field="municipio" headerText="Municipio" width="140">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="municipio" tipo="texto" [filtros]="filtrosH" />
                  </ng-template>
                </e-column>
                <e-column field="fecha" headerText="Fecha" width="110">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosH" />
                  </ng-template>
                </e-column>
                <e-column field="refNota" headerText="Nota contable" width="150">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="refNota" tipo="texto" [filtros]="filtrosH" />
                  </ng-template>
                </e-column>
                <e-column field="numeroDeclaracion" headerText="Declaración" width="130">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="numeroDeclaracion"
                      tipo="texto"
                      [filtros]="filtrosH"
                    />
                  </ng-template>
                </e-column>
                <e-column field="total" headerText="Total" width="130" textAlign="Right">
                  <ng-template #template let-f>{{ pesos(f.total) }}</ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="total" tipo="numero" [filtros]="filtrosH" />
                  </ng-template>
                </e-column>
                <e-column field="lineas" headerText="Retenciones" width="110" textAlign="Right">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="lineas" tipo="numero" [filtros]="filtrosH" />
                  </ng-template>
                </e-column>
                <e-column field="estado" headerText="Estado" width="110">
                  <ng-template #template let-f>
                    <span [class]="'estado-c e-' + f.estado">{{
                      f.estado === 'activa' ? 'Activa' : 'Anulada'
                    }}</span>
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="estado"
                      tipo="lista"
                      [filtros]="filtrosH"
                      [opciones]="opcionesEstado"
                    />
                  </ng-template>
                </e-column>
                <e-column field="usuario" headerText="Usuario" width="120">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtrosH" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          </div>
        </ng-template>
      </mat-tab>
    </mat-tab-group>

    @if (panel(); as p) {
      <erp-panel-lateral
        [titulo]="tituloPanel()"
        [subtitulo]="subtituloPanel()"
        (cerrar)="panel.set(null)"
      >
        @if (errorPanel(); as e) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
        }
        @switch (p.modo) {
          @case ('consolidar') {
            <form
              class="formulario"
              (keydown.control.s)="atajo($event, consolidar)"
              (submit)="$event.preventDefault()"
            >
              <p>
                {{ seleccion().lineas.length }} retenciones de {{ tipos[indiceTipo()]?.[1] }} en la
                declaración de {{ textoPeriodoActual()
                }}{{ tipo() === 'ica' ? ' · ' + textoCiudad() : '' }}.
              </p>
              <div class="total-panel">
                <span>Total a descontar</span
                ><strong class="monto">{{ pesos(seleccion().total) }}</strong>
              </div>
              <mat-form-field>
                <mat-label>Fecha de la nota</mat-label>
                <input matInput erpAtajo="F" type="date" name="fecha" [(ngModel)]="fecha" />
                <mat-hint>Por defecto, el último día del periodo declarado.</mat-hint>
              </mat-form-field>
              <mat-form-field>
                <mat-label>Número de la declaración</mat-label>
                <input
                  matInput
                  erpAtajo="D"
                  name="numero"
                  maxlength="64"
                  [(ngModel)]="numeroDeclaracion"
                />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Nota</mat-label>
                <textarea
                  matInput
                  erpAtajo="T"
                  name="nota"
                  rows="2"
                  maxlength="2000"
                  [(ngModel)]="nota"
                ></textarea>
              </mat-form-field>
              @if (avisosSeleccion().length > 0) {
                <div class="aviso">
                  <mat-icon>warning</mat-icon>
                  <div>
                    <strong>Retenciones con avisos</strong>
                    <ul>
                      @for (a of avisosSeleccion(); track a) {
                        <li>{{ a }}</li>
                      }
                    </ul>
                  </div>
                </div>
                <mat-checkbox erpAtajo="C" name="confirmar" [(ngModel)]="confirmarAvisos">
                  Revisé los avisos y quiero consolidarlas
                </mat-checkbox>
              }
              <div class="acciones">
                <button
                  mat-flat-button
                  erpAtajo="G"
                  type="button"
                  [disabled]="ocupado() || (avisosSeleccion().length > 0 && !confirmarAvisos)"
                  (click)="consolidar()"
                >
                  <mat-icon>done_all</mat-icon> Consolidar
                </button>
              </div>
            </form>
          }
          @case ('config') {
            <form
              class="formulario"
              (keydown.control.s)="atajo($event, guardarConfig)"
              (submit)="$event.preventDefault()"
            >
              @for (t of tipos; track t[0]; let i = $index) {
                <h3>{{ t[1] }}</h3>
                <div class="fila-config">
                  <mat-form-field>
                    <mat-label>Cuenta del impuesto por pagar</mat-label>
                    <input
                      matInput
                      [erpAtajo]="letrasCuenta[i]"
                      [name]="'cuenta-' + t[0]"
                      [disabled]="!puedeGestionar()"
                      [ngModel]="cfgCuentaTexto()[t[0]]"
                      (ngModelChange)="buscarCuenta(t[0], $event)"
                      (focus)="$any($event.target).select()"
                      [matAutocomplete]="acCu"
                    />
                    <mat-autocomplete
                      #acCu="matAutocomplete"
                      (optionSelected)="elegirCuenta(t[0], $event.option.value)"
                    >
                      @for (c of cuentas(); track c.codigo) {
                        <mat-option [value]="c">{{ c.codigo }} · {{ c.nombre }}</mat-option>
                      }
                    </mat-autocomplete>
                  </mat-form-field>
                  <mat-form-field>
                    <mat-label>Tercero (DIAN o municipio)</mat-label>
                    <input
                      matInput
                      [erpAtajo]="letrasTercero[i]"
                      [name]="'tercero-' + t[0]"
                      [disabled]="!puedeGestionar()"
                      [ngModel]="cfgTerceroTexto()[t[0]]"
                      (ngModelChange)="buscarTercero(t[0], $event)"
                      (focus)="$any($event.target).select()"
                      [matAutocomplete]="acTe"
                    />
                    <mat-autocomplete
                      #acTe="matAutocomplete"
                      (optionSelected)="elegirTercero(t[0], $event.option.value)"
                    >
                      @for (x of terceros(); track x.id) {
                        <mat-option [value]="x"
                          >{{ x.nombre }}{{ x.nit ? ' · ' + x.nit : '' }}</mat-option
                        >
                      }
                    </mat-autocomplete>
                  </mat-form-field>
                </div>
              }
              <h3>Opciones</h3>
              <mat-form-field>
                <mat-label>Retenciones sin certificado ni otro soporte</mat-label>
                <mat-select
                  erpAtajo="S"
                  name="sin"
                  [disabled]="!puedeGestionar()"
                  [(ngModel)]="cfgSin"
                >
                  @for (o of opcionesSin; track o[0]) {
                    <mat-option [value]="o[0]">{{ o[1] }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              <mat-form-field>
                <mat-label>Periodos siguientes para descontar la ReteICA</mat-label>
                <input
                  matInput
                  erpAtajo="P"
                  type="number"
                  min="0"
                  max="12"
                  name="ica"
                  [disabled]="!puedeGestionar()"
                  [(ngModel)]="cfgIca"
                />
                <mat-hint
                  >El IVA se puede descontar en su periodo y los dos siguientes; la renta, en su
                  año.</mat-hint
                >
              </mat-form-field>
              <mat-checkbox
                erpAtajo="J"
                name="tarjetas"
                [disabled]="!puedeGestionar()"
                [(ngModel)]="cfgTarjetas"
              >
                Retenciones de tarjetas (cargar las liquidaciones de las redes o bancos)
              </mat-checkbox>
              @if (puedeGestionar()) {
                <div class="acciones">
                  <button
                    mat-flat-button
                    erpAtajo="G"
                    type="button"
                    [disabled]="ocupado()"
                    (click)="guardarConfig()"
                  >
                    <mat-icon>save</mat-icon> Guardar
                  </button>
                </div>
              }
            </form>
          }
          @case ('consolidacion') {
            <dl class="pares">
              <dt>Nota contable</dt>
              <dd>{{ p.c.refNota ?? '—' }}</dd>
              <dt>Fecha</dt>
              <dd>{{ p.c.fecha }}</dd>
              <dt>Declaración</dt>
              <dd>{{ p.c.numeroDeclaracion ?? '—' }}</dd>
              <dt>Cuenta por pagar</dt>
              <dd>{{ p.c.cuentaDestino }} · {{ p.c.terceroDestino }}</dd>
              <dt>Total</dt>
              <dd class="monto">{{ pesos(p.c.total) }}</dd>
              <dt>Estado</dt>
              <dd>{{ p.c.estado === 'activa' ? 'Activa' : 'Anulada' }}</dd>
              @if (p.c.nota) {
                <dt>Nota</dt>
                <dd>{{ p.c.nota }}</dd>
              }
            </dl>
            <div class="grilla-panel">
              <ejs-grid
                erpVistaGrilla="retenciones-consolidacion-detalle"
                #vistaL="vistaGrilla"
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
                    [vista]="vistaL"
                    [filtrosActivos]="filtrosL.filtros().size"
                    [exportable]="true"
                    [ocupado]="ocupado()"
                    (excel)="exportarLineas(vistaL, 'excel')"
                    (csv)="exportarLineas(vistaL, 'csv')"
                    (recargar)="abrirConsolidacion({ rowData: p.c })"
                    (quitarFiltros)="filtrosL.limpiar()"
                  />
                </ng-template>
                <e-columns>
                  <e-column field="tercero" headerText="Agente" width="200">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosL" />
                    </ng-template>
                  </e-column>
                  <e-column field="cuenta" headerText="Cuenta" width="100">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="cuenta" tipo="texto" [filtros]="filtrosL" />
                    </ng-template>
                  </e-column>
                  <e-column field="periodoTexto" headerText="Practicada en" width="150">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="periodoTexto" tipo="texto" [filtros]="filtrosL" />
                    </ng-template>
                  </e-column>
                  <e-column field="valor" headerText="Valor" width="120" textAlign="Right">
                    <ng-template #template let-f>{{ pesos(f.valor) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="valor" tipo="numero" [filtros]="filtrosL" />
                    </ng-template>
                  </e-column>
                  <e-column field="soporteTexto" headerText="Soporte" width="130">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="soporteTexto" tipo="texto" [filtros]="filtrosL" />
                    </ng-template>
                  </e-column>
                </e-columns>
              </ejs-grid>
            </div>
            @if (p.c.estado === 'activa' && puedeGestionar()) {
              <div class="acciones">
                <button
                  mat-stroked-button
                  class="peligro"
                  erpAtajo="X"
                  [disabled]="ocupado()"
                  (click)="anular(p.c)"
                >
                  <mat-icon>block</mat-icon> Anular consolidación
                </button>
              </div>
            }
          }
        }
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: 100%;
      min-height: 0;
    }
    .barra {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
    .corto {
      width: 10rem;
    }
    .periodo {
      width: 16rem;
    }
    .espacio {
      flex: 1;
    }
    .pestanas {
      flex: 1;
      min-height: 0;
    }
    .contenedor-grilla {
      height: calc(100vh - 22rem);
      min-height: 18rem;
    }
    .cargando {
      opacity: 0.6;
    }
    .resumen {
      display: flex;
      align-items: center;
      gap: 1rem;
      padding: 0.5rem 0;
    }
    .monto {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    input.celda {
      width: 100%;
      box-sizing: border-box;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      color: inherit;
      padding: 0.2rem 0.4rem;
      font: inherit;
    }
    input.celda:disabled {
      opacity: 0.4;
    }
    .ventana.v-vencida {
      color: var(--mat-sys-error);
    }
    .ventana.v-ultimo {
      color: var(--mat-sys-tertiary);
      font-weight: 500;
    }
    .estado-c.e-anulada {
      color: var(--mat-sys-error);
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .fila-config {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.75rem;
    }
    h3 {
      margin: 0.5rem 0 0;
    }
    .total-panel {
      display: flex;
      justify-content: space-between;
      font-size: 1.1rem;
    }
    .acciones {
      display: flex;
      gap: 0.75rem;
      margin-top: 0.5rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .pares {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.25rem 1rem;
    }
    .pares dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .pares dd {
      margin: 0;
    }
    .grilla-panel {
      margin-top: 1rem;
    }
    .error,
    .aviso {
      display: flex;
      align-items: flex-start;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .aviso {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .aviso ul {
      margin: 0.25rem 0 0;
      padding-left: 1.25rem;
    }
  `,
})
export class ConsolidacionRetenciones implements OnInit {
  private readonly api = inject(ConsolidacionRetencionesApi);
  private readonly retenciones = inject(RetencionesApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** Años con retenciones (los da la página de retenciones). */
  readonly aniosDisponibles = input<number[]>([]);
  /** La configuración cambió (la página muestra u oculta la pestaña Tarjetas). */
  readonly configCambiada = output<ConfigConsolidacion>();

  protected readonly puedeGestionar = computed(() =>
    this.sesion.tiene('integros.retencionesrecibidas.gestionar'),
  );
  protected readonly tipos = Object.entries(TIPOS_RETENCION) as Array<[TipoRetencion, string]>;
  protected readonly opcionesSin = Object.entries(OPCIONES_SIN_CERTIFICADO) as Array<
    [SinCertificado, string]
  >;
  protected readonly letrasCuenta = ['R', 'V', 'K'];
  protected readonly letrasTercero = ['E', 'W', 'Y'];
  protected readonly opcionesTipo: OpcionFiltro[] = this.tipos.map(([, t]) => ({
    valor: t,
    texto: t,
  }));
  protected readonly opcionesVentana: OpcionFiltro[] = Object.values(TEXTO_VENTANA).map((t) => ({
    valor: t,
    texto: t,
  }));
  protected readonly opcionesSoporte: OpcionFiltro[] = Object.values(TEXTO_SOPORTE).map((t) => ({
    valor: t,
    texto: t,
  }));
  protected readonly opcionesEstado: OpcionFiltro[] = [
    { valor: 'activa', texto: 'Activa' },
    { valor: 'anulada', texto: 'Anulada' },
  ];
  protected readonly columnasMonto: Array<[keyof DispVista & string, string]> = [
    ['registrado', 'Registrado'],
    ['consolidado', 'Ya consolidado'],
    ['disponible', 'Disponible'],
  ];
  protected readonly sinVentana = (): string | null => null;

  protected readonly tipo = signal<TipoRetencion>('iva');
  protected readonly anio = signal(new Date().getFullYear());
  protected readonly periodos = signal<PeriodoDeclaracion[]>([]);
  protected readonly periodo = signal('');
  protected readonly idCiudad = signal(0);
  protected readonly textoCiudad = signal('');
  protected readonly ciudades = signal<Array<{ id: number; nombre: string }>>([]);
  protected readonly disponibles = signal<Disponible[]>([]);
  protected readonly usar = signal<Record<string, string>>({});
  protected readonly historial = signal<Consolidacion[]>([]);
  protected readonly lineas = signal<LineaConsolidada[]>([]);
  protected readonly config = signal<Awaited<
    ReturnType<ConsolidacionRetencionesApi['config']>
  > | null>(null);
  protected readonly cargando = signal(false);
  protected readonly cargandoH = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly panel = signal<Panel | null>(null);
  protected readonly filtrosD = new FiltrosGrilla();
  protected readonly filtrosH = new FiltrosGrilla();
  protected readonly filtrosL = new FiltrosGrilla();

  // Formulario de consolidar
  protected fecha = '';
  protected numeroDeclaracion = '';
  protected nota = '';
  protected confirmarAvisos = false;
  // Formulario de configuración
  protected cfgSin: SinCertificado = 'avisar';
  protected cfgIca = 2;
  protected cfgTarjetas = false;
  private cfgCuentas: Record<TipoRetencion, string> = { renta: '', iva: '', ica: '' };
  private cfgTerceros: Record<TipoRetencion, number> = { renta: 0, iva: 0, ica: 0 };
  protected readonly cfgCuentaTexto = signal<Record<TipoRetencion, string>>({
    renta: '',
    iva: '',
    ica: '',
  });
  protected readonly cfgTerceroTexto = signal<Record<TipoRetencion, string>>({
    renta: '',
    iva: '',
    ica: '',
  });
  protected readonly cuentas = signal<Array<{ codigo: string; nombre: string }>>([]);
  protected readonly terceros = signal<Array<{ id: number; nombre: string; nit: string }>>([]);
  private busqueda = 0;

  protected readonly anios = computed(() => {
    const s = new Set([...this.aniosDisponibles(), new Date().getFullYear()]);
    return [...s].sort((a, b) => b - a);
  });
  protected readonly indiceTipo = computed(() => this.tipos.findIndex((t) => t[0] === this.tipo()));
  protected readonly faltaConfig = computed(() => {
    const c = this.config();
    return !!c && (!c.cuentas[this.tipo()] || !c.terceros[this.tipo()]);
  });
  protected readonly textoPeriodoActual = computed(
    () => this.periodos().find((p) => p.clave === this.periodo())?.texto ?? this.periodo(),
  );

  protected readonly dispVista = computed<DispVista[]>(() =>
    this.disponibles()
      .map((d) => ({
        ...d,
        registrado: Number(d.registrado),
        consolidado: Number(d.consolidado),
        disponible: Number(d.disponible),
        ventanaTexto: TEXTO_VENTANA[d.ventana] ?? d.ventana,
        soporteTexto: TEXTO_SOPORTE[d.soporte] ?? d.soporte,
        original: d,
      }))
      .filter((d) => this.filtrosD.cumple(d as unknown as Record<string, unknown>)),
  );

  protected readonly histVista = computed<ConsVista[]>(() =>
    this.historial()
      .map((c) => ({
        ...c,
        total: Number(c.total),
        tipoTexto: TIPOS_RETENCION[c.tipo],
        original: c,
      }))
      .filter((c) => this.filtrosH.cumple(c as unknown as Record<string, unknown>)),
  );

  protected readonly lineasVista = computed<LineaVista[]>(() =>
    this.lineas()
      .map((l) => ({ ...l, valor: Number(l.valor) }))
      .filter((l) => this.filtrosL.cumple(l as unknown as Record<string, unknown>)),
  );

  /** Lo elegido, en centavos exactos. */
  protected readonly seleccion = computed(() => {
    const u = this.usar();
    let total = 0n;
    const lineas: Disponible[] = [];
    for (const d of this.disponibles()) {
      const c = centavos(u[d.clave] ?? '');
      if (c <= 0n || !d.seleccionable) continue;
      total += c;
      lineas.push(d);
    }
    return { lineas, total: textoCentavos(total) };
  });

  protected readonly avisosSeleccion = computed(() =>
    this.seleccion()
      .lineas.filter((d) => d.avisos !== '')
      .map((d) => `${d.tercero} (${d.periodoTexto}): ${d.avisos}`),
  );

  protected readonly tituloPanel = computed(() => {
    const p = this.panel();
    if (!p) return '';
    if (p.modo === 'consolidar') return 'Consolidar retenciones';
    if (p.modo === 'config') return 'Configuración de la consolidación';
    return `Consolidación ${p.c.refNota ?? `#${p.c.id}`}`;
  });
  protected readonly subtituloPanel = computed(() => {
    const p = this.panel();
    if (p?.modo === 'consolidacion') return `${TIPOS_RETENCION[p.c.tipo]} · ${p.c.periodoTexto}`;
    return 'Retenciones que me practicaron';
  });

  ngOnInit(): void {
    void this.cargarConfig();
    void this.cambiarTipo('iva');
  }

  protected pesos(v: string | number): string {
    return pesosLibro(v);
  }

  private async cargarConfig(): Promise<void> {
    try {
      this.config.set(await this.api.config());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async cambiarTipo(t: TipoRetencion): Promise<void> {
    this.tipo.set(t);
    if (t !== 'ica') {
      this.idCiudad.set(0);
      this.textoCiudad.set('');
    }
    await this.cargarPeriodos();
    void this.cargarHistorial();
  }

  protected async cambiarAnio(a: number): Promise<void> {
    this.anio.set(a);
    await this.cargarPeriodos();
    void this.cargarHistorial();
  }

  /** Periodos del año; queda elegido el último ya terminado (o el primero). */
  private async cargarPeriodos(): Promise<void> {
    try {
      const p = await this.api.periodos(this.tipo(), this.anio());
      this.periodos.set(p);
      const hoy = new Date().toISOString().slice(0, 10);
      const terminados = p.filter((x) => x.hasta < hoy);
      this.periodo.set((terminados.at(-1) ?? p[0])?.clave ?? '');
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async cargar(): Promise<void> {
    if (!this.periodo()) return;
    if (this.tipo() === 'ica' && this.idCiudad() <= 0) {
      this.disponibles.set([]);
      this.usar.set({});
      return;
    }
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.disponibles.set(
        await this.api.disponibles(this.tipo(), this.periodo(), this.idCiudad()),
      );
      this.usar.set({});
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected async cargarHistorial(): Promise<void> {
    this.cargandoH.set(true);
    try {
      this.historial.set(await this.api.historial(this.anio(), ''));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargandoH.set(false);
    }
  }

  protected async buscarCiudad(v: unknown): Promise<void> {
    if (typeof v !== 'string') return;
    this.textoCiudad.set(v);
    this.idCiudad.set(0);
    const n = ++this.busqueda;
    if (v.trim().length < 2) return this.ciudades.set([]);
    const r = await this.retenciones.ciudades(v.trim()).catch(() => []);
    if (n === this.busqueda) this.ciudades.set(r);
  }

  protected elegirCiudad(c: { id: number; nombre: string }): void {
    this.idCiudad.set(c.id);
    this.textoCiudad.set(c.nombre);
    void this.cargar();
  }

  protected ponerUso(clave: string, valor: string): void {
    this.usar.update((u) => ({ ...u, [clave]: valor }));
  }

  /** Lo disponible de cada fila elegible que se ve (respeta los filtros). */
  protected usarTodo(): void {
    const u: Record<string, string> = { ...this.usar() };
    for (const d of this.dispVista()) if (d.seleccionable) u[d.clave] = d.original.disponible;
    this.usar.set(u);
  }

  /** ↑/↓ y Enter recorren la columna «Usar» como en una hoja de cálculo. */
  protected navegar(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (!(t instanceof HTMLInputElement) || !t.classList.contains('usar')) return;
    const paso =
      e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)
        ? 1
        : e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)
          ? -1
          : 0;
    if (paso === 0) return;
    const todas = [...this.host.querySelectorAll<HTMLInputElement>('input.celda.usar')].filter(
      (i) => !i.disabled,
    );
    const sig = todas[todas.indexOf(t) + paso];
    e.preventDefault();
    e.stopPropagation();
    if (sig) {
      sig.focus();
      sig.select();
    }
  }

  protected atajo(e: Event, accion: () => Promise<void>): void {
    e.preventDefault();
    if (this.puedeGestionar()) void accion.call(this);
  }

  protected abrirConsolidar(): void {
    const p = this.periodos().find((x) => x.clave === this.periodo());
    this.fecha = p?.hasta ?? '';
    this.numeroDeclaracion = '';
    this.nota = '';
    this.confirmarAvisos = false;
    this.errorPanel.set(null);
    this.panel.set({ modo: 'consolidar' });
  }

  protected async consolidar(): Promise<void> {
    const sel = this.seleccion();
    if (sel.lineas.length === 0) return;
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const u = this.usar();
      const r = await this.api.consolidar({
        tipo: this.tipo(),
        periodo: this.periodo(),
        idCiudad: this.idCiudad(),
        fecha: this.fecha,
        numeroDeclaracion: this.numeroDeclaracion,
        nota: this.nota,
        confirmarAvisos: this.confirmarAvisos,
        lineas: sel.lineas.map((d) => ({
          idTercero: d.idTercero,
          cuenta: d.cuenta,
          idCiudad: d.idCiudad,
          periodoOrigen: d.periodoOrigen,
          valor: u[d.clave] ?? '0',
        })),
      });
      this.panel.set(null);
      this.error.set(null);
      await confirmar(this.dialogo, {
        titulo: 'Retenciones consolidadas',
        mensaje: `Se generó la nota contable ${r.refNota} por ${this.pesos(r.total)}.`,
        cancelar: null,
        icono: 'check_circle',
      });
      await Promise.all([this.cargar(), this.cargarHistorial()]);
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected abrirConfig(): void {
    const c = this.config();
    this.cfgSin = c?.sinCertificado ?? 'avisar';
    this.cfgIca = c?.icaPeriodosSiguientes ?? 2;
    this.cfgTarjetas = c?.tarjetas ?? false;
    const cuentas = { renta: '', iva: '', ica: '' } as Record<TipoRetencion, string>;
    const textoC = { ...cuentas };
    const ters = { renta: 0, iva: 0, ica: 0 } as Record<TipoRetencion, number>;
    const textoT = { ...cuentas };
    for (const [t] of this.tipos) {
      const cu = c?.cuentas[t];
      cuentas[t] = cu?.codigo ?? '';
      textoC[t] = cu ? `${cu.codigo}${cu.nombre ? ` · ${cu.nombre}` : ''}` : '';
      const te = c?.terceros[t];
      ters[t] = te?.id ?? 0;
      textoT[t] = te ? `${te.nombre}${te.nit ? ` · ${te.nit}` : ''}` : '';
    }
    this.cfgCuentas = cuentas;
    this.cfgTerceros = ters;
    this.cfgCuentaTexto.set(textoC);
    this.cfgTerceroTexto.set(textoT);
    this.errorPanel.set(null);
    this.panel.set({ modo: 'config' });
  }

  protected async buscarCuenta(t: TipoRetencion, v: unknown): Promise<void> {
    if (typeof v !== 'string') return;
    this.cfgCuentaTexto.update((x) => ({ ...x, [t]: v }));
    this.cfgCuentas[t] = '';
    const n = ++this.busqueda;
    if (v.trim().length < 2) return this.cuentas.set([]);
    const r = await this.api.cuentas(v.trim()).catch(() => []);
    if (n === this.busqueda) this.cuentas.set(r);
  }

  protected elegirCuenta(t: TipoRetencion, c: { codigo: string; nombre: string }): void {
    this.cfgCuentas[t] = c.codigo;
    this.cfgCuentaTexto.update((x) => ({ ...x, [t]: `${c.codigo} · ${c.nombre}` }));
  }

  protected async buscarTercero(t: TipoRetencion, v: unknown): Promise<void> {
    if (typeof v !== 'string') return;
    this.cfgTerceroTexto.update((x) => ({ ...x, [t]: v }));
    this.cfgTerceros[t] = 0;
    const n = ++this.busqueda;
    if (v.trim().length < 2) return this.terceros.set([]);
    const r = await this.retenciones.terceros(v.trim()).catch(() => []);
    if (n === this.busqueda) this.terceros.set(r);
  }

  protected elegirTercero(t: TipoRetencion, x: { id: number; nombre: string; nit: string }): void {
    this.cfgTerceros[t] = x.id;
    this.cfgTerceroTexto.update((v) => ({ ...v, [t]: `${x.nombre}${x.nit ? ` · ${x.nit}` : ''}` }));
  }

  protected async guardarConfig(): Promise<void> {
    // Un texto escrito sin elegir de la lista no se guarda como vacío sin avisar.
    for (const [t, nombre] of this.tipos) {
      if (this.cfgCuentaTexto()[t].trim() !== '' && this.cfgCuentas[t] === '') {
        this.errorPanel.set(`Elija la cuenta de ${nombre} de la lista.`);
        return;
      }
      if (this.cfgTerceroTexto()[t].trim() !== '' && this.cfgTerceros[t] === 0) {
        this.errorPanel.set(`Elija el tercero de ${nombre} de la lista.`);
        return;
      }
    }
    const d: EntradaConfigConsolidacion = {
      sinCertificado: this.cfgSin,
      icaPeriodosSiguientes: Number(this.cfgIca) || 0,
      tarjetas: this.cfgTarjetas,
      cuentas: this.cfgCuentas,
      terceros: this.cfgTerceros,
    };
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const c = await this.api.guardarConfig(d);
      this.config.set(c);
      this.configCambiada.emit(c);
      this.panel.set(null);
      await this.cargar();
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async abrirConsolidacion(e: Pick<RecordClickEventArgs, 'rowData'>): Promise<void> {
    const f = e.rowData as ConsVista | Consolidacion | undefined;
    if (!f) return;
    const c = 'original' in f ? f.original : f;
    this.errorPanel.set(null);
    this.filtrosL.limpiar();
    this.lineas.set([]);
    this.panel.set({ modo: 'consolidacion', c });
    this.ocupado.set(true);
    try {
      this.lineas.set(await this.api.detalle(c.id));
    } catch (err) {
      this.errorPanel.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async anular(c: Consolidacion): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Anular consolidación',
      mensaje: `¿Anular la consolidación de ${TIPOS_RETENCION[c.tipo]} de ${c.periodoTexto} por ${this.pesos(c.total)}? Se anula la nota ${c.refNota ?? ''} (si su mes está cerrado queda un asiento contrario con fecha de hoy) y las retenciones vuelven a estar disponibles.`,
      aceptar: 'Anular',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      await this.api.anular(c.id);
      this.panel.set(null);
      await Promise.all([this.cargar(), this.cargarHistorial()]);
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportarDisp(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const u = this.usar();
    void vista.exportar(
      formato,
      this.dispVista().map(({ original: o, ...d }) => ({ ...d, usar: u[o.clave] ?? '' })),
      'retenciones-por-consolidar',
    );
  }

  protected exportarHist(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.histVista().map(({ original: _o, ...c }) => c),
      'retenciones-consolidaciones',
    );
  }

  protected exportarLineas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.lineasVista(), 'retenciones-consolidacion-detalle');
  }
}
