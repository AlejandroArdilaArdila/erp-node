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
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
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
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  ACCIONES_HISTORIAL,
  type CatalogosPlantilla,
  type HistorialPlantilla,
  type LineaPlantilla,
  ORDENABLES_PLANTILLA,
  type Plantilla,
  type PlantillaFila,
  PlantillasApi,
} from './plantillas-api';
import { filtrarLineas } from './plantillas-lineas';
import { TributariaApi } from './tributaria-api';

/** Línea en edición: id null = nueva (una por cada tipo de contribuyente elegido). */
interface FormLinea {
  id: number | null;
  tipoDocumento: string;
  tiposContribuyente: string[];
  cuenta: string;
  naturaleza: 'D' | 'C' | '';
  idGrupo: string;
}

/** Qué muestra el panel. */
type Panel =
  | { modo: 'nueva' }
  | { modo: 'plantilla'; id: number }
  | { modo: 'historial'; id: number | null; ref: string | null };

const NATURALEZA = { D: 'Débito', C: 'Crédito' } as const;

/** Línea en la grilla del panel: los textos de cada columna (para ordenar, filtrar y exportar). */
type LineaGrilla = LineaPlantilla & {
  tipoDocumentoTexto: string;
  tipoContribuyenteTexto: string;
  cuentaTexto: string;
  grupoTexto: string;
  naturalezaTexto: string;
};

/** Validación hecha en el navegador: su texto se muestra tal cual. */
class Aviso extends Error {}

/**
 * Plantillas contables (reemplaza plantillas_conf.php y plantillas_form.php): listado del servidor;
 * clic o Enter en una plantilla → panel con su referencia y sus líneas (cuentas por tipo de
 * documento y tipo de contribuyente). Atajos: N nueva, H historial. En el panel: A agregar línea,
 * B buscar, la grilla de las líneas (G ir a ella, ↑/↓ y Enter en las líneas, F filtrar), C clonar
 * (por eso Columnas de la barra de esa grilla queda sin letra), E eliminar, H historial; en el
 * formulario de línea G o Ctrl+S guardar, D débito, R crédito y Q quitar; Esc cierra.
 */
