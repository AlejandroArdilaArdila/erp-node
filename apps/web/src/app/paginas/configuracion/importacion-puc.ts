import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import {
  FilterService,
  GridModule,
  PageService,
  type RowSelectEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type EstadoLogPuc,
  PucApi,
  type ResultadoImportacionPuc,
  type RevisionAuxiliarPuc,
  type RevisionImportacionPuc,
} from './puc-api';

type Modo = 'auxiliares' | 'completo';
type EstadoVista = RevisionAuxiliarPuc['estado'];

const ESTADOS: Record<EstadoVista, string> = {
  nueva: 'Nueva',
  existe: 'Ya existe',
  sin_padre: 'Sin padre',
  invalida: 'Inválida',
};
const ESTADOS_LOG: Record<EstadoLogPuc, string> = {
  creada: 'Creada',
  padre_creado: 'Padre creado',
  actualizada: 'Actualizada',
  omitida: 'Omitida',
  sin_padre: 'Sin padre',
  invalida: 'Inválida',
};

/** Fila de auxiliares como se muestra: con los padres a crear y la tarifa y base elegidas. */
interface FilaAux extends RevisionAuxiliarPuc {
  estadoTexto: string;
  nombreDistinto: boolean;
  padreTexto: string;
}

/**
 * Importación del plan de cuentas desde Excel (el asistente de puc_conf.php de integros):
 *  - Solo auxiliares (código y nombre): cada cuenta nueva hereda la configuración de su padre y los
 *    padres quedan no imputables. Las que ya existen pueden cambiar nombre, tarifa y base. Si falta
 *    el padre, se puede crear (con el nombre que se elija) bajo la cuenta existente más cercana.
 *  - Reemplazar todo el plan con la plantilla de 15 columnas: no se hace si hay filas con errores o
 *    si deja sin cuenta lo que usa el sistema.
 * El archivo se revisa al elegirlo; la grilla muestra cada fila con su estado. Clic o ↑/↓ en una
 * fila: abajo se editan su tarifa y base o los padres que le faltan.
 *
 * Teclas: A elegir el archivo, P descargar la plantilla, D crear los padres de la fila, G o Ctrl+S
 * importar, O importar otro archivo (en el resultado); en la grilla, las de toda grilla (F filtrar,
 * C columnas, T vista, R recargar).
 */
