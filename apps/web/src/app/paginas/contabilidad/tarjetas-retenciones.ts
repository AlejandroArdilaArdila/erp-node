import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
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
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { pesosLibro } from './contabilidad-api';
import { LiquidacionTarjetas } from './liquidacion-tarjetas';
import {
  type CampoCuentaRed,
  type CargueTarjeta,
  ConsolidacionRetencionesApi,
  type EntradaRed,
  type MontosTarjeta,
  RetencionesApi,
  type RedTarjeta,
  RetencionesTarjetasApi,
} from './retenciones-api';

type CargueVista = Omit<CargueTarjeta, keyof MontosTarjeta | 'notas'> &
  Record<keyof MontosTarjeta, number> & {
    estadoTexto: string;
    notasTexto: string;
    original: CargueTarjeta;
  };
type RedVista = Omit<RedTarjeta, 'saldoPuente'> & {
  saldoPuente: number;
  estadoTexto: string;
  agruparTexto: string;
  puenteTexto: string;
  original: RedTarjeta;
};

type Panel =
  | { modo: 'liquidacion' }
  | { modo: 'pendiente' }
  | { modo: 'red'; red: RedTarjeta | null }
  | { modo: 'cargue'; c: CargueTarjeta };

const ESTADOS: Record<CargueTarjeta['estado'], string> = {
  contabilizado: 'Contabilizada',
  pendiente: 'Pendiente',
  anulado: 'Anulada',
};

/** Cuentas de la red que se eligen del plan de cuentas (la del banco sale del banco). */
const CUENTAS_FORM: Array<[Exclude<CampoCuentaRed, 'cuentaBanco'>, string, string]> = [
  ['cuentaPuente', 'Cuenta puente (tarjetas por cobrar) *', 'U'],
  ['cuentaComision', 'Cuenta de la comisión', 'C'],
  ['cuentaIvaComision', 'Cuenta del IVA de la comisión', 'I'],
  ['cuentaRetefuente', 'Cuenta de retención en la fuente', 'F'],
  ['cuentaReteiva', 'Cuenta de ReteIVA', 'V'],
  ['cuentaReteica', 'Cuenta de ReteICA', 'K'],
];
type CampoForm = (typeof CUENTAS_FORM)[number][0];

/**
 * Retenciones de tarjetas (pestaña Tarjetas de retencionesRecibidas.php de integros, opcional con
 * INTEGROS_RET_TARJETAS): el medio de pago tarjeta lleva la venta bruta a una cuenta puente y la
 * liquidación de cada red genera las notas que la cancelan con el abono, la comisión, su IVA y las
 * retenciones (que así entran solas en la conciliación y la consolidación).
 *
 * Teclas: A año, L cargar liquidación, P guardar pendiente (PDF o sin columnas), R nueva red.
 * En el panel de una red: N nombre, E tercero, B banco donde abona, U cuenta puente, J banco o
 * caja de la puente, C comisión, I IVA de la comisión, F retefuente, V ReteIVA, K ReteICA,
 * M municipio de la ReteICA, Q agrupar, O activa, G o Ctrl+S guardar, X eliminar. En el de una
 * pendiente: R red, O archivo, D desde, H hasta, T nota, G guardar. En el de una liquidación:
 * X anular. Además, las teclas de toda grilla (F filtrar, C columnas…).
 */
