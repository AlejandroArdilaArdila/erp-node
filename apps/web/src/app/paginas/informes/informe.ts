import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatChipsModule } from '@angular/material/chips';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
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
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { DetalleInformeComponente } from './detalle-informe';
import { ExplicacionMargenComponente } from './explicacion-margen';
import type { ExplicacionMargen } from './explicacion-margen.datos';
import { aLaDerecha, exportable, formatear, negativo } from './formato-informe';
import { type CuerpoPdfInforme, InformesApi, MAX_FILAS_PDF } from './informes-api';
import { condicionesParametros, corto, describirFiltro } from './pdf-informe';
import type {
  ColumnaInforme,
  DefInforme,
  DetalleInforme,
  OpcionConfig,
  OpcionParametro,
  ParametroInforme,
  RespuestaInforme,
  TotalInforme,
} from './informes-def';

type Fila = Record<string, unknown>;
/** Tope de una búsqueda de varios (el de la API). */
const MAX_ELEGIDOS = 500;

/** Valor inicial de un parámetro. */
function inicial(p: ParametroInforme): unknown {
  const d = typeof p.defecto === 'function' ? (p.defecto as () => unknown)() : p.defecto;
  if (d !== undefined) return d;
  return p.tipo === 'varias' || p.varios ? [] : p.tipo === 'siNo' ? false : null;
}

/** Pone `valor` en `obj` siguiendo la ruta con puntos ('caja.usuario'). */
function ponerEn(obj: Record<string, unknown>, ruta: string, valor: unknown): void {
  const partes = ruta.split('.');
  let o = obj;
  for (const p of partes.slice(0, -1)) {
    if (!o[p] || typeof o[p] !== 'object') o[p] = {};
    o = o[p] as Record<string, unknown>;
  }
  o[partes[partes.length - 1] as string] = valor;
}

const vacio = (v: unknown) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * Un informe de /api/web/informes armado desde su definición (`DefInforme`): los parámetros
 * arriba (Consultar con el botón, Enter en un campo o Ctrl+Enter), la grilla del servidor con
 * filtros por columna, orden, vista y exportar (todas las filas filtradas), los totales del pie
 * (de todas las filas filtradas, calculados en el servidor) y, si el informe lo tiene, el detalle
 * de la fila en el panel lateral. Las columnas que dependen de la respuesta (comparativos)
 * rehacen la grilla cuando cambian.
 */