@Component({
  selector: 'erp-importacion-puc',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': '$event.preventDefault(); importar()' },
  template: `
    @if (resultado(); as r) {
      <div class="resumen">
        <span class="chip ok">{{ r.cargados + r.padresCreados }} creadas</span>
        @if (r.padresCreados) {
          <span class="chip">{{ r.padresCreados }} padres nuevos</span>
        }
        <span class="chip">{{ r.repetidos }} ya registradas</span>
        @if (r.nombresActualizados) {
          <span class="chip">{{ r.nombresActualizados }} nombres actualizados</span>
        }
        <span class="chip error">{{ r.noCargados }} sin cargar</span>
      </div>
      <div class="grilla">
        <ejs-grid
          erpVistaGrilla="puc-importacion-registro"
          #vistaR="vistaGrilla"
          [dataSource]="registro()"
          locale="es"
          height="100%"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 500] }"
          [allowSorting]="true"
          [allowFiltering]="true"
          [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaR"
              [filtrosActivos]="filtrosR.filtros().size"
              [exportable]="true"
              (excel)="vistaR.exportar('excel', registro(), 'puc-importacion')"
              (csv)="vistaR.exportar('csv', registro(), 'puc-importacion')"
              (quitarFiltros)="filtrosR.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="codigo" headerText="Código" width="110">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="codigo" tipo="texto" [filtros]="filtrosR" />
              </ng-template>
            </e-column>
            <e-column field="nombre" headerText="Nombre" width="240">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtrosR" />
              </ng-template>
            </e-column>
            <e-column field="estadoTexto" headerText="Resultado" width="130">
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="estadoTexto"
                  tipo="lista"
                  [filtros]="filtrosR"
                  [opciones]="opcionesLog"
                />
              </ng-template>
            </e-column>
            <e-column field="mensaje" headerText="Detalle" width="320">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="mensaje" tipo="texto" [filtros]="filtrosR" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
      <div class="acciones">
        <button mat-stroked-button erpAtajo="O" type="button" (click)="reiniciar()">
          <mat-icon>restart_alt</mat-icon> Importar otro archivo
        </button>
      </div>
    } @else {
      <div class="modo">
        <mat-button-toggle-group
          [value]="modo()"
          (change)="cambiarModo($event.value)"
          aria-label="Modo de importación"
        >
          <mat-button-toggle value="auxiliares">Solo auxiliares</mat-button-toggle>
          <mat-button-toggle value="completo">Reemplazar todo el plan</mat-button-toggle>
        </mat-button-toggle-group>
      </div>
      @if (modo() === 'auxiliares') {
        <p class="tenue">
          Columna A el código y B el nombre (desde la fila 2). Cada cuenta nueva hereda la
          configuración de su padre y los padres quedan no imputables (ocultos). Las ya registradas
          pueden cambiar nombre, tarifa y base. Si falta el padre, elija la fila y créelo bajo la
          cuenta existente más cercana.
        </p>
      } @else {
        <p class="tenue aviso">
          La plantilla de 15 columnas reemplaza todo el plan: las cuentas que no estén en el archivo
          se borran. Columnas E grupo, F tipo y G clasificación con su número; H a K con 1 (sí) o 0
          (no); L impuesto 1, 2 o 3; N base en UVT y O porcentaje como fracción (0,11 = 11 %). No se
          hace si alguna fila tiene errores o si falta una cuenta que usa el sistema.
        </p>
      }
      <div class="acciones">
        <input
          #archivo
          class="oculto"
          type="file"
          accept=".xlsx,.csv"
          (change)="elegir(archivo)"
        />
        <button mat-stroked-button erpAtajo="A" type="button" (click)="archivo.click()">
          <mat-icon>upload_file</mat-icon> {{ nombre() || 'Elegir archivo' }}
        </button>
        <a mat-button erpAtajo="P" [href]="api.urlPlantilla(modo())" download>
          <mat-icon>download</mat-icon> Descargar plantilla
        </a>
      </div>
    }
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (!resultado() && revision(); as rv) {
      @if (rv.modo === 'auxiliares') {
        <div class="resumen">
          <span class="chip ok">{{ cuenta().nueva }} nuevas</span>
          <span class="chip">{{ cuenta().existe }} ya existen</span>
          <span class="chip error">{{ cuenta().sin_padre }} sin padre</span>
          @if (cuenta().invalida) {
            <span class="chip error">{{ cuenta().invalida }} inválidas</span>
          }
        </div>
        <div class="grilla">
          <ejs-grid
            erpVistaGrilla="puc-importacion-auxiliares"
            #vista="vistaGrilla"
            [dataSource]="filasAux()"
            locale="es"
            height="100%"
            [allowPaging]="true"
            [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 500] }"
            [allowSorting]="true"
            [allowFiltering]="true"
            [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
            [allowResizing]="true"
            [allowReordering]="true"
            [showColumnChooser]="true"
            gridLines="Both"
            [enableHover]="true"
            (rowSelected)="alSeleccionar($event)"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vista"
                [filtrosActivos]="filtros.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="vista.exportar('excel', filasAux(), 'puc-importacion-revision')"
                (csv)="vista.exportar('csv', filasAux(), 'puc-importacion-revision')"
                (recargar)="revisarDeNuevo()"
                (quitarFiltros)="filtros.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="fila" headerText="Fila" width="70" textAlign="Right">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fila" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="estadoTexto" headerText="Estado" width="110">
                <ng-template #template let-f>
                  <span [class]="'chip ' + f.estado">{{ f.estadoTexto }}</span>
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna
                    campo="estadoTexto"
                    tipo="lista"
                    [filtros]="filtros"
                    [opciones]="opcionesEstado"
                  />
                </ng-template>
              </e-column>
              <e-column field="codigo" headerText="Código" width="110">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="codigo" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="nombre" headerText="Nombre" width="220">
                <ng-template #template let-f>
                  {{ f.nombre }}
                  @if (f.nombreDistinto) {
                    <div class="tenue">En el sistema: {{ f.nombreSistema }}</div>
                  }
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="padreTexto" headerText="Padre" width="200">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="padreTexto" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="tipo" headerText="Tipo de cuenta" width="140">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="tipo" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="grupo" headerText="Grupo" width="130">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="grupo" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="porcentaje" headerText="Tarifa (%)" width="100" textAlign="Right">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="porcentaje" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="base" headerText="Base UVT" width="100" textAlign="Right">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="base" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="observacion" headerText="Observaciones" width="300">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="observacion" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
        @if (seleccionada(); as s) {
          <section class="editor" aria-label="Fila seleccionada">
            <h3>Fila {{ s.fila }} · {{ s.codigo }} · {{ s.nombre }}</h3>
            @if (s.estado === 'nueva' || s.estado === 'existe') {
              <div class="campos">
                <mat-form-field>
                  <mat-label>Tarifa (%)</mat-label>
                  <input
                    matInput
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    class="derecha"
                    [ngModel]="s.porcentaje"
                    (ngModelChange)="ajustar(s.codigo, 'porcentaje', $event)"
                  />
                  @if (s.porcentajeSistema !== null) {
                    <mat-hint>En el sistema: {{ s.porcentajeSistema }} %</mat-hint>
                  }
                </mat-form-field>
                <mat-form-field>
                  <mat-label>Base (UVT)</mat-label>
                  <input
                    matInput
                    type="number"
                    min="0"
                    step="1"
                    class="derecha"
                    [ngModel]="s.base"
                    (ngModelChange)="ajustar(s.codigo, 'base', $event)"
                  />
                  @if (s.baseSistema !== null) {
                    <mat-hint>En el sistema: {{ s.baseSistema }}</mat-hint>
                  }
                </mat-form-field>
              </div>
            }
            @if (s.ancestro && s.padresFaltantes.length > 0) {
              <p class="tenue">
                Se crea bajo <b>{{ s.ancestro }}</b> - {{ s.nombreAncestro }}, hereda su configuración
                y queda no imputable.
              </p>
              <div class="campos">
                @for (p of s.padresFaltantes; track p.codigo; let i = $index) {
                  <mat-form-field class="ancho">
                    <mat-label>Nombre de la cuenta {{ p.codigo }}</mat-label>
                    <input
                      matInput
                      maxlength="100"
                      [ngModel]="nombresPadres()[p.codigo] ?? p.sugerido"
                      (ngModelChange)="nombrePadre(p.codigo, $event)"
                    />
                  </mat-form-field>
                }
              </div>
              <div class="acciones">
                <button mat-stroked-button erpAtajo="D" type="button" (click)="crearPadres(s)">
                  <mat-icon>account_tree</mat-icon>
                  {{ s.padreNuevo ? 'Guardar nombres' : 'Crear padre' }}
                </button>
                @if (s.padreNuevo) {
                  <button mat-button type="button" (click)="noCrear(s)">No crear</button>
                }
              </div>
            }
          </section>
        }
        @if (hayNombresDistintos()) {
          <mat-checkbox [(ngModel)]="actualizarNombres">
            Cambiar por el nombre del Excel las cuentas ya registradas cuyo nombre es diferente
          </mat-checkbox>
        }
        <div class="acciones">
          <button
            mat-flat-button
            erpAtajo="G"
            type="button"
            [disabled]="ocupado() || cuenta().nueva + cuenta().existe === 0"
            (click)="importar()"
          >
            <mat-icon>save</mat-icon> Importar
          </button>
        </div>
      } @else {
        <div class="resumen">
          <span class="chip">{{ rv.completas.length }} cuentas</span>
          <span class="chip error">{{ conError() }} con errores</span>
          <span class="chip">{{ conAviso() }} con avisos</span>
          @if (rv.faltantesEnUso.length) {
            <span class="chip error">{{ rv.faltantesEnUso.length }} en uso no vienen</span>
          }
        </div>
        @if (rv.faltantesEnUso.length) {
          <div class="error" role="alert">
            <mat-icon>error</mat-icon>
            <span>
              El archivo no trae cuentas que usa el sistema:
              @for (f of rv.faltantesEnUso.slice(0, 10); track f.codigo) {
                <b>{{ f.codigo }}</b> {{ f.nombre }} ({{ f.donde.join(', ') }});
              }
              @if (rv.faltantesEnUso.length > 10) {
                y {{ rv.faltantesEnUso.length - 10 }} más.
              }
            </span>
          </div>
        }
        <div class="grilla">
          <ejs-grid
            erpVistaGrilla="puc-importacion-completa"
            #vistaC="vistaGrilla"
            [dataSource]="filasCompletas()"
            locale="es"
            height="100%"
            [allowPaging]="true"
            [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 500] }"
            [allowSorting]="true"
            [allowFiltering]="true"
            [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
            [allowResizing]="true"
            [allowReordering]="true"
            [showColumnChooser]="true"
            gridLines="Both"
            [enableHover]="true"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaC"
                [filtrosActivos]="filtros.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="vistaC.exportar('excel', filasCompletas(), 'puc-importacion-revision')"
                (csv)="vistaC.exportar('csv', filasCompletas(), 'puc-importacion-revision')"
                (recargar)="revisarDeNuevo()"
                (quitarFiltros)="filtros.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="fila" headerText="Fila" width="70" textAlign="Right">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fila" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="codigo" headerText="Código" width="110">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="codigo" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="nombre" headerText="Nombre" width="240">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="padre" headerText="Padre" width="100">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="padre" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="erroresTexto" headerText="Errores" width="280">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="erroresTexto" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="avisosTexto" headerText="Avisos" width="260">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="avisosTexto" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="nombreSistema" headerText="Nombre actual" width="220">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="nombreSistema" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
        <div class="acciones">
          <button
            mat-flat-button
            class="peligro"
            erpAtajo="G"
            type="button"
            [disabled]="ocupado() || conError() > 0 || rv.faltantesEnUso.length > 0"
            (click)="importar()"
          >
            <mat-icon>published_with_changes</mat-icon> Reemplazar el plan
          </button>
        </div>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .tenue {
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .aviso {
      color: var(--mat-sys-error);
    }
    .oculto {
      display: none;
    }
    .acciones,
    .resumen,
    .campos {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
    .ancho {
      min-width: 22rem;
    }
    .derecha {
      text-align: right;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .grilla {
      height: 24rem;
    }
    .editor {
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .editor h3 {
      margin: 0 0 0.5rem;
      font-size: 0.95rem;
    }
    .editor .tenue {
      margin-bottom: 1rem;
    }
    .editor .campos {
      padding-top: 0.25rem;
    }
    .chip {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .chip.ok,
    .chip.nueva {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.error,
    .chip.sin_padre,
    .chip.invalida {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .chip.existe {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .peligro {
      background: var(--mat-sys-error);
      color: var(--mat-sys-on-error);
    }
  `,
})
export class ImportacionPuc {
  protected readonly api = inject(PucApi);
  private readonly dialogo = inject(MatDialog);

