import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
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
import {
  calcular,
  cobrarParaRecibir,
  type MedioPasarela,
  type OpcionesCalculo,
  type TarifasPasarelas,
} from './calculadora-pasarelas';

type Plataforma = 'wompi' | 'bold';
interface Respuesta {
  tarifas: TarifasPasarelas;
  personalizadas: boolean;
}
/** Fila editable (los números como texto mientras se escriben). */
interface FilaEdicion {
  nombre: string;
  grupo: MedioPasarela['grupo'];
  pct: string;
  fijo: string;
  nota: string;
}

/** Fila de la comparativa (los montos son la estimación de la calculadora, no dinero contable). */
interface FilaComparativa {
  clave: string;
  posicion: '' | 'Más barato' | 'Más caro';
  p: Plataforma;
  plataforma: string;
  idMedio: string;
  medio: string;
  tarifa: string;
  cobra: number;
  pctEf: number;
  neto: number;
  sel: boolean;
}
type CampoEdicion = 'nombre' | 'grupo' | 'pct' | 'fijo' | 'nota';
/** Orden de las casillas editables en la fila (← → pasa a la vecina). */
const COLUMNAS_EDICION: readonly CampoEdicion[] = ['nombre', 'grupo', 'pct', 'fijo', 'nota'];

const BASE = '/api/web/configuracion-pos/tarifas-pasarelas';
const MONTOS = [20_000, 50_000, 100_000, 355_000, 500_000, 1_000_000, 2_500_000];
const NOMBRES: Record<Plataforma, string> = { wompi: 'Wompi', bold: 'Bold' };
const ICONOS: Record<MedioPasarela['grupo'], string> = {
  tarjeta: 'credit_card',
  billetera: 'smartphone',
  transferencia: 'account_balance',
  qr: 'qr_code_2',
};
const GRUPOS: Array<{ valor: MedioPasarela['grupo']; texto: string }> = [
  { valor: 'tarjeta', texto: 'Tarjeta' },
  { valor: 'billetera', texto: 'Billetera' },
  { valor: 'transferencia', texto: 'Transferencia' },
  { valor: 'qr', texto: 'QR' },
];
const PARAMETROS: Array<{
  clave: keyof Omit<TarifasPasarelas, Plataforma>;
  texto: string;
  unidad: string;
}> = [
  { clave: 'iva_comision', texto: 'IVA sobre la comisión', unidad: '%' },
  { clave: 'retefuente', texto: 'Retefuente sobre la venta sin IVA', unidad: '%' },
  { clave: 'reteiva', texto: 'ReteIVA sobre el IVA de la venta', unidad: '%' },
  { clave: 'reteica', texto: 'ReteICA (tarifa del municipio)', unidad: '‰' },
  { clave: 'iva_venta', texto: 'IVA de los productos vendidos', unidad: '%' },
  { clave: 'gmf', texto: '4x1000 (GMF) al abonar', unidad: '%' },
];