@Component({
  selector: 'erp-informe',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    DetalleInformeComponente,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatChipsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
    ExplicacionMargenComponente,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let d = def();
    <header class="cabecera">
      <div>
        <h2>{{ d.titulo }}</h2>
        <p class="descripcion">{{ d.descripcion }}</p>
        @if (nota(); as n) {
          <p class="nota"><mat-icon>info</mat-icon> {{ n }}</p>
        }
      </div>
      @if (puedeConfigurar()) {
        <button
          mat-stroked-button
          type="button"
          erpAtajo="O"
          erpAtajoEtiqueta="Configuración del costo y el margen (para todos los usuarios)"
          (click)="abrirConfig()"
        >
          <mat-icon>tune</mat-icon> Configuración
        </button>
      }
    </header>

    @if (d.parametros.length) {
      <form
        class="parametros"
        (ngSubmit)="consultar()"
        (keydown.control.enter)="consultar()"
        (keydown.meta.enter)="consultar()"
      >
        @for (p of parametrosVisibles(); track p.clave) {
          @switch (p.tipo) {
            @case ('fecha') {
              <mat-form-field subscriptSizing="dynamic" [style.width.rem]="p.ancho ?? 11">
                <mat-label>{{ p.etiqueta }}</mat-label>
                <input
                  matInput
                  type="date"
                  [name]="p.clave"
                  [required]="!!p.requerido"
                  [ngModel]="valor(p)"
                  (ngModelChange)="poner(p, $event || null)"
                />
                @if (p.ayuda) {
                  <mat-hint>{{ p.ayuda }}</mat-hint>
                }
              </mat-form-field>
            }
            @case ('anio') {
              <mat-form-field subscriptSizing="dynamic" [style.width.rem]="p.ancho ?? 7">
                <mat-label>{{ p.etiqueta }}</mat-label>
                <input
                  matInput
                  type="number"
                  min="2000"
                  max="2100"
                  [name]="p.clave"
                  [ngModel]="valor(p)"
                  (ngModelChange)="poner(p, $event === null || $event === '' ? null : +$event)"
                />
              </mat-form-field>
            }
            @case ('numero') {
              <mat-form-field subscriptSizing="dynamic" [style.width.rem]="p.ancho ?? 8">
                <mat-label>{{ p.etiqueta }}</mat-label>
                <input
                  matInput
                  type="number"
                  [name]="p.clave"
                  [ngModel]="valor(p)"
                  (ngModelChange)="poner(p, $event === null || $event === '' ? null : +$event)"
                />
              </mat-form-field>
            }
            @case ('texto') {
              <mat-form-field subscriptSizing="dynamic" [style.width.rem]="p.ancho ?? 14">
                <mat-label>{{ p.etiqueta }}</mat-label>
                <input
                  matInput
                  [name]="p.clave"
                  [ngModel]="valor(p)"
                  (ngModelChange)="poner(p, $event)"
                />
              </mat-form-field>
            }
            @case ('opcion') {
              <mat-form-field subscriptSizing="dynamic" [style.width.rem]="p.ancho ?? 14">
                <mat-label>{{ p.etiqueta }}</mat-label>
                <mat-select [ngModel]="valor(p)" (ngModelChange)="poner(p, $event)" [name]="p.clave">
                  @if (!p.requerido) {
                    <mat-option [value]="null">—</mat-option>
                  }
                  @for (o of opcionesDe(p); track o.valor) {
                    <mat-option [value]="o.valor">{{ o.texto }}</mat-option>
                  }
                </mat-select>
                @if (p.ayuda) {
                  <mat-hint>{{ p.ayuda }}</mat-hint>
                }
              </mat-form-field>
            }
            @case ('varias') {
              <mat-form-field subscriptSizing="dynamic" [style.width.rem]="p.ancho ?? 16">
                <mat-label>{{ p.etiqueta }}</mat-label>
                <mat-select
                  multiple
                  [ngModel]="valor(p)"
                  (ngModelChange)="poner(p, $event)"
                  [name]="p.clave"
                  [placeholder]="'Todos'"
                >
                  @for (o of opcionesDe(p); track o.valor) {
                    <mat-option [value]="o.valor">{{ o.texto }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
            }
            @case ('busqueda') {
              @if (p.varios) {
                <mat-form-field subscriptSizing="dynamic" [style.width.rem]="p.ancho ?? 24">
                  <mat-label>{{ p.etiqueta }}</mat-label>
                  <mat-chip-grid #chips [attr.aria-label]="p.etiqueta + ' elegidos'">
                    @for (o of elegidos()[p.clave] ?? []; track o.valor) {
                      <mat-chip-row (removed)="quitar(p, o)">
                        {{ o.texto }}
                        <button matChipRemove [attr.aria-label]="'Quitar ' + o.texto">
                          <mat-icon>cancel</mat-icon>
                        </button>
                      </mat-chip-row>
                    }
                    <input
                      #entradaVarios
                      [name]="p.clave"
                      [ngModel]="textoBusqueda()[p.clave] ?? ''"
                      (ngModelChange)="buscar(p, $event)"
                      [matChipInputFor]="chips"
                      [matAutocomplete]="autoVarios"
                      [placeholder]="(elegidos()[p.clave] ?? []).length ? '' : 'Todos · escriba para buscar…'"
                      autocomplete="off"
                    />
                  </mat-chip-grid>
                  <mat-autocomplete
                    #autoVarios="matAutocomplete"
                    (optionSelected)="agregar(p, $event.option.value, entradaVarios); $event.option.deselect()"
                  >
                    @for (o of candidatos()[p.clave] ?? []; track o.valor) {
                      <mat-option [value]="o" [disabled]="yaElegido(p, o)">{{ o.texto }}</mat-option>
                    }
                  </mat-autocomplete>
                </mat-form-field>
              } @else {
              <mat-form-field subscriptSizing="dynamic" [style.width.rem]="p.ancho ?? 18">
                <mat-label>{{ p.etiqueta }}</mat-label>
                <input
                  matInput
                  [name]="p.clave"
                  [ngModel]="textoBusqueda()[p.clave] ?? ''"
                  (ngModelChange)="buscar(p, $event)"
                  [matAutocomplete]="auto"
                  placeholder="Escriba para buscar…"
                  autocomplete="off"
                />
                @if (valor(p) !== null) {
                  <button
                    matSuffix
                    mat-icon-button
                    type="button"
                    [attr.aria-label]="'Quitar ' + p.etiqueta"
                    (click)="elegir(p, null)"
                  >
                    <mat-icon>close</mat-icon>
                  </button>
                }
                <mat-autocomplete
                  #auto="matAutocomplete"
                  (optionSelected)="elegir(p, $event.option.value)"
                >
                  @for (o of candidatos()[p.clave] ?? []; track o.valor) {
                    <mat-option [value]="o">{{ o.texto }}</mat-option>
                  }
                </mat-autocomplete>
              </mat-form-field>
              }
            }
            @case ('siNo') {
              <mat-checkbox
                [name]="p.clave"
                [ngModel]="!!valor(p)"
                (ngModelChange)="poner(p, $event)"
                >{{ p.etiqueta }}</mat-checkbox
              >
            }
          }
        }
        <button
          mat-flat-button
          type="submit"
          erpAtajo="K"
          erpAtajoEtiqueta="Consultar con estos parámetros (Ctrl+Enter)"
          [disabled]="c.cargando() || !!faltante()"
          [matTooltip]="faltante() ?? ''"
        >
          <mat-icon>search</mat-icon> Consultar
        </button>
        @if (cambiados()) {
          <span class="pendiente">Parámetros sin aplicar</span>
        }
      </form>
    }

    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <!-- Sin columnas todavía (dependen de la respuesta): la grilla espera la primera consulta. -->
      @if (columnas().length === 0) {
        <p class="tenue">{{ c.cargando() ? 'Consultando…' : 'Pulse Consultar para ver el informe.' }}</p>
      }
      @for (g of columnas().length ? [claveGrilla()] : []; track g) {
        <ejs-grid
          #grilla
          [erpVistaGrilla]="'informe-' + d.clave"
          #vista="vistaGrilla"
          [dataSource]="c.datos()"
          locale="es"
          height="100%"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: d.pagina ?? 100, pageSizes: [50, 100, 200, 500] }"
          [allowSorting]="true"
          [allowMultiSorting]="false"
          [sortSettings]="ordenInicial()"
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
          [urlFila]="urlFila"
          (clicFila)="clic($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="c.filtros.filtros().size"
              [exportable]="true"
              [ocupado]="c.exportando()"
              (excel)="exportar('excel')"
              (csv)="exportar('csv')"
              [conPdf]="true"
              (pdf)="exportarPdf()"
              (recargar)="c.cargar()"
              (quitarFiltros)="c.filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            @for (col of columnas(); track col.campo) {
              <e-column
                [field]="col.campo"
                [headerText]="col.titulo"
                [width]="col.ancho ?? ancho(col)"
                [visible]="col.visible !== false"
                [textAlign]="derecha(col) ? 'Right' : 'Left'"
                [allowSorting]="!!col.ordenable"
                [allowFiltering]="!!col.filtro"
                [clipMode]="'EllipsisWithTooltip'"
              >
                <ng-template #template let-fila>
                  @if (d.explicar?.campo === col.campo) {
                    <button
                      type="button"
                      class="explicar"
                      aria-label="¿Cómo se calculó?"
                      title="¿Cómo se calculó? Clic para ver el detalle"
                      (click)="explicar(fila, $event)"
                    >
                      <mat-icon>info</mat-icon>
                    </button>
                  }
                  <span
                    [class.negativo]="esNegativo(col, fila[col.campo])"
                    [class.enlace]="col.enlace && !!d.detalle"
                    >{{ texto(col, fila[col.campo]) }}</span
                  >
                </ng-template>
                <ng-template #filterTemplate>
                  @if (col.filtro) {
                    <erp-filtro-columna
                      [campo]="col.campo"
                      [tipo]="col.filtro"
                      [filtros]="c.filtros"
                      [opciones]="col.opciones ?? []"
                    />
                  }
                </ng-template>
              </e-column>
            }
          </e-columns>
        </ejs-grid>
      }
    </div>

    @if (totalesVista().length) {
      <div class="totales" aria-label="Totales de todas las filas filtradas">
        <span class="rotulo">Totales{{ c.filtros.filtros().size ? ' (filtrado)' : '' }}</span>
        @for (t of totalesVista(); track t.campo) {
          <span class="total">
            {{ t.titulo }}
            <strong [class.negativo]="esNegativo(t, t.valor)">{{ texto(t, t.valor) }}</strong>
          </span>
        }
      </div>
    }

    @if (configAbierta()) {
      <erp-panel-lateral titulo="Configuración" [subtitulo]="d.titulo" (cerrar)="cerrarConfig()">
        <form class="formulario" (ngSubmit)="guardarConfig()" (keydown.control.s)="atajoGuardar($event)">
          <p class="tenue">Aplica para todos los usuarios del informe.</p>
          @if (errorConfig(); as e) {
            <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
          }
          @if (datosConfig(); as datos) {
            @for (campo of d.configuracion?.campos ?? []; track campo.clave; let i = $index) {
              @let opciones = campo.opciones(datos);
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>{{ campo.etiqueta }}</mat-label>
                <mat-select
                  [name]="campo.clave"
                  [attr.data-primero]="i === 0 ? '' : null"
                  [ngModel]="valoresConfig()[campo.clave]"
                  (ngModelChange)="ponerConfig(campo.clave, $event)"
                >
                  @for (o of opciones; track o.valor) {
                    <mat-option [value]="o.valor">{{ o.texto }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              @if (descripcionConfig(opciones, campo.clave); as texto) {
                <p class="ayuda-config">{{ texto }}</p>
              }
            }
            <div class="acciones">
              <span class="espacio"></span>
              <button mat-button type="button" (click)="cerrarConfig()">Cancelar</button>
              <button mat-flat-button type="submit" erpAtajo="G" [disabled]="guardandoConfig()">
                <mat-icon>save</mat-icon> Guardar
              </button>
            </div>
            <p class="teclas">G o Ctrl+S guardar · Esc cerrar</p>
          } @else if (!errorConfig()) {
            <p class="tenue">Cargando…</p>
          }
        </form>
      </erp-panel-lateral>
    }

    @if (detalleAbierto()) {
      <erp-panel-lateral
        [titulo]="detalle()?.titulo ?? 'Detalle'"
        [subtitulo]="detalle()?.subtitulo ?? d.titulo"
        (cerrar)="cerrarDetalle()"
      >
        @if (errorDetalle(); as e) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
        }
        @if (d.explicar && filaDetalle(); as f) {
          <div class="acciones-detalle">
            <button
              mat-stroked-button
              type="button"
              erpAtajo="M"
              erpAtajoEtiqueta="¿Cómo se calculó? (margen de la fila)"
              (click)="explicar(f)"
            >
              <mat-icon>info</mat-icon> ¿Cómo se calculó?
            </button>
          </div>
        }
        @if (detalle(); as det) {
          <erp-detalle-informe [detalle]="det" [clave]="d.clave" />
        } @else if (!errorDetalle()) {
          <p class="tenue">Cargando…</p>
        }
      </erp-panel-lateral>
    }

    @if (explicacionAbierta()) {
      <erp-panel-lateral
        titulo="¿Cómo se calculó?"
        [subtitulo]="d.titulo"
        (cerrar)="cerrarExplicacion()"
      >
        @if (errorExplicacion(); as e) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
        }
        @if (explicacion(); as ex) {
          <erp-explicacion-margen [explicacion]="ex" [clave]="d.clave" />
        } @else if (!errorExplicacion()) {
          <p class="tenue">Calculando…</p>
        }
      </erp-panel-lateral>
    }
  `,
  styles: `
    .explicar {
      border: 0;
      background: none;
      padding: 0;
      margin-right: 0.3rem;
      cursor: pointer;
      color: var(--erp-info);
      vertical-align: middle;
      line-height: 0;
    }
    .explicar mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .explicar:hover,
    .explicar:focus-visible {
      color: var(--mat-sys-primary);
    }
    .acciones-detalle {
      display: flex;
      justify-content: flex-end;
      margin-bottom: 0.5rem;
    }
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      height: 100%;
      min-height: 0;
    }
    .cabecera {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 1rem;
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .ayuda-config {
      margin: -0.2rem 0 0.4rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .acciones {
      display: flex;
      gap: 0.5rem;
      align-items: center;
    }
    .espacio {
      flex: 1;
    }
    .teclas {
      margin: 0;
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .cabecera h2 {
      margin: 0;
      font-size: 1.2rem;
    }
    .descripcion {
      margin: 0.15rem 0 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
    }
    .nota {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      margin: 0.35rem 0 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .nota mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    .parametros {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 0.75rem;
      flex: none;
    }
    .pendiente {
      font-size: 0.8rem;
      color: #7a4a00;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.6rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 16rem;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .negativo {
      color: var(--mat-sys-error);
    }
    .enlace {
      color: var(--mat-sys-primary);
      text-decoration: underline;
      cursor: pointer;
    }
    .totales {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 0.3rem 1.5rem;
      padding: 0.5rem 0.75rem;
      background: var(--mat-sys-surface-container-high);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      flex: none;
    }
    .totales .rotulo {
      margin-right: auto;
      font-weight: 600;
    }
    .total {
      color: var(--mat-sys-on-surface-variant);
    }
    .total strong {
      margin-left: 0.35rem;
      color: var(--mat-sys-on-surface);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class InformeComponente {
  private readonly api = inject(InformesApi);
  private readonly sesion = inject(SesionService);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);
  readonly def = input.required<DefInforme>();

  /** Lo escrito en los parámetros. */
  protected readonly valores = signal<Record<string, unknown>>({});
  /** Los parámetros con que se consultó (los de la grilla visible). */
  private readonly aplicados = signal<Record<string, unknown>>({});
  protected readonly opciones = signal<Record<string, OpcionParametro[]>>({});
  protected readonly textoBusqueda = signal<Record<string, string>>({});
  protected readonly candidatos = signal<Record<string, OpcionParametro[]>>({});
  /** Lo elegido en las búsquedas de varios (los chips, con su texto). */
  protected readonly elegidos = signal<Record<string, OpcionParametro[]>>({});
  protected readonly nota = signal<string | null>(null);
  private readonly respuesta = signal<RespuestaInforme | null>(null);
  protected readonly detalleAbierto = signal(false);
  protected readonly configAbierta = signal(false);
  /** Lo que devolvió el GET de la configuración (valores actuales y opciones). */
  protected readonly datosConfig = signal<Record<string, unknown> | null>(null);
  protected readonly valoresConfig = signal<Record<string, string>>({});
  protected readonly errorConfig = signal<string | null>(null);
  protected readonly guardandoConfig = signal(false);
  protected readonly puedeConfigurar = computed(() => {
    const c = this.def().configuracion;
    return !!c && this.sesion.tiene(c.permiso);
  });
  protected readonly detalle = signal<DetalleInforme | null>(null);
  /** La fila del detalle abierto (para su "¿Cómo se calculó?"). */
  protected readonly filaDetalle = signal<Fila | null>(null);
  protected readonly explicacionAbierta = signal(false);
  protected readonly explicacion = signal<ExplicacionMargen | null>(null);
  protected readonly errorExplicacion = signal<string | null>(null);
  protected readonly errorDetalle = signal<string | null>(null);
  private esperaBusqueda: ReturnType<typeof setTimeout> | undefined;
  private consultado = false;

  /** Campos por los que ordena el servidor (se llena al abrir cada informe; mismo arreglo). */
  private readonly ordenables: string[] = [];
  protected readonly c = new CargadorGrilla<Fila, Fila>(
    async (q) => {
      const d = this.def();
      const parametros = this.parametrosEnvio();
      const crudo = await this.api.consultar(d.consulta, q, parametros);
      const r = d.aRespuesta ? d.aRespuesta(crudo, parametros ?? {}) : crudo;
      this.respuesta.set(r);
      this.actualizarOrdenables();
      return r;
    },
    (f) => f,
    this.ordenables,
  );

  protected readonly parametrosVisibles = computed(() => {
    const v = this.valores();
    const o = this.opciones();
    return this.def().parametros.filter((p) => this.visible(p, v, o));
  });

  /** Columnas fijas y las que dependen de la última respuesta. */
  protected readonly columnas = computed<ColumnaInforme[]>(() => {
    const d = this.def();
    const r = this.respuesta();
    return [...d.columnas, ...(r && d.columnasDe ? d.columnasDe(r, this.aplicados()) : [])];
  });
  /** Cambia cuando cambian las columnas: la grilla se rehace. */
  protected readonly claveGrilla = computed(
    () => `${this.def().clave}|${this.columnas().map((c) => `${c.campo}:${c.titulo}`).join(',')}`,
  );
  /** ¿Ya está la columna del orden inicial? (las que dependen de la respuesta llegan después). */
  private readonly hayColumnaOrden = computed(() => {
    const o = this.def().orden;
    return !!o && this.columnas().some((c) => c.campo === o.campo);
  });
  /**
   * Orden inicial de la grilla. Depende solo de la definición y de `hayColumnaOrden` (un booleano):
   * si cambiara con cada respuesta, la grilla volvería a ordenar y a consultar sin fin.
   */
  protected readonly ordenInicial = computed(() => {
    const o = this.def().orden;
    return o && this.hayColumnaOrden()
      ? { columns: [{ field: o.campo, direction: o.descendente ? 'Descending' : 'Ascending' }] }
      : {};
  });

  protected readonly totalesVista = computed(() => {
    const d = this.def();
    const r = this.respuesta();
    if (!r) return [];
    const defs: TotalInforme[] = [...(d.totales ?? []), ...(d.totalesDe ? d.totalesDe(r) : [])];
    const t = (r.totales ?? {}) as Record<string, unknown>;
    return defs
      .filter((x) => x.campo in t)
      .map((x) => ({ ...x, valor: t[x.campo] }));
  });

  /** Primer parámetro requerido vacío (deshabilita Consultar). */
  protected readonly faltante = computed(() => {
    const v = this.valores();
    const p = this.parametrosVisibles().find((x) => x.requerido && vacio(v[x.clave]));
    return p ? `Falta: ${p.etiqueta}` : null;
  });
  protected readonly cambiados = computed(
    () => JSON.stringify(this.valores()) !== JSON.stringify(this.aplicados()) && this.consultado,
  );

  constructor() {
    inject(Syncfusion).preparar();
    // Informe nuevo: parámetros iniciales, opciones, nota y primera consulta.
    effect(() => {
      const d = this.def();
      untracked(() => void this.abrir(d));
    });
    // Filtros de columna: desde la primera página.
    let primera = true;
    effect(() => {
      this.c.filtros.filtros();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => {
        if (this.consultado) this.c.volverAPrimeraPagina(this.grilla());
      });
    });
  }

  private async abrir(d: DefInforme): Promise<void> {
    const v: Record<string, unknown> = {};
    for (const p of d.parametros) v[p.clave] = inicial(p);
    this.valores.set(v);
    this.aplicados.set({ ...v });
    this.respuesta.set(null);
    this.c.filtros.limpiar();
    this.c.datos.set({ result: [], count: 0 });
    this.c.error.set(null);
    this.opciones.set({});
    this.textoBusqueda.set({});
    this.candidatos.set({});
    this.elegidos.set({});
    this.nota.set(null);
    this.cerrarDetalle();
    this.cerrarConfig();
    this.consultado = false;
    // Ordenables del servidor para este informe.
    this.actualizarOrdenables();
    this.c.ultimoEstado = {
      skip: 0,
      take: d.pagina ?? 100,
      sorted: d.orden
        ? [{ name: d.orden.campo, direction: d.orden.descendente ? 'descending' : 'ascending' }]
        : undefined,
    };
    await Promise.all([
      ...d.parametros
        .filter((p) => p.cargar)
        .map(async (p) => {
          try {
            const o = await p.cargar!(this.api);
            if (this.def() === d) this.opciones.update((x) => ({ ...x, [p.clave]: o }));
          } catch (e) {
            this.c.error.set(mensajeDeError(e));
          }
        }),
      this.cargarNota(d),
    ]);
    if (this.def() === d && !this.faltante()) await this.consultar();
  }

  private visible(
    p: ParametroInforme,
    v: Record<string, unknown>,
    o: Record<string, OpcionParametro[]>,
  ): boolean {
    if (p.visibleSi && !p.visibleSi(v)) return false;
    return !p.ocultarSinOpciones || (o[p.clave]?.length ?? 0) > 0;
  }

  /** Fijas y dinámicas: las del servidor que ordenan (mismo arreglo que usa el cargador). */
  private actualizarOrdenables(): void {
    const campos = this.columnas()
      .filter((c) => c.ordenable)
      .map((c) => c.campo);
    this.ordenables.splice(0, this.ordenables.length, ...campos);
  }

  protected valor(p: ParametroInforme): unknown {
    return this.valores()[p.clave] ?? null;
  }

  protected poner(p: ParametroInforme, v: unknown): void {
    this.valores.update((x) => ({ ...x, [p.clave]: v }));
  }

  protected opcionesDe(p: ParametroInforme): OpcionParametro[] {
    return p.opciones ?? this.opciones()[p.clave] ?? [];
  }

  protected buscar(p: ParametroInforme, texto: string | OpcionParametro): void {
    if (typeof texto !== 'string') return;
    this.textoBusqueda.update((x) => ({ ...x, [p.clave]: texto }));
    if (!p.varios && this.valores()[p.clave] !== null) this.poner(p, null);
    clearTimeout(this.esperaBusqueda);
    const q = texto.trim();
    if (q.length < 2 || !p.buscar) {
      this.candidatos.update((x) => ({ ...x, [p.clave]: [] }));
      return;
    }
    this.esperaBusqueda = setTimeout(async () => {
      try {
        const r = await p.buscar!(this.api, q);
        if ((this.textoBusqueda()[p.clave] ?? '').trim() === q)
          this.candidatos.update((x) => ({ ...x, [p.clave]: r }));
      } catch (e) {
        this.c.error.set(mensajeDeError(e));
      }
    }, 250);
  }

  protected elegir(p: ParametroInforme, o: OpcionParametro | null): void {
    this.poner(p, o ? o.valor : null);
    this.textoBusqueda.update((x) => ({ ...x, [p.clave]: o ? o.texto : '' }));
    this.candidatos.update((x) => ({ ...x, [p.clave]: [] }));
  }

  /** Agrega un elegido a una búsqueda de varios (sin repetir; la API admite hasta 500). */
  protected agregar(p: ParametroInforme, o: OpcionParametro, entrada?: HTMLInputElement): void {
    const lista = this.elegidos()[p.clave] ?? [];
    if (!this.yaElegido(p, o) && lista.length < MAX_ELEGIDOS) {
      this.ponerElegidos(p, [...lista, o]);
    }
    // El autocompletar deja escrito lo elegido: se borra para buscar el siguiente.
    if (entrada) entrada.value = '';
    this.textoBusqueda.update((x) => ({ ...x, [p.clave]: '' }));
    this.candidatos.update((x) => ({ ...x, [p.clave]: [] }));
  }

  protected quitar(p: ParametroInforme, o: OpcionParametro): void {
    this.ponerElegidos(
      p,
      (this.elegidos()[p.clave] ?? []).filter((x) => x.valor !== o.valor),
    );
  }

  protected yaElegido(p: ParametroInforme, o: OpcionParametro): boolean {
    return (this.elegidos()[p.clave] ?? []).some((x) => x.valor === o.valor);
  }

  private ponerElegidos(p: ParametroInforme, lista: OpcionParametro[]): void {
    this.elegidos.update((x) => ({ ...x, [p.clave]: lista }));
    this.poner(
      p,
      lista.map((o) => o.valor),
    );
  }

  /** Texto de las búsquedas para el PDF: la elegida, o las elegidas separadas por coma. */
  private textosBusqueda(): Record<string, string> {
    // Los de la consulta aplicada (los chips pueden haber cambiado después de consultar).
    const aplicados = this.aplicados();
    const varios = Object.entries(this.elegidos()).map(([k, l]) => {
      const ids = Array.isArray(aplicados[k]) ? (aplicados[k] as unknown[]) : [];
      return [k, ids.map((id) => l.find((o) => o.valor === id)?.texto ?? String(id)).join(', ')];
    });
    return { ...this.textoBusqueda(), ...Object.fromEntries(varios) };
  }

  /** Los parámetros aplicados, en la forma que espera el servidor (rutas con punto anidadas). */
  private parametrosEnvio(): Record<string, unknown> | null {
    const d = this.def();
    if (!d.parametros.length) return null;
    const v = this.aplicados();
    const o = this.opciones();
    const salida: Record<string, unknown> = {};
    for (const p of d.parametros) {
      if (!this.visible(p, v, o)) continue;
      const x = v[p.clave];
      if (vacio(x) && !(p.tipo === 'varias' && Array.isArray(x))) {
        if (p.nuloExplicito) ponerEn(salida, p.clave, null);
        continue;
      }
      ponerEn(salida, p.clave, x);
    }
    return salida;
  }

  protected async consultar(): Promise<void> {
    if (this.faltante()) return;
    this.aplicados.set({ ...this.valores() });
    this.consultado = true;
    const g = this.grilla();
    const pagina = this.def().pagina ?? 100;
    if (g && g.pageSettings.currentPage !== 1) g.goToPage(1);
    else await this.c.cargar({ ...this.c.ultimoEstado, skip: 0, take: this.c.ultimoEstado.take ?? pagina });
  }

  protected ancho(col: ColumnaInforme): number {
    switch (col.tipo) {
      case 'texto':
        return 200;
      case 'fecha':
        return 115;
      case 'siNo':
        return 80;
      case 'entero':
        return 100;
      default:
        return 140;
    }
  }

  protected derecha(col: ColumnaInforme): boolean {
    return aLaDerecha(col.tipo);
  }

  protected texto(col: { tipo: ColumnaInforme['tipo'] }, v: unknown): string {
    return formatear(col.tipo, v);
  }

  protected esNegativo(col: { tipo: ColumnaInforme['tipo'] }, v: unknown): boolean {
    return negativo(col.tipo, v);
  }

  protected readonly urlFila = (f: Fila): string | null => this.def().url?.(f) ?? null;

  protected clic(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    const d = this.def();
    if (!f) return;
    // Sin detalle propio, la fila abre su "¿Cómo se calculó?" (así también llega el teclado: Enter).
    if (!d.detalle) {
      if (d.explicar) this.explicar(f);
      return;
    }
    this.cerrarExplicacion();
    this.detalle.set(null);
    this.errorDetalle.set(null);
    this.filaDetalle.set(f);
    this.detalleAbierto.set(true);
    const parametros = this.parametrosEnvio() ?? {};
    d.detalle(this.api, f, parametros, this.c.filtros.aApi())
      .then((r) => this.def() === d && this.detalle.set(r))
      .catch((err) => this.errorDetalle.set(mensajeDeError(err)));
  }

  protected cerrarDetalle(): void {
    this.detalleAbierto.set(false);
    this.detalle.set(null);
    this.errorDetalle.set(null);
    this.filaDetalle.set(null);
  }

  /**
   * "¿Cómo se calculó?" de una fila con los parámetros de la grilla visible. Reemplaza al panel de
   * detalle (un panel a la vez); el clic en el ícono no abre además el detalle de la fila.
   */
  protected explicar(fila: Fila, e?: Event): void {
    e?.stopPropagation();
    const d = this.def();
    if (!d.explicar) return;
    this.cerrarDetalle();
    this.explicacion.set(null);
    this.errorExplicacion.set(null);
    this.explicacionAbierta.set(true);
    d.explicar
      .pedir(this.api, fila, this.parametrosEnvio() ?? {})
      .then((r) => this.def() === d && this.explicacion.set(r))
      .catch((err) => this.errorExplicacion.set(mensajeDeError(err)));
  }

  protected cerrarExplicacion(): void {
    this.explicacionAbierta.set(false);
    this.explicacion.set(null);
    this.errorExplicacion.set(null);
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    const cols = this.columnas();
    return this.c.exportar(this.vista(), formato, `informe-${this.def().clave}`, (f) =>
      Object.fromEntries(cols.map((c) => [c.campo, exportable(c.tipo, f[c.campo])])),
    );
  }

  /**
   * PDF de lo que se ve: columnas visibles en el orden de la vista, filas filtradas y ordenadas
   * (hasta MAX_FILAS_PDF), valores formateados, totales y, arriba, parámetros y filtros aplicados.
   * La pestaña se abre antes de esperar al servidor para que el navegador no la bloquee.
   */
  protected async exportarPdf(): Promise<void> {
    if (this.c.exportando()) return;
    const d = this.def();
    const porCampo = new Map(this.columnas().map((c) => [c.campo, c]));
    const visibles = this.grilla()?.getVisibleColumns() ?? [];
    const cols = (
      visibles.length
        ? visibles.map((v) => {
            const c = porCampo.get(v.field);
            return c ? { c, ancho: Number.parseFloat(String(v.width)) || this.ancho(c) } : null;
          })
        : this.columnas()
            .filter((c) => c.visible !== false)
            .map((c) => ({ c, ancho: c.ancho ?? this.ancho(c) }))
    ).filter((x): x is { c: ColumnaInforme; ancho: number } => !!x);
    if (!cols.length) return;
    const ventana = window.open('', '_blank');
    this.c.exportando.set(true);
    this.c.error.set(null);
    try {
      const { filas, total } = await this.c.todasLasFilas(MAX_FILAS_PDF);
      const v = this.aplicados();
      const o = this.opciones();
      const parametros = d.parametros.filter((p) => this.visible(p, v, o));
      const filtros = [...this.c.filtros.filtros()].flatMap(([campo, f]) => {
        const c = porCampo.get(campo);
        return c ? [describirFiltro(c, f, c.opciones)] : [];
      });
      const nota = this.nota();
      const cuerpo: CuerpoPdfInforme = {
        nombre: `informe-${d.clave}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 60),
        titulo: d.titulo,
        ...(d.descripcion ? { subtitulo: corto(d.descripcion, 400) } : {}),
        condiciones: [
          ...condicionesParametros(
            parametros,
            v,
            (p) => this.opcionesDe(p),
            this.textosBusqueda(),
          ),
          ...filtros,
          ...(nota ? [nota] : []),
        ]
          .slice(0, 40)
          .map((x) => corto(x, 300)),
        columnas: cols.map(({ c, ancho }) => ({
          titulo: corto(c.titulo, 120),
          alinea: aLaDerecha(c.tipo) ? 'derecha' : c.tipo === 'siNo' ? 'centro' : 'izquierda',
          ancho: Math.min(2000, Math.max(20, ancho)),
        })),
        filas: filas.map((f) => cols.map(({ c }) => corto(formatear(c.tipo, f[c.campo]), 500))),
        totales: this.totalesVista().map((t) => ({
          titulo: corto(t.titulo, 120),
          valor: corto(formatear(t.tipo, t.valor), 120),
        })),
        totalFilas: total,
      };
      const blob = await this.api.pdf(cuerpo);
      const url = URL.createObjectURL(blob);
      if (ventana) ventana.location.href = url;
      else window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      ventana?.close();
      this.c.error.set(mensajeDeError(e));
    } finally {
      this.c.exportando.set(false);
    }
  }

  /** Nota del informe (la configuración del costo): al abrirlo y después de cambiarla. */
  private async cargarNota(d: DefInforme): Promise<void> {
    if (!d.nota) return;
    try {
      const n = await d.nota(this.api);
      if (this.def() === d) this.nota.set(n);
    } catch {
      /* Sin nota. */
    }
  }

  protected async abrirConfig(): Promise<void> {
    const c = this.def().configuracion;
    if (!c) return;
    this.datosConfig.set(null);
    this.errorConfig.set(null);
    this.configAbierta.set(true);
    try {
      const datos = await this.api.get<Record<string, unknown>>(c.ruta);
      this.valoresConfig.set(
        Object.fromEntries(c.campos.map((k) => [k.clave, String(datos[k.clave] ?? '')])),
      );
      this.datosConfig.set(datos);
      setTimeout(() =>
        document.querySelector<HTMLElement>('erp-panel-lateral [data-primero]')?.focus(),
      );
    } catch (e) {
      this.errorConfig.set(mensajeDeError(e));
    }
  }

  protected cerrarConfig(): void {
    this.configAbierta.set(false);
    this.datosConfig.set(null);
    this.errorConfig.set(null);
  }

  protected ponerConfig(clave: string, valor: string): void {
    this.valoresConfig.update((v) => ({ ...v, [clave]: valor }));
  }

  protected descripcionConfig(opciones: OpcionConfig[], clave: string): string | null {
    const v = this.valoresConfig()[clave];
    return opciones.find((o) => o.valor === v)?.descripcion ?? null;
  }

  protected atajoGuardar(ev: Event): void {
    ev.preventDefault();
    void this.guardarConfig();
  }

  /** Guarda la configuración, recarga la nota y vuelve a consultar con el costo nuevo. */
  protected async guardarConfig(): Promise<void> {
    const d = this.def();
    const c = d.configuracion;
    if (!c || this.guardandoConfig()) return;
    this.guardandoConfig.set(true);
    this.errorConfig.set(null);
    try {
      await this.api.post(c.ruta, this.valoresConfig());
      this.cerrarConfig();
      await this.cargarNota(d);
      if (this.consultado && this.def() === d) await this.c.cargar(this.c.ultimoEstado);
    } catch (e) {
      this.errorConfig.set(mensajeDeError(e));
    } finally {
      this.guardandoConfig.set(false);
    }
  }
}