  /** Se importó algo (para recargar el plan). */
  readonly importado = output<void>();

  protected readonly modo = signal<Modo>('auxiliares');
  protected readonly archivo = signal<File | null>(null);
  protected readonly nombre = computed(() => this.archivo()?.name ?? '');
  protected readonly revision = signal<RevisionImportacionPuc | null>(null);
  protected readonly resultado = signal<ResultadoImportacionPuc | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly filtrosR = new FiltrosGrilla();
  protected actualizarNombres = false;

  /** Padres a crear: código → nombre (los elegidos). */
  private readonly crear = signal<Record<string, string>>({});
  /** Nombres escritos en el editor (aún sin «Crear padre»). */
  protected readonly nombresPadres = signal<Record<string, string>>({});
  /** Tarifa (%) y base elegidas por código. */
  private readonly ajustes = signal<Record<string, { base?: number; porcentaje?: number }>>({});
  private readonly codigoSel = signal<string | null>(null);

  protected readonly opcionesEstado: OpcionFiltro[] = Object.values(ESTADOS).map((t) => ({
    valor: t,
    texto: t,
  }));
  protected readonly opcionesLog: OpcionFiltro[] = Object.values(ESTADOS_LOG).map((t) => ({
    valor: t,
    texto: t,
  }));