const pesos = (v: number) => `$ ${Math.round(v).toLocaleString('es-CO')}`;
const pct = (v: number) =>
  `${v.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
const leerMonto = (s: string) => Number.parseInt(s.replace(/\D/g, ''), 10) || 0;

/**
 * Comisiones Wompi / Bold (reemplaza integrospos/admin/comisiones.php): calculadora de lo que cobra
 * la plataforma y lo que le llega al comercio, comparativa de todos los medios, ejemplos por monto
 * y las tarifas editables (se guardan en INTEGROSPOS_TARIFAS_PASARELAS).
 *
 * Grillas: `pos-tarifas-comparativa` (clic o Enter en una fila la lleva a la calculadora) y las
 * editables `pos-tarifas-wompi` y `pos-tarifas-bold`. En las editables, ↑/↓ y Enter (Mayús+Enter
 * sube) recorren la columna; ←/→ pasan a la casilla vecina de la fila (en los textos, cuando el
 * cursor está en el borde). Atajos: W agregar medio Wompi, B agregar medio Bold, A guardar tarifas,
 * Ctrl+S guardar desde cualquier casilla (además los de la grilla: F, G, E, V, R, L, C, T, que van
 * a la primera grilla visible).
 */
@Component({
  selector: 'erp-tarifas-pasarelas-pos',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatCheckboxModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  host: { '(keydown)': 'atajoGuardar($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (T(); as T) {
      <p class="aviso">
        <mat-icon>info</mat-icon>
        <span>
          <strong>{{
            personalizadas()
              ? 'Tarifas personalizadas del comercio.'
              : 'Tarifas de referencia 2026 (antes de IVA).'
          }}</strong>
          Las plataformas negocian tarifas según el volumen: verifique las de su contrato en el
          panel de Wompi o de Bold y ajústelas abajo en "Planes y tarifas". Los cálculos son una
          estimación: el valor exacto lo da el extracto de la plataforma.
        </span>
      </p>

      <div class="columnas">
        <section class="tarjeta">
          <h3><mat-icon>calculate</mat-icon> Calculadora de comisiones</h3>
          <label class="rotulo" for="monto">Valor de la venta</label>
          <div class="monto">
            <span>$</span>
            <input
              id="monto"
              inputmode="numeric"
              autocomplete="off"
              [ngModel]="montoTexto()"
              (ngModelChange)="ponerMonto($event)"
            />
          </div>
          <div class="chips">
            @for (c of montos; track c) {
              <button
                type="button"
                class="chip"
                [class.on]="c === monto()"
                (click)="elegirMonto(c)"
              >
                {{ pesos(c) }}
              </button>
            }
          </div>
          <span class="rotulo">Plataforma</span>
          <div class="plataformas">
            @for (p of plataformas; track p) {
              <button
                type="button"
                class="plataforma"
                [attr.data-p]="p"
                [class.on]="plataforma() === p"
                (click)="elegirPlataforma(p)"
              >
                {{ nombres[p] }}
              </button>
            }
          </div>
          <span class="rotulo">Medio de pago</span>
          <div class="medios">
            @for (m of T[plataforma()]; track m.id) {
              <button
                type="button"
                class="medio"
                [class.on]="m.id === medio()?.id"
                (click)="idMedio.set(m.id)"
              >
                <b
                  ><mat-icon>{{ iconos[m.grupo] }}</mat-icon> {{ m.nombre }}</b
                >
                <small>{{ tarifa(m) }}</small>
              </button>
            }
          </div>
          <span class="rotulo">Descuentos adicionales</span>
          <div class="opciones">
            <mat-checkbox [ngModel]="o().iva" (ngModelChange)="opcion('iva', $event)"
              >IVA de la comisión ({{ T.iva_comision }} %)</mat-checkbox
            >
            <mat-checkbox [ngModel]="o().rf" (ngModelChange)="opcion('rf', $event)"
              >Retefuente ({{ T.retefuente }} %)</mat-checkbox
            >
            <mat-checkbox [ngModel]="o().ri" (ngModelChange)="opcion('ri', $event)"
              >ReteIVA ({{ T.reteiva }} % del IVA)</mat-checkbox
            >
            <mat-checkbox [ngModel]="o().rc" (ngModelChange)="opcion('rc', $event)"
              >ReteICA ({{ T.reteica }} ‰)</mat-checkbox
            >
            <mat-checkbox [ngModel]="o().gmf" (ngModelChange)="opcion('gmf', $event)"
              >4x1000 al abonar ({{ T.gmf }} %)</mat-checkbox
            >
          </div>
          <p class="nota">
            Las retenciones las practica la plataforma solo a ciertos comercios (según su régimen).
            No son un costo: son anticipos de impuestos que se descuentan en la declaración.
          </p>
        </section>

        @if (r(); as r) {
          <section class="tarjeta">
            <h3>
              <mat-icon>receipt_long</mat-icon> {{ nombres[plataforma()] }} · {{ medio()?.nombre }}
            </h3>
            <div class="kpis">
              <div class="kpi cobra">
                <small>La plataforma cobra</small
                ><strong class="moneda">{{ pesos(r.cobra) }}</strong
                ><em>{{ pct(r.pctEf) }} de la venta</em>
              </div>
              <div class="kpi llega">
                <small>Le llega al comercio</small
                ><strong class="moneda">{{ pesos(r.neto) }}</strong
                ><em>{{ pct(r.pctNeto) }} de la venta</em>
              </div>
            </div>
            <div class="barra">
              <div class="b-llega" [style.width.%]="ancho(r.neto)"></div>
              <div class="b-com" [style.width.%]="ancho(r.com)"></div>
              <div class="b-iva" [style.width.%]="ancho(r.iva)"></div>
              <div class="b-ret" [style.width.%]="ancho(r.ret + r.gmf)"></div>
            </div>
            <div class="leyenda">
              <span><i class="b-llega"></i>Llega</span><span><i class="b-com"></i>Comisión</span
              ><span><i class="b-iva"></i>IVA comisión</span
              ><span><i class="b-ret"></i>Retenciones / 4x1000</span>
            </div>
            <div class="desglose" role="list" aria-label="Desglose de la venta">
              <div class="renglon" role="listitem">
                <span>Valor de la venta</span><span class="moneda">{{ pesos(r.M) }}</span>
              </div>
              <div class="renglon" role="listitem">
                <span>Comisión ({{ medio()?.pct }} %)</span
                ><span class="moneda">− {{ pesos(r.porc) }}</span>
              </div>
              @if (r.fijo) {
                <div class="renglon sub" role="listitem">
                  <span>Valor fijo por transacción</span
                  ><span class="moneda">− {{ pesos(r.fijo) }}</span>
                </div>
              }
              @if (o().iva) {
                <div class="renglon" role="listitem">
                  <span>IVA de la comisión ({{ T.iva_comision }} %)</span
                  ><span class="moneda">− {{ pesos(r.iva) }}</span>
                </div>
              }
              <div class="renglon total" role="listitem">
                <span>Costo de la plataforma</span><span class="moneda">{{ pesos(r.cobra) }}</span>
              </div>
              @if (o().rf) {
                <div class="renglon" role="listitem">
                  <span>Retefuente {{ T.retefuente }} % (anticipo)</span
                  ><span class="moneda">− {{ pesos(r.rf) }}</span>
                </div>
              }
              @if (o().ri) {
                <div class="renglon" role="listitem">
                  <span>ReteIVA {{ T.reteiva }} % (anticipo)</span
                  ><span class="moneda">− {{ pesos(r.ri) }}</span>
                </div>
              }
              @if (o().rc) {
                <div class="renglon" role="listitem">
                  <span>ReteICA {{ T.reteica }} ‰ (anticipo)</span
                  ><span class="moneda">− {{ pesos(r.rc) }}</span>
                </div>
              }
              @if (o().gmf) {
                <div class="renglon" role="listitem">
                  <span>4x1000 al abonar</span><span class="moneda">− {{ pesos(r.gmf) }}</span>
                </div>
              }
              <div class="renglon neto" role="listitem">
                <span>Le llega al comercio</span><span class="moneda">{{ pesos(r.neto) }}</span>
              </div>
            </div>
            <p class="formula">
              Comisión = {{ pesos(r.M) }} × {{ medio()?.pct }} % + {{ pesos(r.fijo) }} =
              {{ pesos(r.com) }}
            </p>
            <div class="inverso">
              <strong
                ><mat-icon>swap_horiz</mat-icon> Al revés: ¿cuánto cobrar para recibir
                completo?</strong
              >
              <div>
                Quiero que me lleguen $
                <input
                  class="caja moneda"
                  inputmode="numeric"
                  [ngModel]="netoTexto()"
                  (ngModelChange)="netoTexto.set($event)"
                  aria-label="Valor que debe llegar"
                />
                → cobrar <strong class="moneda-inline">{{ pesos(bruto()) }}</strong>
                <span class="nota">(+ {{ pesos(bruto() - leerMonto(netoTexto())) }})</span>
              </div>
            </div>
          </section>
        }
      </div>

      <section class="tarjeta">
        <h3>
          <mat-icon>balance</mat-icon> Comparativa de todos los medios para {{ pesos(monto()) }}
        </h3>
        <ejs-grid
          class="comparativa"
          erpVistaGrilla="pos-tarifas-comparativa"
          #vistaC="vistaGrilla"
          [dataSource]="comparativaVista()"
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
          (clicFila)="elegirComparativa($event)"
          (rowDataBound)="marcarComparativa($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaC"
              [filtrosActivos]="filtrosC.filtros().size"
              [ocupado]="ocupado()"
              (excel)="exportarComparativa(vistaC, 'excel')"
              (csv)="exportarComparativa(vistaC, 'csv')"
              (recargar)="recargar()"
              (quitarFiltros)="filtrosC.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="posicion" headerText="Posición" width="120">
              <ng-template #template let-f>
                @if (f.posicion) {
                  <span class="etiqueta" [class.mejor]="f.posicion === 'Más barato'">{{
                    f.posicion
                  }}</span>
                }
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="posicion"
                  tipo="lista"
                  [filtros]="filtrosC"
                  [opciones]="opcionesPosicion"
                />
              </ng-template>
            </e-column>
            <e-column field="plataforma" headerText="Plataforma" width="120">
              <ng-template #template let-f
                ><span class="etiqueta" [attr.data-p]="f.p">{{ f.plataforma }}</span></ng-template
              >
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="plataforma"
                  tipo="lista"
                  [filtros]="filtrosC"
                  [opciones]="opcionesPlataforma"
                />
              </ng-template>
            </e-column>
            <e-column field="medio" headerText="Medio de pago" width="180">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="medio" tipo="texto" [filtros]="filtrosC" />
              </ng-template>
            </e-column>
            <e-column field="tarifa" headerText="Tarifa" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tarifa" tipo="texto" [filtros]="filtrosC" />
              </ng-template>
            </e-column>
            <e-column
              field="cobra"
              headerText="Comisión + IVA"
              width="140"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-f>{{ pesos(f.cobra) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="cobra" tipo="numero" [filtros]="filtrosC" />
              </ng-template>
            </e-column>
            <e-column
              headerText="Costo"
              width="130"
              [allowSorting]="false"
              [allowFiltering]="false"
            >
              <ng-template #template let-f
                ><div class="mini"><div [style.width.%]="anchoComparativa(f.cobra)"></div></div
              ></ng-template>
            </e-column>
            <e-column
              field="pctEf"
              headerText="% efectivo"
              width="120"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-f>{{ pct(f.pctEf) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="pctEf" tipo="numero" [filtros]="filtrosC" />
              </ng-template>
            </e-column>
            <e-column
              field="neto"
              headerText="Le llega"
              width="140"
              textAlign="Right"
              type="number"
            >
              <ng-template #template let-f>{{ pesos(f.neto) }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="neto" tipo="numero" [filtros]="filtrosC" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
        <p class="nota">
          De menor a mayor costo, con los descuentos marcados arriba. Clic en una fila para verla en
          la calculadora.
        </p>
      </section>

      <section class="tarjeta">
        <h3>
          <mat-icon>format_list_numbered</mat-icon> Ejemplos con montos reales:
          {{ medio()?.nombre }}
        </h3>
        <div class="ejemplos">
          @for (e of ejemplos(); track e.M) {
            <button type="button" class="ejemplo" (click)="elegirMonto(e.M)">
              <span class="m moneda-inline">{{ pesos(e.M) }}</span>
              <small>cobra {{ pesos(e.cobra) }} ({{ pct(e.pctEf) }})</small>
              <span class="l moneda-inline">llega {{ pesos(e.neto) }}</span>
            </button>
          }
        </div>
        <p class="nota">
          El valor fijo pesa más en las ventas pequeñas: por eso el % efectivo baja a medida que
          sube el monto.
        </p>
      </section>

      <form class="tarjeta" (ngSubmit)="guardar()">
        <h3>
          <mat-icon>sell</mat-icon> Planes y tarifas por plataforma
          <small>(antes de IVA, editables)</small>
        </h3>
        <div class="columnas">
          @for (p of plataformas; track p) {
            <div>
              <span class="etiqueta grande" [attr.data-p]="p">{{ nombres[p] }}</span>
              <div
                class="grilla-edicion"
                [attr.data-plataforma]="p"
                (keydown)="evitarEnvio($event)"
              >
                <ejs-grid
                  [erpVistaGrilla]="'pos-tarifas-' + p"
                  #vistaE="vistaGrilla"
                  [dataSource]="edicionVista()[p]"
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
                      [vista]="vistaE"
                      [filtrosActivos]="filtrosEdicion[p].filtros().size"
                      [ocupado]="ocupado()"
                      (excel)="exportarEdicion(vistaE, p, 'excel')"
                      (csv)="exportarEdicion(vistaE, p, 'csv')"
                      (recargar)="recargar()"
                      (quitarFiltros)="filtrosEdicion[p].limpiar()"
                    />
                  </ng-template>
                  <ng-template #emptyRecordTemplate>
                    <span class="vacio">{{
                      edicion()[p].length
                        ? 'Ningún medio de pago cumple los filtros.'
                        : 'Sin medios de pago: agregue uno.'
                    }}</span>
                  </ng-template>
                  <e-columns>
                    <e-column field="nombre" headerText="Medio de pago" width="170">
                      <ng-template #template let-f>
                        <input
                          class="caja celda"
                          data-col="nombre"
                          maxlength="60"
                          [value]="f.nombre"
                          (input)="escribir(f, 'nombre', $event)"
                          (keydown)="navegar($event)"
                          (click)="$event.stopPropagation()"
                          aria-label="Medio de pago"
                        />
                      </ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="nombre"
                          tipo="texto"
                          [filtros]="filtrosEdicion[p]"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="grupo" headerText="Tipo" width="140">
                      <ng-template #template let-f>
                        <select
                          class="caja celda"
                          data-col="grupo"
                          [value]="f.grupo"
                          (change)="escribir(f, 'grupo', $event)"
                          (keydown)="navegar($event)"
                          (click)="$event.stopPropagation()"
                          aria-label="Tipo"
                        >
                          @for (g of grupos; track g.valor) {
                            <option [value]="g.valor" [selected]="g.valor === f.grupo">
                              {{ g.texto }}
                            </option>
                          }
                        </select>
                      </ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="grupo"
                          tipo="lista"
                          [filtros]="filtrosEdicion[p]"
                          [opciones]="opcionesGrupo"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="pct" headerText="%" width="100" textAlign="Right">
                      <ng-template #template let-f>
                        <input
                          class="caja celda moneda"
                          data-col="pct"
                          inputmode="decimal"
                          [value]="f.pct"
                          (input)="escribir(f, 'pct', $event)"
                          (keydown)="navegar($event)"
                          (click)="$event.stopPropagation()"
                          aria-label="Porcentaje"
                        />
                      </ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="pct"
                          tipo="numero"
                          [filtros]="filtrosEdicion[p]"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="fijo" headerText="Fijo $" width="110" textAlign="Right">
                      <ng-template #template let-f>
                        <input
                          class="caja celda moneda"
                          data-col="fijo"
                          inputmode="decimal"
                          [value]="f.fijo"
                          (input)="escribir(f, 'fijo', $event)"
                          (keydown)="navegar($event)"
                          (click)="$event.stopPropagation()"
                          aria-label="Valor fijo"
                        />
                      </ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="fijo"
                          tipo="numero"
                          [filtros]="filtrosEdicion[p]"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="nota" headerText="Nota" width="200">
                      <ng-template #template let-f>
                        <input
                          class="caja celda"
                          data-col="nota"
                          maxlength="120"
                          [value]="f.nota"
                          (input)="escribir(f, 'nota', $event)"
                          (keydown)="navegar($event)"
                          (click)="$event.stopPropagation()"
                          aria-label="Nota"
                        />
                      </ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="nota"
                          tipo="texto"
                          [filtros]="filtrosEdicion[p]"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      headerText=""
                      width="70"
                      [allowFiltering]="false"
                      [allowSorting]="false"
                    >
                      <ng-template #template let-f>
                        <button
                          mat-icon-button
                          type="button"
                          matTooltip="Quitar"
                          (click)="quitar(p, f)"
                        >
                          <mat-icon>delete</mat-icon>
                        </button>
                      </ng-template>
                    </e-column>
                  </e-columns>
                </ejs-grid>
              </div>
              <button
                mat-button
                type="button"
                [erpAtajo]="p === 'wompi' ? 'W' : 'B'"
                [erpAtajoEtiqueta]="'Agregar medio de pago ' + nombres[p]"
                (click)="agregar(p)"
              >
                <mat-icon>add_circle</mat-icon> Agregar medio de pago
              </button>
            </div>
          }
        </div>
        <h4>Impuestos y retenciones</h4>
        <div class="parametros">
          @for (x of parametros; track x.clave) {
            <label>
              {{ x.texto }}
              <span>
                <input
                  class="caja corta moneda"
                  [name]="x.clave"
                  inputmode="decimal"
                  [(ngModel)]="impuestos[x.clave]"
                />
                {{ x.unidad }}
              </span>
            </label>
          }
        </div>
        <div class="botones">
          @if (personalizadas()) {
            <button mat-button type="button" (click)="restaurar()">
              <mat-icon>restart_alt</mat-icon> Restaurar tarifas de referencia
            </button>
          }
          <button
            mat-flat-button
            type="submit"
            erpAtajo="A"
            erpAtajoEtiqueta="Guardar tarifas (Ctrl+S)"
            [disabled]="ocupado()"
          >
            <mat-icon>save</mat-icon> Guardar tarifas
          </button>
        </div>
      </form>

      <section class="tarjeta notas">
        <h3><mat-icon>lightbulb</mat-icon> Cómo se calcula y qué tener en cuenta</h3>
        <ul>
          <li>
            <strong>Comisión</strong> = venta × % + valor fijo. Sobre la comisión se cobra
            <strong>IVA</strong>. Eso es lo que cuesta la plataforma.
          </li>
          <li>
            <strong>Retenciones</strong> (retefuente, reteIVA, reteICA): la plataforma las descuenta
            solo si su régimen lo exige y entrega el certificado. No es un gasto: se cruza en la
            declaración de renta, IVA e ICA.
          </li>
          <li>
            <strong>4x1000</strong>: lo cobra el banco al mover el dinero si la cuenta no está
            marcada como exenta. El QR Bold Pro ya lo incluye en su 1,5 %.
          </li>
          <li>
            <strong>Abonos</strong>: Wompi desembolsa al día hábil siguiente (sin costo a cuentas
            Bancolombia; a otros bancos puede tener costo). Bold abona al día siguiente; con la
            cuenta Bold el dinero puede quedar disponible el mismo día.
          </li>
          <li>
            <strong>Datáfono vs. QR</strong>: el QR suele ser varias veces más barato que la
            tarjeta.
          </li>
          <li>
            Las tarjetas internacionales y los planes por volumen tienen tarifas propias: agréguelas
            como un medio de pago más.
          </li>
        </ul>
      </section>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      --w: #6c3bd1;
      --b: #e8473a;
      --ok: #1a8f5a;
      --costo: #d2691e;
      --imp: #b8860b;
      --ret: #7a7f87;
    }
    .error,
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: flex-start;
      margin: 0;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      padding: 0.6rem 0.9rem;
      background: #fff8e6;
      border: 1px solid #f3dca0;
      color: #6b5300;
      font-size: 0.9rem;
    }
    .columnas {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
      gap: 1rem;
      align-items: start;
    }
    @media (max-width: 1000px) {
      .columnas {
        grid-template-columns: 1fr;
      }
    }
    .tarjeta {
      padding: 0.9rem 1.1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0 0 0.75rem;
      font-size: 1rem;
    }
    h3 small {
      font-weight: 400;
      color: var(--mat-sys-on-surface-variant);
    }
    h4 {
      margin: 1rem 0 0.5rem;
    }
    .rotulo {
      display: block;
      margin: 0.8rem 0 0.35rem;
      font-size: 0.78rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: var(--mat-sys-on-surface-variant);
    }
    .monto {
      display: flex;
      align-items: center;
      border: 2px solid var(--mat-sys-outline-variant);
      padding: 0.2rem 0.75rem;
      background: var(--mat-sys-surface);
    }
    .monto:focus-within {
      border-color: var(--mat-sys-primary);
    }
    .monto span {
      font-size: 1.5rem;
      color: var(--mat-sys-on-surface-variant);
      margin-right: 0.4rem;
    }
    .monto input {
      flex: 1;
      border: 0;
      outline: none;
      background: transparent;
      font-size: 1.7rem;
      font-weight: 700;
      text-align: right;
      font-variant-numeric: tabular-nums;
      color: inherit;
    }
    button.chip,
    button.plataforma,
    button.medio,
    button.ejemplo {
      font: inherit;
      color: inherit;
      cursor: pointer;
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
      margin-top: 0.5rem;
    }
    .chip {
      padding: 0.2rem 0.65rem;
      font-size: 0.85rem;
      font-variant-numeric: tabular-nums;
    }
    .chip.on,
    .chip:hover {
      background: var(--mat-sys-on-surface);
      color: var(--mat-sys-surface);
    }
    .plataformas {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.5rem;
    }
    .plataforma {
      padding: 0.6rem;
      font-weight: 700;
      font-size: 1.05rem;
      border-width: 2px;
    }
    .plataforma[data-p='wompi'].on {
      border-color: var(--w);
      color: var(--w);
      background: color-mix(in srgb, var(--w) 8%, var(--mat-sys-surface));
    }
    .plataforma[data-p='bold'].on {
      border-color: var(--b);
      color: var(--b);
      background: color-mix(in srgb, var(--b) 8%, var(--mat-sys-surface));
    }
    .medios {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
      gap: 0.5rem;
    }
    .medio {
      padding: 0.45rem 0.6rem;
      text-align: left;
      line-height: 1.3;
    }
    .medio b {
      display: flex;
      align-items: center;
      gap: 0.3rem;
      font-size: 0.9rem;
    }
    .medio mat-icon {
      font-size: 16px;
      width: 16px;
      height: 16px;
      color: var(--mat-sys-on-surface-variant);
    }
    .medio small {
      color: var(--mat-sys-on-surface-variant);
    }
    .medio.on {
      border-color: var(--mat-sys-on-surface);
      box-shadow: inset 0 0 0 1px var(--mat-sys-on-surface);
    }
    .opciones {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0 0.75rem;
    }
    .nota {
      margin: 0.5rem 0 0;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .kpis {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.6rem;
      margin-bottom: 0.75rem;
    }
    .kpi {
      padding: 0.7rem 0.9rem;
    }
    .kpi small {
      display: block;
      font-size: 0.75rem;
      font-weight: 600;
      text-transform: uppercase;
      opacity: 0.85;
    }
    .kpi strong {
      display: block;
      font-size: 1.6rem;
      text-align: left;
    }
    .kpi em {
      font-style: normal;
      font-size: 0.82rem;
    }
    .kpi.llega {
      background: color-mix(in srgb, var(--ok) 12%, var(--mat-sys-surface));
      color: #0f6b42;
    }
    .kpi.cobra {
      background: #fff1e6;
      color: #9a4a10;
    }
    .barra {
      display: flex;
      height: 14px;
      background: var(--mat-sys-surface-container-high);
      overflow: hidden;
    }
    .barra div {
      height: 100%;
    }
    .b-llega {
      background: var(--ok);
    }
    .b-com {
      background: var(--costo);
    }
    .b-iva {
      background: var(--imp);
    }
    .b-ret {
      background: var(--ret);
    }
    .leyenda {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 0.9rem;
      margin: 0.35rem 0 0.75rem;
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .leyenda i {
      display: inline-block;
      width: 10px;
      height: 10px;
      margin-right: 0.3rem;
      vertical-align: -1px;
    }
    .desglose {
      display: flex;
      flex-direction: column;
      font-variant-numeric: tabular-nums;
    }
    .renglon {
      display: flex;
      justify-content: space-between;
      gap: 1rem;
      padding: 0.3rem 0.2rem;
      border-bottom: 1px dashed var(--mat-sys-outline-variant);
    }
    .renglon .moneda {
      text-align: right;
      white-space: nowrap;
    }
    .renglon.sub {
      padding-left: 1rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .renglon.total {
      font-weight: 700;
      border-bottom: 2px solid var(--mat-sys-on-surface);
    }
    .renglon.neto {
      font-weight: 800;
      font-size: 1.1rem;
      color: #0f6b42;
      border-bottom: 0;
    }
    .formula {
      margin: 0.6rem 0;
      padding: 0.4rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
      font-family: monospace;
      font-size: 0.82rem;
    }
    .inverso {
      padding: 0.6rem 0.8rem;
      border: 1px dashed var(--mat-sys-outline);
    }
    .inverso strong {
      display: inline-flex;
      align-items: center;
      gap: 0.3rem;
    }
    .inverso > div {
      margin-top: 0.4rem;
    }
    .caja {
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      width: 100%;
      box-sizing: border-box;
    }
    .inverso .caja {
      width: 9rem;
    }
    .caja.corta {
      width: 6rem;
    }
    .caja.celda {
      padding: 0.15rem 0.35rem;
    }
    .comparativa ::ng-deep .e-row {
      cursor: pointer;
    }
    .grilla-edicion {
      margin-bottom: 0.25rem;
    }
    ejs-grid ::ng-deep .e-row.sel .e-rowcell {
      background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .etiqueta {
      display: inline-block;
      padding: 0.1rem 0.5rem;
      font-size: 0.72rem;
      font-weight: 700;
      color: #fff;
      background: var(--ret);
    }
    .etiqueta[data-p='wompi'] {
      background: var(--w);
    }
    .etiqueta[data-p='bold'] {
      background: var(--b);
    }
    .etiqueta.mejor {
      background: var(--ok);
    }
    .etiqueta.grande {
      font-size: 0.9rem;
      padding: 0.2rem 0.8rem;
      margin-bottom: 0.4rem;
    }
    .mini {
      min-width: 5rem;
      height: 8px;
      background: var(--mat-sys-surface-container-high);
    }
    .mini div {
      height: 100%;
      background: var(--costo);
    }
    .ejemplos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(10.5rem, 1fr));
      gap: 0.6rem;
    }
    .ejemplo {
      display: flex;
      flex-direction: column;
      gap: 0.1rem;
      padding: 0.55rem 0.75rem;
      text-align: left;
    }
    .ejemplo:hover {
      border-color: var(--mat-sys-on-surface);
    }
    .ejemplo .m {
      font-weight: 700;
      font-size: 1.05rem;
    }
    .ejemplo .l {
      color: #0f6b42;
      font-weight: 700;
    }
    .ejemplo small {
      color: var(--mat-sys-on-surface-variant);
    }
    .parametros {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
      gap: 0.5rem 1rem;
    }
    .parametros label {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      font-size: 0.875rem;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      margin-top: 1rem;
    }
    .notas ul {
      margin: 0;
      padding-left: 1.2rem;
      line-height: 1.55;
      font-size: 0.9rem;
    }
  `,
})
export class TarifasPasarelasPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly pesos = pesos;
  protected readonly pct = pct;
  protected readonly leerMonto = leerMonto;
  protected readonly montos = MONTOS;
  protected readonly nombres = NOMBRES;
  protected readonly iconos = ICONOS;
  protected readonly grupos = GRUPOS;
  protected readonly parametros = PARAMETROS;
  protected readonly plataformas: Plataforma[] = ['wompi', 'bold'];

  protected readonly T = signal<TarifasPasarelas | null>(null);
  protected readonly personalizadas = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly monto = signal(355_000);
  protected readonly montoTexto = computed(() => this.monto().toLocaleString('es-CO'));
  protected readonly netoTexto = signal('355.000');
  protected readonly plataforma = signal<Plataforma>('wompi');
  protected readonly idMedio = signal<string | null>(null);
  protected readonly o = signal<OpcionesCalculo>({
    iva: true,
    rf: false,
    ri: false,
    rc: false,
    gmf: false,
  });

  protected readonly edicion = signal<Record<Plataforma, FilaEdicion[]>>({ wompi: [], bold: [] });
  protected impuestos: Record<string, string> = {};

  protected readonly medio = computed(() => {
    const lista = this.T()?.[this.plataforma()] ?? [];
    return lista.find((m) => m.id === this.idMedio()) ?? lista[0] ?? null;
  });
  protected readonly r = computed(() => {
    const T = this.T();
    const m = this.medio();
    return T && m ? calcular(T, this.monto(), m, this.o()) : null;
  });
  protected readonly bruto = computed(() => {
    const T = this.T();
    const m = this.medio();
    return T && m ? cobrarParaRecibir(T, leerMonto(this.netoTexto()), m, this.o()) : 0;
  });
  protected readonly comparativa = computed(() => {
    const T = this.T();
    if (!T) return [];
    return this.plataformas
      .flatMap((p) => T[p].map((m) => ({ p, m, r: calcular(T, this.monto(), m, this.o()) })))
      .sort((a, b) => a.r.cobra - b.r.cobra);
  });
  protected readonly ejemplos = computed(() => {
    const T = this.T();
    const m = this.medio();
    return T && m ? MONTOS.map((M) => calcular(T, M, m, this.o())) : [];
  });

  protected readonly filtrosC = new FiltrosGrilla();
  protected readonly filtrosEdicion: Record<Plataforma, FiltrosGrilla> = {
    wompi: new FiltrosGrilla(),
    bold: new FiltrosGrilla(),
  };
  protected readonly opcionesPosicion: OpcionFiltro[] = [
    { valor: 'Más barato', texto: 'Más barato' },
    { valor: 'Más caro', texto: 'Más caro' },
  ];
  protected readonly opcionesPlataforma: OpcionFiltro[] = (['wompi', 'bold'] as const).map((p) => ({
    valor: NOMBRES[p],
    texto: NOMBRES[p],
  }));
  protected readonly opcionesGrupo: OpcionFiltro[] = GRUPOS.map((g) => ({
    valor: g.valor,
    texto: g.texto,
  }));
  /** Las filas no tienen ventana propia: el doble clic hace lo mismo que el clic. */
  protected readonly sinVentana = (): string | null => null;

  protected readonly comparativaVista = computed<FilaComparativa[]>(() => {
    const lista = this.comparativa();
    const plataforma = this.plataforma();
    const idMedio = this.medio()?.id;
    return lista
      .map((c, i): FilaComparativa => ({
        clave: c.p + c.m.id,
        posicion: i === 0 ? 'Más barato' : i === lista.length - 1 ? 'Más caro' : '',
        p: c.p,
        plataforma: NOMBRES[c.p],
        idMedio: c.m.id,
        medio: c.m.nombre,
        tarifa: this.tarifa(c.m),
        cobra: c.r.cobra,
        pctEf: c.r.pctEf,
        neto: c.r.neto,
        sel: c.p === plataforma && c.m.id === idMedio,
      }))
      .filter((f) => this.filtrosC.cumple(f as unknown as Record<string, unknown>));
  });

  /**
   * Filas editables que cumplen los filtros: son los mismos objetos de `edicion` (lo que se
   * escribe en las casillas queda en ellos y es lo que se guarda).
   */
  protected readonly edicionVista = computed<Record<Plataforma, FilaEdicion[]>>(() => {
    const e = this.edicion();
    const cumple = (p: Plataforma) => (f: FilaEdicion) =>
      this.filtrosEdicion[p].cumple(f as unknown as Record<string, unknown>);
    return { wompi: e.wompi.filter(cumple('wompi')), bold: e.bold.filter(cumple('bold')) };
  });

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.recargar();
  }

  protected async recargar(): Promise<void> {
    try {
      this.poner(await firstValueFrom(this.http.get<Respuesta>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected elegirComparativa(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaComparativa | undefined;
    if (!f) return;
    this.elegirPlataforma(f.p);
    this.idMedio.set(f.idMedio);
  }

  protected marcarComparativa(a: RowDataBoundEventArgs): void {
    if ((a.data as FilaComparativa | undefined)?.sel) a.row?.classList.add('sel');
  }

  protected exportarComparativa(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.comparativaVista().map((f) => ({
        posicion: f.posicion,
        plataforma: f.plataforma,
        medio: f.medio,
        tarifa: f.tarifa,
        cobra: Math.round(f.cobra),
        pctEf: Math.round(f.pctEf * 100) / 100,
        neto: Math.round(f.neto),
      })),
      'pos-tarifas-comparativa',
    );
  }

  protected exportarEdicion(vista: VistaGrilla, p: Plataforma, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.edicionVista()[p].map((f) => ({ ...f })),
      `pos-tarifas-${p}`,
    );
  }

  /** Lo escrito en una casilla queda en la fila (se guarda con "Guardar tarifas"). */
  protected escribir(f: FilaEdicion, campo: CampoEdicion, e: Event): void {
    const valor = (e.target as HTMLInputElement | HTMLSelectElement).value;
    if (campo === 'grupo') f.grupo = valor as MedioPasarela['grupo'];
    else f[campo] = valor;
  }

  /** Enter en un filtro de las grillas editables no envía el formulario. */
  protected evitarEnvio(e: KeyboardEvent): void {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
  }

  /**
   * Teclado en las casillas editables: ↑/↓ y Enter (Mayús+Enter sube) van a la casilla de la misma
   * columna en la fila de arriba o de abajo; ←/→ a la casilla vecina de la fila (en los textos,
   * solo con el cursor en el borde). Ctrl+S guarda.
   */
  protected navegar(e: KeyboardEvent): void {
    // La grilla de Syncfusion usa el teclado para moverse entre sus celdas y se llevaría el foco:
    // dentro de la casilla las teclas son solo de la casilla.
    e.stopPropagation();
    if (this.atajoGuardar(e)) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const actual = e.target as HTMLInputElement | HTMLSelectElement;
    const col = actual.dataset['col'] as CampoEdicion | undefined;
    const grilla = actual.closest('.grilla-edicion');
    if (!col || !grilla) return;
    let destino: HTMLElement | null | undefined = null;
    const vertical = (paso: 1 | -1) => {
      const todas = [...grilla.querySelectorAll<HTMLElement>(`.celda[data-col="${col}"]`)];
      return todas[todas.indexOf(actual) + paso];
    };
    const enFila = (paso: 1 | -1) => {
      const i = COLUMNAS_EDICION.indexOf(col) + paso;
      const otra = COLUMNAS_EDICION[i];
      return otra
        ? actual.closest('tr')?.querySelector<HTMLElement>(`.celda[data-col="${otra}"]`)
        : null;
    };
    const enBorde = (lado: 'inicio' | 'fin') => {
      if (!(actual instanceof HTMLInputElement)) return true;
      const { selectionStart: a, selectionEnd: b, value } = actual;
      if (a === null || a !== b) return false;
      return lado === 'inicio' ? a === 0 : a === value.length;
    };
    switch (e.key) {
      case 'Enter':
        e.preventDefault();
        destino = vertical(e.shiftKey ? -1 : 1);
        break;
      case 'ArrowDown':
        destino = vertical(1);
        break;
      case 'ArrowUp':
        destino = vertical(-1);
        break;
      case 'ArrowRight':
        if (enBorde('fin')) destino = enFila(1);
        break;
      case 'ArrowLeft':
        if (enBorde('inicio')) destino = enFila(-1);
        break;
      default:
        return;
    }
    if (!destino) return;
    e.preventDefault();
    destino.focus();
    if (destino instanceof HTMLInputElement) destino.select();
  }

  /** Ctrl+S (Cmd+S en Mac): guarda las tarifas sin el "Guardar como" del navegador. */
  protected atajoGuardar(e: KeyboardEvent): boolean {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') {
      return false;
    }
    e.preventDefault();
    e.stopPropagation();
    if (!this.ocupado() && this.T()) void this.guardar();
    return true;
  }

  private poner(r: Respuesta): void {
    this.T.set(r.tarifas);
    this.personalizadas.set(r.personalizadas);
    const filas = (l: MedioPasarela[]): FilaEdicion[] =>
      l.map((m) => ({
        nombre: m.nombre,
        grupo: m.grupo,
        pct: String(m.pct),
        fijo: String(m.fijo),
        nota: m.nota ?? '',
      }));
    this.edicion.set({ wompi: filas(r.tarifas.wompi), bold: filas(r.tarifas.bold) });
    this.impuestos = Object.fromEntries(
      PARAMETROS.map((x) => [x.clave, String(r.tarifas[x.clave])]),
    );
  }

  protected tarifa(m: MedioPasarela): string {
    return `${m.pct ? pct(m.pct) : '0 %'}${m.fijo ? ` + ${pesos(m.fijo)}` : ''}`;
  }

  protected ancho(v: number): number {
    const M = this.monto();
    return M > 0 ? Math.max(0, (v / M) * 100) : 0;
  }

  protected anchoComparativa(v: number): number {
    const max = Math.max(...this.comparativa().map((c) => c.r.cobra), 1);
    return (v / max) * 100;
  }

  protected ponerMonto(texto: string): void {
    this.monto.set(leerMonto(texto));
  }

  protected elegirMonto(M: number): void {
    this.monto.set(M);
  }

  protected elegirPlataforma(p: Plataforma): void {
    if (this.plataforma() !== p) {
      this.plataforma.set(p);
      this.idMedio.set(null);
    }
  }

  protected opcion(clave: keyof OpcionesCalculo, valor: boolean): void {
    this.o.update((o) => ({ ...o, [clave]: valor }));
  }

  protected agregar(p: Plataforma): void {
    // Sin filtros, para que la fila nueva se vea; el foco va a su nombre cuando la grilla la pinta.
    this.filtrosEdicion[p].limpiar();
    this.edicion.update((e) => ({
      ...e,
      [p]: [...e[p], { nombre: '', grupo: 'tarjeta', pct: '0', fijo: '0', nota: '' }],
    }));
    setTimeout(() => {
      const nombres = this.elemento.querySelectorAll<HTMLInputElement>(
        `.grilla-edicion[data-plataforma="${p}"] .celda[data-col="nombre"]`,
      );
      nombres[nombres.length - 1]?.focus();
    }, 100);
  }

  protected quitar(p: Plataforma, fila: FilaEdicion): void {
    this.edicion.update((e) => ({ ...e, [p]: e[p].filter((f) => f !== fila) }));
  }

  private async hacer(peticion: () => Promise<Respuesta>, mensaje: string): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.poner(await peticion());
      this.aviso.open(mensaje, 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected guardar(): Promise<void> {
    const cuerpo = { ...this.edicion(), ...this.impuestos };
    return this.hacer(
      () => firstValueFrom(this.http.put<Respuesta>(BASE, cuerpo)),
      'Tarifas guardadas.',
    );
  }

  protected async restaurar(): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Restaurar tarifas de referencia',
      mensaje: '¿Volver a las tarifas de referencia? Se pierden las tarifas personalizadas.',
      aceptar: 'Restaurar',
      peligro: true,
    });
    if (!si) return;
    await this.hacer(
      () => firstValueFrom(this.http.post<Respuesta>(`${BASE}/restaurar`, {})),
      'Se restauraron las tarifas de referencia.',
    );
  }
}