@Component({
  selector: 'erp-tarjetas-retenciones',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    LiquidacionTarjetas,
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
        <mat-label>Año</mat-label>
        <mat-select erpAtajo="A" [ngModel]="anio()" (ngModelChange)="anio.set($event); cargar()">
          @for (a of anios(); track a) {
            <mat-option [value]="a">{{ a }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <span class="espacio"></span>
      @if (puedeGestionar()) {
        <button mat-stroked-button erpAtajo="R" (click)="abrirRed(null)">
          <mat-icon>add_card</mat-icon> Nueva red o banco
        </button>
        <button
          mat-stroked-button
          erpAtajo="P"
          [disabled]="redesActivas().length === 0"
          (click)="abrirPendiente()"
        >
          <mat-icon>schedule</mat-icon> Guardar pendiente
        </button>
        <button
          mat-flat-button
          erpAtajo="L"
          [disabled]="redesActivas().length === 0"
          (click)="abrirLiquidacion()"
        >
          <mat-icon>upload_file</mat-icon> Cargar liquidación
        </button>
      }
    </div>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (aviso(); as a) {
      <div class="exito" role="status"><mat-icon>check_circle</mat-icon> {{ a }}</div>
    }
    @if (!cargando() && redes().length === 0) {
      <div class="aviso">
        <mat-icon>info</mat-icon> Configure primero las redes o bancos de tarjetas (R): sus cuentas
        y dónde abonan.
      </div>
    }

    <mat-tab-group animationDuration="0ms" mat-stretch-tabs="false" class="pestanas">
      <mat-tab label="Liquidaciones">
        <ng-template matTabContent>
          <div class="contenedor-grilla" [class.cargando]="cargando()">
            <ejs-grid
              erpVistaGrilla="tarjetas-cargues"
              #vistaC="vistaGrilla"
              [dataSource]="carguesVista()"
              locale="es"
              height="100%"
              [allowPaging]="true"
              [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 500] }"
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
              (clicFila)="abrirCargue($event)"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaC"
                  [filtrosActivos]="filtrosC.filtros().size"
                  [exportable]="true"
                  [ocupado]="cargando()"
                  (excel)="exportarCargues(vistaC, 'excel')"
                  (csv)="exportarCargues(vistaC, 'csv')"
                  (recargar)="cargar()"
                  (quitarFiltros)="filtrosC.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="red" headerText="Red o banco" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="red" tipo="texto" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="fechaDesde" headerText="Desde" width="110">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fechaDesde" tipo="fecha" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="fechaHasta" headerText="Hasta" width="110">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="fechaHasta" tipo="fecha" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="filas" headerText="Abonos" width="90" textAlign="Right">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="filas" tipo="numero" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                @for (m of columnasMonto; track m[0]) {
                  <e-column [field]="m[0]" [headerText]="m[1]" width="120" textAlign="Right">
                    <ng-template #template let-c>{{
                      c.estado === 'pendiente' ? '' : pesos(c[m[0]])
                    }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna [campo]="m[0]" tipo="numero" [filtros]="filtrosC" />
                    </ng-template>
                  </e-column>
                }
                <e-column field="estadoTexto" headerText="Estado" width="120">
                  <ng-template #template let-c>
                    <span [class]="'estado e-' + c.estado">{{ c.estadoTexto }}</span>
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="estadoTexto"
                      tipo="lista"
                      [filtros]="filtrosC"
                      [opciones]="opcionesEstado"
                    />
                  </ng-template>
                </e-column>
                <e-column field="notasTexto" headerText="Notas contables" width="170">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="notasTexto" tipo="texto" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="archivo" headerText="Archivo" width="170">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="archivo" tipo="texto" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="usuario" headerText="Usuario" width="120">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
                <e-column field="creado" headerText="Cargada el" width="140">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="creado" tipo="fecha" [filtros]="filtrosC" />
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          </div>
        </ng-template>
      </mat-tab>
      <mat-tab label="Redes o bancos">
        <ng-template matTabContent>
          <div class="contenedor-grilla" [class.cargando]="cargando()">
            <ejs-grid
              erpVistaGrilla="tarjetas-redes"
              #vistaR="vistaGrilla"
              [dataSource]="redesVista()"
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
              (clicFila)="abrirRedFila($event)"
            >
              <ng-template #toolbarTemplate>
                <erp-barra-grilla
                  [vista]="vistaR"
                  [filtrosActivos]="filtrosR.filtros().size"
                  [exportable]="true"
                  [ocupado]="cargando()"
                  (excel)="exportarRedes(vistaR, 'excel')"
                  (csv)="exportarRedes(vistaR, 'csv')"
                  (recargar)="cargar()"
                  (quitarFiltros)="filtrosR.limpiar()"
                />
              </ng-template>
              <e-columns>
                <e-column field="nombre" headerText="Red o banco" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtrosR" />
                  </ng-template>
                </e-column>
                <e-column field="tercero" headerText="Tercero (agente retenedor)" width="200">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosR" />
                  </ng-template>
                </e-column>
                <e-column field="puenteTexto" headerText="Cuenta puente" width="200">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="puenteTexto" tipo="texto" [filtros]="filtrosR" />
                  </ng-template>
                </e-column>
                <e-column
                  field="saldoPuente"
                  headerText="Saldo puente"
                  width="130"
                  textAlign="Right"
                >
                  <ng-template #template let-r>
                    <span [class.mal]="r.saldoPuente !== 0">{{ pesos(r.saldoPuente) }}</span>
                  </ng-template>
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="saldoPuente" tipo="numero" [filtros]="filtrosR" />
                  </ng-template>
                </e-column>
                <e-column field="bancoAbono" headerText="Abona en" width="160">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="bancoAbono" tipo="texto" [filtros]="filtrosR" />
                  </ng-template>
                </e-column>
                <e-column field="cuentaComision" headerText="Comisión" width="110">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="cuentaComision" tipo="texto" [filtros]="filtrosR" />
                  </ng-template>
                </e-column>
                <e-column field="cuentaRetefuente" headerText="Retefuente" width="110">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="cuentaRetefuente"
                      tipo="texto"
                      [filtros]="filtrosR"
                    />
                  </ng-template>
                </e-column>
                <e-column field="cuentaReteiva" headerText="ReteIVA" width="110">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="cuentaReteiva" tipo="texto" [filtros]="filtrosR" />
                  </ng-template>
                </e-column>
                <e-column field="cuentaReteica" headerText="ReteICA" width="110">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="cuentaReteica" tipo="texto" [filtros]="filtrosR" />
                  </ng-template>
                </e-column>
                <e-column field="agruparTexto" headerText="Notas" width="100">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna campo="agruparTexto" tipo="texto" [filtros]="filtrosR" />
                  </ng-template>
                </e-column>
                <e-column field="estadoTexto" headerText="Estado" width="100">
                  <ng-template #filterTemplate>
                    <erp-filtro-columna
                      campo="estadoTexto"
                      tipo="lista"
                      [filtros]="filtrosR"
                      [opciones]="opcionesActiva"
                    />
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
        @switch (p.modo) {
          @case ('liquidacion') {
            <erp-liquidacion-tarjetas [redes]="redesActivas()" (generado)="generado($event)" />
          }
          @case ('pendiente') {
            @if (errorPanel(); as e) {
              <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
            }
            <form
              class="formulario"
              (keydown.control.s)="atajo($event, guardarPendiente)"
              (submit)="$event.preventDefault()"
            >
              <p class="ayuda">
                Para liquidaciones en PDF o sin columnas: queda guardada para registrarla a mano con
                una nota contable.
              </p>
              <mat-form-field>
                <mat-label>Red o banco</mat-label>
                <mat-select erpAtajo="R" name="red" [(ngModel)]="pRed">
                  @for (r of redesActivas(); track r.id) {
                    <mat-option [value]="r.id">{{ r.nombre }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              <input
                #entradaP
                class="oculto"
                type="file"
                accept=".pdf,.xlsx,.xls,.csv,.txt,.png,.jpg,.jpeg"
                (change)="elegirPendiente(entradaP)"
              />
              <button mat-stroked-button erpAtajo="O" type="button" (click)="entradaP.click()">
                <mat-icon>attach_file</mat-icon> {{ pArchivo()?.name || 'Elegir archivo' }}
              </button>
              <div class="fila-2">
                <mat-form-field>
                  <mat-label>Desde</mat-label>
                  <input matInput erpAtajo="D" type="date" name="desde" [(ngModel)]="pDesde" />
                </mat-form-field>
                <mat-form-field>
                  <mat-label>Hasta</mat-label>
                  <input matInput erpAtajo="H" type="date" name="hasta" [(ngModel)]="pHasta" />
                </mat-form-field>
              </div>
              <mat-form-field>
                <mat-label>Nota</mat-label>
                <textarea
                  matInput
                  erpAtajo="T"
                  name="nota"
                  rows="2"
                  maxlength="2000"
                  [(ngModel)]="pNota"
                ></textarea>
              </mat-form-field>
              <div class="acciones">
                <button
                  mat-flat-button
                  erpAtajo="G"
                  type="button"
                  [disabled]="ocupado() || !pArchivo() || !pRed"
                  (click)="guardarPendiente()"
                >
                  <mat-icon>save</mat-icon> Guardar
                </button>
              </div>
            </form>
          }
          @case ('red') {
            @if (errorPanel(); as e) {
              <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
            }
            <form
              class="formulario"
              (keydown.control.s)="atajo($event, guardarRed)"
              (submit)="$event.preventDefault()"
            >
              <mat-form-field>
                <mat-label>Nombre *</mat-label>
                <input
                  matInput
                  erpAtajo="N"
                  name="nombre"
                  maxlength="100"
                  [disabled]="!puedeGestionar()"
                  [(ngModel)]="fNombre"
                />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Tercero (quien practica las retenciones) *</mat-label>
                <input
                  matInput
                  erpAtajo="E"
                  name="tercero"
                  [disabled]="!puedeGestionar()"
                  [ngModel]="fTerceroTexto()"
                  (ngModelChange)="buscarTercero($event)"
                  (focus)="$any($event.target).select()"
                  [matAutocomplete]="acT"
                />
                <mat-autocomplete
                  #acT="matAutocomplete"
                  (optionSelected)="elegirTercero($event.option.value)"
                >
                  @for (x of terceros(); track x.id) {
                    <mat-option [value]="x"
                      >{{ x.nombre }}{{ x.nit ? ' · ' + x.nit : '' }}</mat-option
                    >
                  }
                </mat-autocomplete>
              </mat-form-field>
              <mat-form-field>
                <mat-label>Cuenta bancaria donde la red abona *</mat-label>
                <mat-select
                  erpAtajo="B"
                  name="banco"
                  [disabled]="!puedeGestionar()"
                  [(ngModel)]="fBanco"
                >
                  @for (b of bancos(); track b.id) {
                    <mat-option [value]="b.id">{{ b.label }} · {{ b.cuenta }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              @for (c of cuentasForm; track c[0]) {
                <mat-form-field>
                  <mat-label>{{ c[1] }}</mat-label>
                  <input
                    matInput
                    [erpAtajo]="c[2]"
                    [name]="c[0]"
                    [disabled]="!puedeGestionar()"
                    [ngModel]="fCuentaTexto()[c[0]]"
                    (ngModelChange)="buscarCuenta(c[0], $event)"
                    (focus)="$any($event.target).select()"
                    [matAutocomplete]="acC"
                  />
                  <mat-autocomplete
                    #acC="matAutocomplete"
                    (optionSelected)="elegirCuenta(c[0], $event.option.value)"
                  >
                    @for (x of cuentas(); track x.codigo) {
                      <mat-option [value]="x">{{ x.codigo }} · {{ x.nombre }}</mat-option>
                    }
                  </mat-autocomplete>
                </mat-form-field>
                @if (c[0] === 'cuentaPuente' && bancosPuente().length > 0) {
                  <mat-form-field>
                    <mat-label>Banco o caja de la cuenta puente</mat-label>
                    <mat-select
                      erpAtajo="J"
                      name="bancoPuente"
                      [disabled]="!puedeGestionar()"
                      [(ngModel)]="fBancoPuente"
                    >
                      <mat-option [value]="0">(ninguno)</mat-option>
                      @for (b of bancosPuente(); track b.id) {
                        <mat-option [value]="b.id">{{ b.label }}</mat-option>
                      }
                    </mat-select>
                    <mat-hint
                      >La nota deja el movimiento de la venta liquidada en ese banco.</mat-hint
                    >
                  </mat-form-field>
                }
              }
              <mat-form-field>
                <mat-label>Municipio de la ReteICA</mat-label>
                <input
                  matInput
                  erpAtajo="M"
                  name="municipio"
                  [disabled]="!puedeGestionar()"
                  [ngModel]="fCiudadTexto()"
                  (ngModelChange)="buscarCiudad($event)"
                  (focus)="$any($event.target).select()"
                  [matAutocomplete]="acM"
                />
                <mat-autocomplete
                  #acM="matAutocomplete"
                  (optionSelected)="elegirCiudad($event.option.value)"
                >
                  @for (x of ciudades(); track x.id) {
                    <mat-option [value]="x">{{ x.nombre }}</mat-option>
                  }
                </mat-autocomplete>
              </mat-form-field>
              <mat-form-field>
                <mat-label>Notas contables</mat-label>
                <mat-select
                  erpAtajo="Q"
                  name="agrupar"
                  [disabled]="!puedeGestionar()"
                  [(ngModel)]="fAgrupar"
                >
                  <mat-option value="mes">Una por mes</mat-option>
                  <mat-option value="dia">Una por día</mat-option>
                </mat-select>
              </mat-form-field>
              @if (p.red) {
                <mat-checkbox
                  erpAtajo="O"
                  name="activo"
                  [disabled]="!puedeGestionar()"
                  [(ngModel)]="fActivo"
                >
                  Activa
                </mat-checkbox>
              }
              @if (puedeGestionar()) {
                <div class="acciones">
                  <button
                    mat-flat-button
                    erpAtajo="G"
                    type="button"
                    [disabled]="ocupado()"
                    (click)="guardarRed()"
                  >
                    <mat-icon>save</mat-icon> Guardar
                  </button>
                  @if (p.red) {
                    <button
                      mat-stroked-button
                      class="peligro"
                      erpAtajo="X"
                      type="button"
                      [disabled]="ocupado()"
                      (click)="eliminarRed(p.red)"
                    >
                      <mat-icon>delete</mat-icon> Eliminar
                    </button>
                  }
                </div>
              }
            </form>
          }
          @case ('cargue') {
            @if (errorPanel(); as e) {
              <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
            }
            <dl class="pares">
              <dt>Estado</dt>
              <dd>{{ estados[p.c.estado] }}</dd>
              <dt>Periodo</dt>
              <dd>{{ p.c.fechaDesde ?? '—' }} a {{ p.c.fechaHasta ?? '—' }}</dd>
              @if (p.c.estado !== 'pendiente') {
                <dt>Abonos</dt>
                <dd>{{ p.c.filas }}</dd>
                @for (m of columnasMonto; track m[0]) {
                  <dt>{{ m[1] }}</dt>
                  <dd class="monto">{{ pesos(p.c[m[0]]) }}</dd>
                }
                <dt>Notas contables</dt>
                <dd>
                  {{ textoNotas(p.c) || '—' }}
                  <div class="ayuda">En Contabilidad › Notas contables.</div>
                </dd>
              }
              <dt>Archivo</dt>
              <dd>
                @if (p.c.archivo) {
                  <a [href]="api.urlArchivo(p.c.id)" target="_blank" rel="noopener">{{
                    p.c.archivo
                  }}</a>
                } @else {
                  —
                }
              </dd>
              @if (p.c.nota) {
                <dt>Nota</dt>
                <dd>{{ p.c.nota }}</dd>
              }
              <dt>Cargada</dt>
              <dd>{{ p.c.creado }} · {{ p.c.usuario }}</dd>
            </dl>
            @if (p.c.estado !== 'anulado' && puedeGestionar()) {
              <div class="acciones">
                <button
                  mat-stroked-button
                  class="peligro"
                  erpAtajo="X"
                  [disabled]="ocupado()"
                  (click)="anular(p.c)"
                >
                  <mat-icon>block</mat-icon>
                  {{ p.c.estado === 'pendiente' ? 'Descartar' : 'Anular liquidación' }}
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
    .mal,
    .estado.e-anulado {
      color: var(--mat-sys-error);
    }
    .estado.e-pendiente {
      color: var(--mat-sys-tertiary);
      font-weight: 500;
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .fila-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.75rem;
    }
    .oculto {
      display: none;
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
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
    .monto {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .error,
    .aviso,
    .exito {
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
    .exito {
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
  `,
})
export class TarjetasRetenciones implements OnInit {
  protected readonly api = inject(RetencionesTarjetasApi);
  private readonly consolidacion = inject(ConsolidacionRetencionesApi);
  private readonly retenciones = inject(RetencionesApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);

  /** Años con retenciones (los da la página de retenciones). */
  readonly aniosDisponibles = input<number[]>([]);

  protected readonly puedeGestionar = computed(() =>
    this.sesion.tiene('integros.retencionesrecibidas.gestionar'),
  );
  protected readonly estados = ESTADOS;
  protected readonly cuentasForm = CUENTAS_FORM;
  protected readonly columnasMonto: Array<[keyof MontosTarjeta, string]> = [
    ['bruto', 'Bruto'],
    ['comision', 'Comisión'],
    ['iva_comision', 'IVA comisión'],
    ['retefuente', 'Retefuente'],
    ['reteiva', 'ReteIVA'],
    ['reteica', 'ReteICA'],
    ['neto', 'Neto'],
  ];
  protected readonly opcionesEstado: OpcionFiltro[] = Object.values(ESTADOS).map((t) => ({
    valor: t,
    texto: t,
  }));
  protected readonly opcionesActiva: OpcionFiltro[] = [
    { valor: 'Activa', texto: 'Activa' },
    { valor: 'Inactiva', texto: 'Inactiva' },
  ];
  protected readonly sinVentana = (): string | null => null;

  protected readonly anio = signal(new Date().getFullYear());
  protected readonly redes = signal<RedTarjeta[]>([]);
  protected readonly cargues = signal<CargueTarjeta[]>([]);
  protected readonly bancos = signal<Array<{ id: number; label: string; cuenta: string }>>([]);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly aviso = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly panel = signal<Panel | null>(null);
  protected readonly filtrosC = new FiltrosGrilla();
  protected readonly filtrosR = new FiltrosGrilla();

  // Pendiente
  protected pRed: number | null = null;
  protected readonly pArchivo = signal<File | null>(null);
  protected pDesde = '';
  protected pHasta = '';
  protected pNota = '';

  // Red
  protected fNombre = '';
  private fTercero = 0;
  protected readonly fTerceroTexto = signal('');
  protected fBanco: number | null = null;
  protected fBancoPuente = 0;
  private readonly fCuentas = signal<Record<CampoForm, string>>(this.cuentasVacias());
  protected readonly fCuentaTexto = signal<Record<CampoForm, string>>(this.cuentasVacias());
  private fCiudad = 0;
  protected readonly fCiudadTexto = signal('');
  protected fAgrupar: 'mes' | 'dia' = 'mes';
  protected fActivo = true;
  protected readonly terceros = signal<Array<{ id: number; nombre: string; nit: string }>>([]);
  protected readonly cuentas = signal<Array<{ codigo: string; nombre: string }>>([]);
  protected readonly ciudades = signal<Array<{ id: number; nombre: string }>>([]);
  private busqueda = 0;

  protected readonly anios = computed(() => {
    const s = new Set([...this.aniosDisponibles(), new Date().getFullYear()]);
    return [...s].sort((a, b) => b - a);
  });
  protected readonly redesActivas = computed(() => this.redes().filter((r) => r.activo));
  /** Bancos o cajas con la misma cuenta contable que la puente elegida. */
  protected readonly bancosPuente = computed(() => {
    const c = this.fCuentas().cuentaPuente;
    return c ? this.bancos().filter((b) => b.cuenta === c) : [];
  });

  protected readonly carguesVista = computed<CargueVista[]>(() =>
    this.cargues()
      .map((c) => ({
        ...c,
        bruto: Number(c.bruto),
        comision: Number(c.comision),
        iva_comision: Number(c.iva_comision),
        retefuente: Number(c.retefuente),
        reteiva: Number(c.reteiva),
        reteica: Number(c.reteica),
        iva_ventas: Number(c.iva_ventas),
        neto: Number(c.neto),
        estadoTexto: ESTADOS[c.estado],
        notasTexto: this.textoNotas(c),
        original: c,
      }))
      .filter((c) => this.filtrosC.cumple(c as unknown as Record<string, unknown>)),
  );

  protected readonly redesVista = computed<RedVista[]>(() =>
    this.redes()
      .map((r) => ({
        ...r,
        saldoPuente: Number(r.saldoPuente),
        estadoTexto: r.activo ? 'Activa' : 'Inactiva',
        agruparTexto: r.agrupar === 'dia' ? 'Por día' : 'Por mes',
        puenteTexto: r.nombres.cuentaPuente ?? r.cuentaPuente,
        original: r,
      }))
      .filter((r) => this.filtrosR.cumple(r as unknown as Record<string, unknown>)),
  );

  protected readonly tituloPanel = computed(() => {
    const p = this.panel();
    if (!p) return '';
    if (p.modo === 'liquidacion') return 'Cargar liquidación';
    if (p.modo === 'pendiente') return 'Guardar liquidación pendiente';
    if (p.modo === 'red') return p.red ? p.red.nombre : 'Nueva red o banco';
    return `Liquidación de ${p.c.red}`;
  });
  protected readonly subtituloPanel = computed(() => 'Retenciones de tarjetas');

  ngOnInit(): void {
    void this.cargar();
  }

  private cuentasVacias(): Record<CampoForm, string> {
    return {
      cuentaPuente: '',
      cuentaComision: '',
      cuentaIvaComision: '',
      cuentaRetefuente: '',
      cuentaReteiva: '',
      cuentaReteica: '',
    };
  }

  protected pesos(v: string | number): string {
    return pesosLibro(v);
  }

  protected textoNotas(c: CargueTarjeta): string {
    return c.notas.map((n) => n.ref).join(', ');
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [redes, cargues, bancos] = await Promise.all([
        this.api.redes(),
        this.api.cargues(this.anio()),
        this.api.bancos(),
      ]);
      this.redes.set(redes);
      this.cargues.set(cargues);
      this.bancos.set(bancos);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected atajo(e: Event, accion: () => Promise<void>): void {
    e.preventDefault();
    if (this.puedeGestionar()) void accion.call(this);
  }

  protected abrirLiquidacion(): void {
    this.aviso.set(null);
    this.panel.set({ modo: 'liquidacion' });
  }

  protected async generado(mensaje: string): Promise<void> {
    this.panel.set(null);
    this.aviso.set(mensaje);
    await this.cargar();
  }

  // ── Pendiente ──

  protected abrirPendiente(): void {
    this.pRed = this.redesActivas()[0]?.id ?? null;
    this.pArchivo.set(null);
    this.pDesde = '';
    this.pHasta = '';
    this.pNota = '';
    this.errorPanel.set(null);
    this.aviso.set(null);
    this.panel.set({ modo: 'pendiente' });
  }

  protected elegirPendiente(entrada: HTMLInputElement): void {
    this.pArchivo.set(entrada.files?.[0] ?? null);
    entrada.value = '';
  }

  protected async guardarPendiente(): Promise<void> {
    const f = this.pArchivo();
    if (!f || !this.pRed) return;
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      await this.api.pendiente(this.pRed, f, {
        fechaDesde: this.pDesde,
        fechaHasta: this.pHasta,
        nota: this.pNota.trim(),
      });
      this.panel.set(null);
      this.aviso.set('La liquidación quedó guardada como pendiente.');
      await this.cargar();
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  // ── Redes ──

  protected abrirRedFila(e: Pick<RecordClickEventArgs, 'rowData'>): void {
    const r = e.rowData as RedVista | undefined;
    if (r) this.abrirRed(r.original);
  }

  protected abrirRed(r: RedTarjeta | null): void {
    this.fNombre = r?.nombre ?? '';
    this.fTercero = r?.idTercero ?? 0;
    this.fTerceroTexto.set(r ? `${r.tercero}${r.nit ? ` · ${r.nit}` : ''}` : '');
    this.fBanco = r?.idBancoBanco ?? null;
    this.fBancoPuente = r?.idBancoPuente ?? 0;
    const cuentas = this.cuentasVacias();
    const textos = this.cuentasVacias();
    for (const [c] of CUENTAS_FORM) {
      cuentas[c] = r?.[c] ?? '';
      textos[c] = r ? (r.nombres[c] ?? r[c]) : '';
    }
    this.fCuentas.set(cuentas);
    this.fCuentaTexto.set(textos);
    this.fCiudad = r?.idCiudadIca ?? 0;
    this.fCiudadTexto.set(r?.municipio ?? '');
    this.fAgrupar = r?.agrupar ?? 'mes';
    this.fActivo = r?.activo ?? true;
    this.errorPanel.set(null);
    this.aviso.set(null);
    this.panel.set({ modo: 'red', red: r });
  }

  protected async buscarTercero(v: unknown): Promise<void> {
    if (typeof v !== 'string') return;
    this.fTerceroTexto.set(v);
    this.fTercero = 0;
    const n = ++this.busqueda;
    if (v.trim().length < 2) return this.terceros.set([]);
    const r = await this.retenciones.terceros(v.trim()).catch(() => []);
    if (n === this.busqueda) this.terceros.set(r);
  }

  protected elegirTercero(x: { id: number; nombre: string; nit: string }): void {
    this.fTercero = x.id;
    this.fTerceroTexto.set(`${x.nombre}${x.nit ? ` · ${x.nit}` : ''}`);
  }

  protected async buscarCuenta(c: CampoForm, v: unknown): Promise<void> {
    if (typeof v !== 'string') return;
    this.fCuentaTexto.update((x) => ({ ...x, [c]: v }));
    this.fCuentas.update((x) => ({ ...x, [c]: '' }));
    if (c === 'cuentaPuente') this.fBancoPuente = 0;
    const n = ++this.busqueda;
    if (v.trim().length < 2) return this.cuentas.set([]);
    const r = await this.consolidacion.cuentas(v.trim()).catch(() => []);
    if (n === this.busqueda) this.cuentas.set(r);
  }

  protected elegirCuenta(c: CampoForm, x: { codigo: string; nombre: string }): void {
    this.fCuentas.update((v) => ({ ...v, [c]: x.codigo }));
    this.fCuentaTexto.update((v) => ({ ...v, [c]: `${x.codigo} · ${x.nombre}` }));
  }

  protected async buscarCiudad(v: unknown): Promise<void> {
    if (typeof v !== 'string') return;
    this.fCiudadTexto.set(v);
    this.fCiudad = 0;
    const n = ++this.busqueda;
    if (v.trim().length < 2) return this.ciudades.set([]);
    const r = await this.retenciones.ciudades(v.trim()).catch(() => []);
    if (n === this.busqueda) this.ciudades.set(r);
  }

  protected elegirCiudad(x: { id: number; nombre: string }): void {
    this.fCiudad = x.id;
    this.fCiudadTexto.set(x.nombre);
  }

  protected async guardarRed(): Promise<void> {
    const p = this.panel();
    if (p?.modo !== 'red') return;
    // Un texto escrito sin elegir de la lista no se guarda como vacío sin avisar.
    if (this.fTerceroTexto().trim() !== '' && this.fTercero === 0) {
      this.errorPanel.set('Elija el tercero de la lista.');
      return;
    }
    for (const [c, etiqueta] of CUENTAS_FORM) {
      if (this.fCuentaTexto()[c].trim() !== '' && this.fCuentas()[c] === '') {
        this.errorPanel.set(`Elija de la lista: ${etiqueta.replace(' *', '').toLowerCase()}.`);
        return;
      }
    }
    if (this.fCiudadTexto().trim() !== '' && this.fCiudad === 0) {
      this.errorPanel.set('Elija el municipio de la lista.');
      return;
    }
    const cu = this.fCuentas();
    const d: EntradaRed = {
      nombre: this.fNombre.trim(),
      idTercero: this.fTercero,
      idBancoBanco: this.fBanco ?? 0,
      idBancoPuente: this.bancosPuente().some((b) => b.id === this.fBancoPuente)
        ? this.fBancoPuente
        : 0,
      cuentaPuente: cu.cuentaPuente,
      cuentaComision: cu.cuentaComision,
      cuentaIvaComision: cu.cuentaIvaComision,
      cuentaRetefuente: cu.cuentaRetefuente,
      cuentaReteiva: cu.cuentaReteiva,
      cuentaReteica: cu.cuentaReteica,
      idCiudadIca: this.fCiudad,
      agrupar: this.fAgrupar,
      activo: this.fActivo,
    };
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      await this.api.guardarRed(p.red?.id ?? null, d);
      this.panel.set(null);
      this.aviso.set(`Red o banco ${d.nombre} guardada.`);
      await this.cargar();
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminarRed(r: RedTarjeta): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar red o banco',
      mensaje: `¿Eliminar ${r.nombre}? Si ya tiene liquidaciones cargadas, queda inactiva.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const x = await this.api.eliminarRed(r.id);
      this.panel.set(null);
      this.aviso.set(
        x.desactivada
          ? `${r.nombre} tiene liquidaciones cargadas: quedó inactiva.`
          : `${r.nombre} se eliminó.`,
      );
      await this.cargar();
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  // ── Cargues ──

  protected abrirCargue(e: Pick<RecordClickEventArgs, 'rowData'>): void {
    const f = e.rowData as CargueVista | undefined;
    if (!f) return;
    this.errorPanel.set(null);
    this.panel.set({ modo: 'cargue', c: f.original });
  }

  protected async anular(c: CargueTarjeta): Promise<void> {
    const pendiente = c.estado === 'pendiente';
    const ok = await confirmar(this.dialogo, {
      titulo: pendiente ? 'Descartar liquidación pendiente' : 'Anular liquidación',
      mensaje: pendiente
        ? `¿Descartar la liquidación pendiente de ${c.red}?`
        : `¿Anular la liquidación de ${c.red} por ${this.pesos(c.bruto)}? Se anulan las notas ${this.textoNotas(c)} (si su mes está cerrado queda un asiento contrario con fecha de hoy).`,
      aceptar: pendiente ? 'Descartar' : 'Anular',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      await this.api.anular(c.id);
      this.panel.set(null);
      await this.cargar();
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportarCargues(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.carguesVista().map(({ original: _o, ...c }) => c),
      'tarjetas-liquidaciones',
    );
  }

  protected exportarRedes(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.redesVista().map(({ original: _o, nombres: _n, ...r }) => r),
      'tarjetas-redes',
    );
  }
}