  /** Las filas con los padres elegidos (como aplicarPadresCreados de integros) y los ajustes. */
  private readonly aux = computed<FilaAux[]>(() => {
    const crear = this.crear();
    const ajustes = this.ajustes();
    return (this.revision()?.auxiliares ?? []).map((r) => {
      let f: RevisionAuxiliarPuc = { ...r };
      if (r.ancestro && r.padresFaltantes.length > 0) {
        const completa = r.padresFaltantes.every((p) => crear[p.codigo] !== undefined);
        f = completa
          ? {
              ...f,
              estado: 'nueva',
              padreNuevo: true,
              nombrePadre: r.padre ? (crear[r.padre] ?? null) : null,
              observacion: `Se creará el padre ${r.padre ?? ''} bajo ${r.ancestro} - ${r.nombreAncestro ?? ''} (hereda su configuración).`,
            }
          : { ...f, estado: 'sin_padre', padreNuevo: false };
      }
      const a = ajustes[r.codigo];
      if (a?.base !== undefined) f.base = a.base;
      if (a?.porcentaje !== undefined) f.porcentaje = a.porcentaje;
      return {
        ...f,
        estadoTexto: ESTADOS[f.estado],
        nombreDistinto:
          f.estado === 'existe' &&
          !!f.nombreSistema &&
          f.nombre.toLowerCase() !== f.nombreSistema.trim().toLowerCase(),
        padreTexto: f.padre
          ? `${f.padre}${f.nombrePadre ? ` - ${f.nombrePadre}` : ''}${f.padreNuevo ? ' (se creará)' : ''}`
          : '',
      };
    });
  });
  protected readonly filasAux = computed(() =>
    this.aux().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly seleccionada = computed(
    () => this.aux().find((f) => f.codigo === this.codigoSel()) ?? null,
  );
  protected readonly cuenta = computed(() => {
    const c: Record<EstadoVista, number> = { nueva: 0, existe: 0, sin_padre: 0, invalida: 0 };
    for (const f of this.aux()) c[f.estado]++;
    return c;
  });
  protected readonly hayNombresDistintos = computed(() => this.aux().some((f) => f.nombreDistinto));

  protected readonly filasCompletas = computed(() =>
    (this.revision()?.completas ?? [])
      .map((f) => ({
        ...f,
        erroresTexto: f.errores.join(' '),
        avisosTexto: f.advertencias.join(' '),
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly conError = computed(
    () => (this.revision()?.completas ?? []).filter((f) => f.errores.length > 0).length,
  );
  protected readonly conAviso = computed(
    () => (this.revision()?.completas ?? []).filter((f) => f.advertencias.length > 0).length,
  );
  protected readonly registro = computed(() =>
    (this.resultado()?.log ?? [])
      .map((l) => ({ ...l, estadoTexto: ESTADOS_LOG[l.estado] }))
      .filter((f) => this.filtrosR.cumple(f as unknown as Record<string, unknown>)),
  );

  protected cambiarModo(m: Modo): void {
    this.modo.set(m);
    this.reiniciar();
  }

  protected reiniciar(): void {
    this.archivo.set(null);
    this.revision.set(null);
    this.resultado.set(null);
    this.error.set(null);
    this.crear.set({});
    this.nombresPadres.set({});
    this.ajustes.set({});
    this.codigoSel.set(null);
    this.actualizarNombres = false;
    this.filtros.limpiar();
    this.filtrosR.limpiar();
  }

  protected async elegir(input: HTMLInputElement): Promise<void> {
    const f = input.files?.[0] ?? null;
    input.value = '';
    if (!f) return;
    const modo = this.modo();
    this.reiniciar();
    this.modo.set(modo);
    this.archivo.set(f);
    this.ocupado.set(true);
    try {
      this.revision.set(await this.api.revisarImportacion(f, modo));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Vuelve a revisar el mismo archivo contra la base (conserva los padres y ajustes elegidos). */
  protected async revisarDeNuevo(): Promise<void> {
    const f = this.archivo();
    if (!f || this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.revision.set(await this.api.revisarImportacion(f, this.modo()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected alSeleccionar(e: RowSelectEventArgs): void {
    const f = (Array.isArray(e.data) ? e.data[0] : e.data) as FilaAux | undefined;
    this.codigoSel.set(f?.codigo ?? null);
  }

  protected ajustar(codigo: string, campo: 'base' | 'porcentaje', valor: unknown): void {
    const n = valor === '' || valor === null ? 0 : Number(valor);
    if (!Number.isFinite(n) || n < 0) return;
    this.ajustes.update((a) => ({
      ...a,
      [codigo]: { ...a[codigo], [campo]: campo === 'base' ? Math.round(n) : n },
    }));
  }

  protected nombrePadre(codigo: string, nombre: string): void {
    this.nombresPadres.update((n) => ({ ...n, [codigo]: nombre }));
  }

  protected crearPadres(s: FilaAux): void {
    const nombres = s.padresFaltantes.map((p) =>
      (this.nombresPadres()[p.codigo] ?? this.crear()[p.codigo] ?? p.sugerido).trim(),
    );
    const vacio = nombres.findIndex((n) => n === '');
    if (vacio >= 0) {
      this.error.set(`Escriba el nombre de la cuenta ${s.padresFaltantes[vacio]?.codigo ?? ''}.`);
      return;
    }
    this.error.set(null);
    this.crear.update((c) => {
      const r = { ...c };
      s.padresFaltantes.forEach((p, i) => (r[p.codigo] = nombres[i] ?? p.sugerido));
      return r;
    });
  }

  protected noCrear(s: FilaAux): void {
    this.crear.update((c) => {
      const r = { ...c };
      for (const p of s.padresFaltantes) delete r[p.codigo];
      return r;
    });
  }

  protected async importar(): Promise<void> {
    const rv = this.revision();
    const f = this.archivo();
    if (!rv || !f || this.ocupado() || this.resultado()) return;
    this.error.set(null);
    if (rv.modo === 'completo') {
      if (this.conError() > 0 || rv.faltantesEnUso.length > 0) return;
      const ok = await confirmar(this.dialogo, {
        titulo: 'Reemplazar todo el plan de cuentas',
        mensaje: `El plan queda con las ${rv.completas.length} cuentas del archivo; las que no vienen se borran.`,
        aceptar: 'Reemplazar',
        peligro: true,
      });
      if (!ok) return;
    }
    this.ocupado.set(true);
    try {
      const r =
        rv.modo === 'completo'
          ? await this.api.reemplazarPlan(f)
          : await this.api.importarAuxiliares({
              modo: 'auxiliares',
              actualizarNombres: this.actualizarNombres,
              padresCrear: Object.entries(this.crear()).map(([codigo, nombre]) => ({
                codigo,
                nombre,
              })),
              filas: rv.auxiliares.map((x) => ({
                fila: x.fila,
                codigo: x.codigo,
                nombre: x.nombre,
                base: this.ajustes()[x.codigo]?.base ?? null,
                porcentaje: this.ajustes()[x.codigo]?.porcentaje ?? null,
              })),
            });
      this.resultado.set(r);
      this.importado.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