@Component({
  selector: 'erp-plantillas-contables',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="barra">
      <span class="ayuda">Clic o Enter en una plantilla para ver y editar sus cuentas.</span>
      <span class="espacio"></span>
      <button mat-stroked-button erpAtajo="H" (click)="verHistorial(null, null)">
        <mat-icon>history</mat-icon> Historial
      </button>
      @if (puedeEscribir()) {
        <button mat-flat-button erpAtajo="N" (click)="nueva()">
          <mat-icon>add</mat-icon> Nueva plantilla
        </button>
      }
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
        erpVistaGrilla="plantillas-contables"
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
          <e-column field="ref" headerText="Referencia" width="320">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="cuentas" headerText="Cuentas" width="110" textAlign="Right">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cuentas" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="productos" headerText="Productos" width="120" textAlign="Right">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="productos" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaCreacion" headerText="Creada" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaCreacion" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="creador" headerText="Creador" width="180">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="creador" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaModificacion" headerText="Modificada" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaModificacion" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="modificador" headerText="Modificador" width="180">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="modificador" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (panel(); as pn) {
      <erp-panel-lateral
        [titulo]="tituloPanel()"
        [subtitulo]="pn.modo === 'historial' ? 'Historial de plantillas' : 'Plantilla contable'"
        (cerrar)="cerrarPanel()"
      >
        @if (errorPanel(); as m) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ m }}</div>
        }
        @switch (pn.modo) {
          @case ('nueva') {
            <form class="formulario" (ngSubmit)="crear()">
              <mat-form-field>
                <mat-label>Referencia</mat-label>
                <input
                  matInput
                  name="ref"
                  required
                  maxlength="128"
                  data-primero
                  [(ngModel)]="ref"
                />
                <mat-hint>Nombre único de la plantilla, p. ej. «Gravados 19 %».</mat-hint>
              </mat-form-field>
              <div class="acciones">
                <span class="espacio"></span>
                <button mat-button type="button" (click)="cerrarPanel()">Cancelar</button>
                <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado()">
                  <mat-icon>save</mat-icon> Crear
                </button>
              </div>
            </form>
          }
          @case ('historial') {
            <div class="historial">
              @for (h of historial(); track h.id) {
                <article>
                  <header>
                    <strong>{{ accion(h.accion) }}</strong>
                    @if (pn.id === null && h.referencia) {
                      · {{ h.referencia }}
                    }
                    <span class="espacio"></span>
                    <span class="tenue">{{ h.fecha }} · {{ h.usuario ?? '—' }}</span>
                  </header>
                  <p>{{ h.descripcion }}</p>
                  @if (h.detalle) {
                    <pre>{{ h.detalle }}</pre>
                  }
                </article>
              } @empty {
                <p class="tenue">Sin cambios registrados.</p>
              }
              @if (historialTotal() > historial().length) {
                <button mat-stroked-button (click)="masHistorial()" [disabled]="ocupado()">
                  Ver más ({{ historial().length }} de {{ historialTotal() }})
                </button>
              }
            </div>
          }
          @case ('plantilla') {
            @if (plantilla(); as p) {
              <section class="cabecera">
                <form class="fila-ref" (ngSubmit)="renombrar()">
                  <mat-form-field class="crece">
                    <mat-label>Referencia</mat-label>
                    <input
                      matInput
                      name="ref"
                      required
                      maxlength="128"
                      [readonly]="!puedeEscribir()"
                      [(ngModel)]="ref"
                    />
                  </mat-form-field>
                  @if (puedeEscribir() && ref.trim() !== p.ref) {
                    <button mat-flat-button type="submit" [disabled]="ocupado()">
                      <mat-icon>save</mat-icon> Guardar referencia
                    </button>
                  }
                </form>
                <p class="tenue">
                  {{ p.lineas.length }} cuentas · la usan {{ p.productos }} productos
                  @if (p.modificador) {
                    · modificada {{ p.fechaModificacion }} por {{ p.modificador }}
                  }
                </p>
                <div class="acciones">
                  @if (puedeEscribir()) {
                    <button mat-stroked-button erpAtajo="A" (click)="nuevaLinea()">
                      <mat-icon>add</mat-icon> Agregar cuenta
                    </button>
                  }
                  @if (puedeClonar()) {
                    <button mat-stroked-button erpAtajo="C" (click)="abrirClonar()">
                      <mat-icon>content_copy</mat-icon> Clonar
                    </button>
                  }
                  <button mat-stroked-button erpAtajo="H" (click)="verHistorial(p.id, p.ref)">
                    <mat-icon>history</mat-icon> Historial
                  </button>
                  <span class="espacio"></span>
                  @if (puedeEliminar() && p.productos === 0) {
                    <button
                      mat-stroked-button
                      class="peligro"
                      erpAtajo="E"
                      [disabled]="ocupado()"
                      (click)="eliminar()"
                    >
                      <mat-icon>delete</mat-icon> Eliminar
                    </button>
                  }
                </div>
              </section>

              @if (clonarRef() !== null) {
                <form class="subformulario" (ngSubmit)="clonar()">
                  <h3>Clonar «{{ p.ref }}» con sus {{ p.lineas.length }} cuentas</h3>
                  <mat-form-field>
                    <mat-label>Referencia de la copia</mat-label>
                    <input
                      matInput
                      name="clon"
                      required
                      maxlength="128"
                      data-sub
                      [ngModel]="clonarRef()"
                      (ngModelChange)="clonarRef.set($event)"
                    />
                  </mat-form-field>
                  <div class="acciones">
                    <span class="espacio"></span>
                    <button mat-button type="button" (click)="clonarRef.set(null)">Cancelar</button>
                    <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado()">
                      <mat-icon>content_copy</mat-icon> Clonar
                    </button>
                  </div>
                </form>
              }

              @if (linea(); as l) {
                <form
                  class="subformulario"
                  (ngSubmit)="guardarLinea()"
                  (keydown.control.s)="atajoGuardar($event)"
                >
                  <h3>{{ l.id === null ? 'Agregar cuenta' : 'Editar cuenta' }}</h3>
                  <div class="fila">
                    <mat-form-field>
                      <mat-label>Tipo de documento</mat-label>
                      <mat-select
                        name="tipoDocumento"
                        required
                        [(ngModel)]="l.tipoDocumento"
                        data-sub
                      >
                        @for (o of catalogos()?.tiposDocumento ?? []; track o.id) {
                          <mat-option [value]="'' + o.id">{{ o.nombre }}</mat-option>
                        }
                      </mat-select>
                    </mat-form-field>
                    <mat-form-field>
                      <mat-label>
                        {{ l.id === null ? 'Tipos de contribuyente' : 'Tipo de contribuyente' }}
                      </mat-label>
                      @if (l.id === null) {
                        <mat-select
                          name="tiposContribuyente"
                          multiple
                          required
                          [(ngModel)]="l.tiposContribuyente"
                        >
                          @for (o of catalogos()?.tiposContribuyente ?? []; track o.id) {
                            <mat-option [value]="'' + o.id">{{ o.nombre }}</mat-option>
                          }
                        </mat-select>
                      } @else {
                        <mat-select
                          name="tipoContribuyente"
                          required
                          [ngModel]="l.tiposContribuyente[0]"
                          (ngModelChange)="l.tiposContribuyente = [$event]"
                        >
                          @for (o of catalogos()?.tiposContribuyente ?? []; track o.id) {
                            <mat-option [value]="'' + o.id">{{ o.nombre }}</mat-option>
                          }
                        </mat-select>
                      }
                      @if (l.id === null) {
                        <mat-hint>Se agrega una línea por cada uno.</mat-hint>
                      }
                    </mat-form-field>
                  </div>
                  <mat-form-field>
                    <mat-label>Cuenta</mat-label>
                    <input
                      matInput
                      name="cuenta"
                      required
                      inputmode="numeric"
                      [(ngModel)]="l.cuenta"
                      (ngModelChange)="buscarCuenta($event)"
                      [matAutocomplete]="puc"
                    />
                    <mat-autocomplete #puc="matAutocomplete">
                      @for (x of cuentas(); track x.codigo) {
                        <mat-option [value]="x.codigo">{{ x.codigo }} · {{ x.nombre }}</mat-option>
                      }
                    </mat-autocomplete>
                    <mat-hint>Escriba el código o parte del nombre.</mat-hint>
                  </mat-form-field>
                  <div class="fila">
                    <div class="naturaleza">
                      <span class="tenue">Naturaleza</span>
                      <mat-button-toggle-group
                        name="naturaleza"
                        [(ngModel)]="l.naturaleza"
                        aria-label="Naturaleza"
                      >
                        <mat-button-toggle value="D" erpAtajo="D">Débito</mat-button-toggle>
                        <mat-button-toggle value="C" erpAtajo="R">Crédito</mat-button-toggle>
                      </mat-button-toggle-group>
                    </div>
                    <mat-form-field>
                      <mat-label>Rol contable</mat-label>
                      <mat-select name="idGrupo" [(ngModel)]="l.idGrupo">
                        <mat-option value="">El de la cuenta en el PUC</mat-option>
                        @for (o of catalogos()?.grupos ?? []; track o.id) {
                          <mat-option [value]="'' + o.id">{{ o.nombre }}</mat-option>
                        }
                      </mat-select>
                    </mat-form-field>
                  </div>
                  <div class="acciones">
                    @if (l.id !== null) {
                      <button
                        mat-stroked-button
                        type="button"
                        class="peligro"
                        erpAtajo="Q"
                        [disabled]="ocupado()"
                        (click)="quitarLinea()"
                      >
                        <mat-icon>remove_circle</mat-icon> Quitar
                      </button>
                    }
                    <span class="espacio"></span>
                    <button mat-button type="button" (click)="linea.set(null)">Cancelar</button>
                    <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado()">
                      <mat-icon>save</mat-icon> Guardar
                    </button>
                  </div>
                  <p class="teclas">
                    G o Ctrl+S guardar · D débito · R crédito
                    @if (l.id !== null) {
                      · Q quitar
                    }
                  </p>
                </form>
              }

              <div class="filtros-lineas">
                <mat-form-field class="crece">
                  <mat-label>Buscar cuenta</mat-label>
                  <mat-icon matPrefix>search</mat-icon>
                  <input matInput erpAtajo="B" [(ngModel)]="buscar" />
                </mat-form-field>
                <mat-form-field>
                  <mat-label>Tipo de documento</mat-label>
                  <mat-select [(ngModel)]="filtroTipo">
                    <mat-option value="">Todos</mat-option>
                    @for (o of catalogos()?.tiposDocumento ?? []; track o.id) {
                      <mat-option [value]="'' + o.id">{{ o.nombre }}</mat-option>
                    }
                  </mat-select>
                </mat-form-field>
              </div>
              <!-- La grilla se crea de nuevo al abrir o cerrar un subformulario: así sus atajos
                   (G ir a la grilla, C columnas) quedan detrás del G guardar del subformulario. -->
              @for (sub of [linea() !== null || clonarRef() !== null]; track sub) {
                <ejs-grid
                  erpVistaGrilla="plantillas-contables-lineas"
                  #vistaL="vistaGrilla"
                  [dataSource]="lineasGrilla()"
                  locale="es"
                  [allowPaging]="lineasGrilla().length > 50"
                  [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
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
                  (clicFila)="clicLinea($event)"
                >
                  <ng-template #toolbarTemplate>
                    <erp-barra-grilla
                      [vista]="vistaL"
                      [filtrosActivos]="filtrosL.filtros().size"
                      [exportable]="true"
                      [ocupado]="ocupado()"
                      (excel)="exportarLineas(vistaL, 'excel')"
                      (csv)="exportarLineas(vistaL, 'csv')"
                      (recargar)="recargarPlantilla()"
                      (quitarFiltros)="filtrosL.limpiar()"
                    />
                  </ng-template>
                  <e-columns>
                    <e-column field="tipoDocumentoTexto" headerText="Tipo documento" width="170">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="tipoDocumentoTexto"
                          tipo="texto"
                          [filtros]="filtrosL"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="tipoContribuyenteTexto"
                      headerText="Tipo contribuyente"
                      width="170"
                    >
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="tipoContribuyenteTexto"
                          tipo="texto"
                          [filtros]="filtrosL"
                        />
                      </ng-template>
                    </e-column>
                    <e-column field="cuentaTexto" headerText="Cuenta" width="280">
                      <ng-template #template let-x>
                        {{ x.cuentaTexto }}
                        @if (x.formaPago) {
                          <span class="tenue"> · {{ x.formaPago }}</span>
                        }
                      </ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="cuentaTexto" tipo="texto" [filtros]="filtrosL" />
                      </ng-template>
                    </e-column>
                    <e-column field="grupoTexto" headerText="Rol contable" width="170">
                      <ng-template #template let-x>
                        <span [class.propio]="x.idGrupoOverride !== null">{{ x.grupoTexto }}</span>
                      </ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna campo="grupoTexto" tipo="texto" [filtros]="filtrosL" />
                      </ng-template>
                    </e-column>
                    <e-column field="naturalezaTexto" headerText="Naturaleza" width="120">
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="naturalezaTexto"
                          tipo="lista"
                          [filtros]="filtrosL"
                          [opciones]="opcionesNaturaleza"
                        />
                      </ng-template>
                    </e-column>
                  </e-columns>
                </ejs-grid>
              }
              @if (lineasGrilla().length === 0) {
                <p class="tenue">
                  {{
                    p.lineas.length === 0
                      ? 'La plantilla no tiene cuentas.'
                      : 'Ninguna cuenta coincide.'
                  }}
                </p>
              }
              <p class="teclas">
                A agregar · B buscar · G ir a las cuentas, ↑/↓ y Enter en ellas · F filtrar · C
                clonar · H historial · E eliminar · Esc cerrar
              </p>
            } @else {
              <p class="tenue">Cargando…</p>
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
      height: calc(100vh - 14rem);
      min-height: 24rem;
    }
    .barra,
    .acciones,
    .fila-ref,
    .filtros-lineas {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .crece {
      flex: 1;
    }
    .filtros-lineas {
      margin-top: 1rem;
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
    .formulario,
    .subformulario {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    .subformulario {
      margin: 0.75rem 0;
      padding: 0.75rem;
      background: var(--mat-sys-surface-container);
    }
    .subformulario h3 {
      margin: 0 0 0.5rem;
      font-size: 1rem;
    }
    .fila {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.75rem;
      align-items: start;
    }
    .naturaleza {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    ejs-grid ::ng-deep .e-row {
      cursor: pointer;
    }
    .propio {
      font-weight: 600;
    }
    .teclas {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.8rem;
    }
    .historial {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .historial article {
      padding: 0.5rem 0.75rem;
      background: var(--mat-sys-surface-container);
    }
    .historial header {
      display: flex;
      gap: 0.5rem;
      align-items: baseline;
    }
    .historial p {
      margin: 0.25rem 0 0;
    }
    .historial pre {
      margin: 0.25rem 0 0;
      white-space: pre-wrap;
      font-family: inherit;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class PlantillasContables implements OnInit {
  private readonly api = inject(PlantillasApi);
  private readonly tributaria = inject(TributariaApi);
  private readonly dialogo = inject(MatDialog);
  private readonly sesion = inject(SesionService);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly naturaleza = NATURALEZA;
  protected readonly opcionesNaturaleza: OpcionFiltro[] = Object.values(NATURALEZA).map((t) => ({
    valor: t,
    texto: t,
  }));
  protected readonly filtrosL = new FiltrosGrilla();
  /** Las líneas no tienen ventana propia: Ctrl+Enter y doble clic también las editan. */
  protected readonly sinVentana = (): string | null => null;
  protected readonly c = new CargadorGrilla<PlantillaFila, PlantillaFila>(
    (q) => this.api.consultar(q),
    (f) => f,
    ORDENABLES_PLANTILLA,
  );

  protected readonly puedeEscribir = computed(() =>
    this.sesion.tiene('integros.plantillacontable.write'),
  );
  protected readonly puedeClonar = computed(() =>
    this.sesion.tiene('integros.plantillacontable.clonar'),
  );
  protected readonly puedeEliminar = computed(() =>
    this.sesion.tiene('integros.plantillacontable.delete'),
  );

  protected readonly catalogos = signal<CatalogosPlantilla | null>(null);
  protected readonly panel = signal<Panel | null>(null);
  protected readonly plantilla = signal<Plantilla | null>(null);
  protected readonly linea = signal<FormLinea | null>(null);
  protected readonly clonarRef = signal<string | null>(null);
  protected readonly cuentas = signal<Array<{ codigo: string; nombre: string }>>([]);
  protected readonly historial = signal<HistorialPlantilla[]>([]);
  protected readonly historialTotal = signal(0);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected ref = '';
  protected readonly buscarTexto = signal('');
  protected readonly filtroTipoDoc = signal('');

  protected get buscar(): string {
    return this.buscarTexto();
  }
  protected set buscar(v: string) {
    this.buscarTexto.set(v);
  }
  protected get filtroTipo(): string {
    return this.filtroTipoDoc();
  }
  protected set filtroTipo(v: string) {
    this.filtroTipoDoc.set(v);
  }

  protected readonly lineasVisibles = computed(() =>
    filtrarLineas(this.plantilla()?.lineas ?? [], this.buscarTexto(), this.filtroTipoDoc()),
  );

  protected readonly lineasGrilla = computed<LineaGrilla[]>(() =>
    this.lineasVisibles()
      .map((x) => ({
        ...x,
        tipoDocumentoTexto: x.tipoDocumento ?? String(x.idTipoDocumento),
        tipoContribuyenteTexto: x.tipoContribuyente ?? String(x.idTipoContribuyente),
        cuentaTexto: `${x.cuenta} · ${x.nombreCuenta ?? '(no está en el PUC)'}`,
        grupoTexto: x.grupo ?? '',
        naturalezaTexto: NATURALEZA[x.naturaleza],
      }))
      .filter((x) => this.filtrosL.cumple(x as unknown as Record<string, unknown>)),
  );

  protected readonly tituloPanel = computed(() => {
    const pn = this.panel();
    if (!pn) return '';
    if (pn.modo === 'nueva') return 'Nueva plantilla';
    if (pn.modo === 'historial') return pn.ref ?? 'Todas las plantillas';
    return this.plantilla()?.ref ?? 'Plantilla';
  });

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

  private enfocar(selector: string): void {
    setTimeout(() => document.querySelector<HTMLElement>(`erp-panel-lateral ${selector}`)?.focus());
  }

  protected accion(a: string): string {
    return ACCIONES_HISTORIAL[a] ?? a;
  }

  protected nueva(): void {
    this.errorPanel.set(null);
    this.ref = '';
    this.panel.set({ modo: 'nueva' });
    this.enfocar('[data-primero]');
  }

  protected clic(e: RecordClickEventArgs): void {
    const f = e.rowData as PlantillaFila | undefined;
    if (f) void this.abrir(f.id);
  }

  protected abrirSeleccionada(): void {
    if (this.panel()) return;
    const f = this.grilla()?.getSelectedRecords()[0] as PlantillaFila | undefined;
    if (f) void this.abrir(f.id);
  }

  private async abrir(id: number): Promise<void> {
    this.errorPanel.set(null);
    this.linea.set(null);
    this.clonarRef.set(null);
    this.buscarTexto.set('');
    this.filtroTipoDoc.set('');
    this.filtrosL.limpiar();
    this.plantilla.set(null);
    this.panel.set({ modo: 'plantilla', id });
    try {
      this.mostrar(await this.api.ficha(id));
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    }
  }

  private mostrar(p: Plantilla): void {
    this.plantilla.set(p);
    this.ref = p.ref;
  }

  protected cerrarPanel(): void {
    this.panel.set(null);
    this.plantilla.set(null);
    this.linea.set(null);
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

  protected crear(): Promise<void> {
    return this.hacer(async () => {
      if (!this.ref.trim()) throw new Aviso('Escriba la referencia.');
      const p = await this.api.crear(this.ref.trim());
      await this.c.cargar();
      await this.abrir(p.id);
    });
  }

  protected renombrar(): Promise<void> {
    const p = this.plantilla();
    if (!p) return Promise.resolve();
    return this.hacer(async () => {
      this.mostrar(await this.api.renombrar(p.id, this.ref.trim()));
      await this.c.cargar();
    });
  }

  protected abrirClonar(): void {
    const p = this.plantilla();
    if (!p) return;
    this.linea.set(null);
    this.clonarRef.set(`${p.ref} (copia)`);
    this.enfocar('[data-sub]');
  }

  protected clonar(): Promise<void> {
    const p = this.plantilla();
    const ref = this.clonarRef()?.trim() ?? '';
    if (!p) return Promise.resolve();
    return this.hacer(async () => {
      if (!ref) throw new Aviso('Escriba la referencia de la copia.');
      const copia = await this.api.clonar(p.id, ref);
      this.clonarRef.set(null);
      await this.c.cargar();
      await this.abrir(copia.id);
    });
  }

  protected async eliminar(): Promise<void> {
    const p = this.plantilla();
    if (!p) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar plantilla',
      mensaje: `¿Eliminar «${p.ref}» con sus ${p.lineas.length} cuentas? Queda en el historial.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!ok) return;
    await this.hacer(async () => {
      await this.api.eliminar(p.id);
      this.cerrarPanel();
      await this.c.cargar();
    });
  }

  protected nuevaLinea(): void {
    this.clonarRef.set(null);
    this.cuentas.set([]);
    const tipo = this.filtroTipoDoc();
    this.linea.set({
      id: null,
      tipoDocumento: tipo,
      tiposContribuyente: [],
      cuenta: '',
      naturaleza: '',
      idGrupo: '',
    });
    this.enfocar('[data-sub]');
  }

  protected editarLinea(x: LineaPlantilla): void {
    if (!this.puedeEscribir()) return;
    this.clonarRef.set(null);
    this.cuentas.set([]);
    this.errorPanel.set(null);
    this.linea.set({
      id: x.id,
      tipoDocumento: String(x.idTipoDocumento),
      tiposContribuyente: [String(x.idTipoContribuyente)],
      cuenta: x.cuenta,
      naturaleza: x.naturaleza,
      idGrupo: x.idGrupoOverride === null ? '' : String(x.idGrupoOverride),
    });
    this.enfocar('[data-sub]');
  }

  protected clicLinea(e: RecordClickEventArgs): void {
    const x = e.rowData as LineaGrilla | undefined;
    if (x) this.editarLinea(x);
  }

  /** Vuelve a leer la plantilla abierta (botón Recargar de la grilla de sus cuentas). */
  protected recargarPlantilla(): Promise<void> {
    const p = this.plantilla();
    if (!p) return Promise.resolve();
    return this.hacer(async () => this.mostrar(await this.api.ficha(p.id)));
  }

  protected exportarLineas(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.lineasGrilla(),
      `plantilla-${this.plantilla()?.ref ?? 'cuentas'}`,
    );
  }

  protected async buscarCuenta(q: string): Promise<void> {
    const texto = (q ?? '').trim();
    if (texto.length < 2) {
      this.cuentas.set([]);
      return;
    }
    try {
      this.cuentas.set(await this.tributaria.cuentas(texto));
    } catch {
      this.cuentas.set([]);
    }
  }

  protected atajoGuardar(ev: Event): void {
    ev.preventDefault();
    void this.guardarLinea();
  }

  protected guardarLinea(): Promise<void> {
    const p = this.plantilla();
    const l = this.linea();
    if (!p || !l) return Promise.resolve();
    return this.hacer(async () => {
      const falta = !l.tipoDocumento
        ? 'el tipo de documento'
        : l.tiposContribuyente.length === 0
          ? 'el tipo de contribuyente'
          : !l.cuenta.trim()
            ? 'la cuenta'
            : !l.naturaleza
              ? 'la naturaleza'
              : null;
      if (falta) throw new Aviso(`Falta ${falta}.`);
      const comun = {
        tipoDocumento: l.tipoDocumento,
        cuenta: l.cuenta.trim(),
        naturaleza: l.naturaleza,
        idGrupo: l.idGrupo,
      };
      this.mostrar(
        l.id === null
          ? await this.api.agregarLineas(p.id, {
              ...comun,
              tiposContribuyente: l.tiposContribuyente,
            })
          : await this.api.editarLinea(p.id, l.id, {
              ...comun,
              tipoContribuyente: l.tiposContribuyente[0],
            }),
      );
      this.linea.set(null);
      await this.c.cargar();
    });
  }

  protected async quitarLinea(): Promise<void> {
    const p = this.plantilla();
    const l = this.linea();
    if (!p || !l || l.id === null) return;
    const id = l.id;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Quitar cuenta',
      mensaje: `¿Quitar la cuenta ${l.cuenta} de «${p.ref}»?`,
      aceptar: 'Quitar',
      peligro: true,
    });
    if (!ok) return;
    await this.hacer(async () => {
      this.mostrar(await this.api.quitarLinea(p.id, id));
      this.linea.set(null);
      await this.c.cargar();
    });
  }

  protected async verHistorial(id: number | null, ref: string | null): Promise<void> {
    this.errorPanel.set(null);
    this.historial.set([]);
    this.historialTotal.set(0);
    this.panel.set({ modo: 'historial', id, ref });
    await this.masHistorial();
  }

  protected masHistorial(): Promise<void> {
    const pn = this.panel();
    if (pn?.modo !== 'historial') return Promise.resolve();
    return this.hacer(async () => {
      const r = await this.api.historial(
        { desde: this.historial().length, cantidad: 50, orden: null, filtros: [] },
        pn.id,
      );
      this.historial.update((h) => [...h, ...r.filas]);
      this.historialTotal.set(r.total);
    });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'plantillas-contables', (f) => f);
  }
}
