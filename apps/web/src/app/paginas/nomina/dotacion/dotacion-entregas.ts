import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  SelectionService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../../nucleo/moneda/input-moneda';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import {
  avancePeriodo,
  claseEstado,
  detalleEntrega,
  esSinTablas,
  fechaCorta,
  fechaPropuesta,
  leerBase64,
  nombrePeriodo,
  textoActas,
  textoPeriodo,
} from './dotacion';
import { DotacionDevoluciones } from './dotacion-devoluciones';
import { DotacionEntrega } from './dotacion-entrega';
import { type EntregaDotacion, type InfoPeriodosDotacion, NominaDotacionApi, type PeriodoDotacion } from './dotacion-api';

/** Abrir un periodo (rowid null) o cambiar el elegido. */
interface FormularioPeriodo {
  rowid: number | null;
  fecha: string;
  label: string;
  valor: string;
  note: string;
}

type Fila = EntregaDotacion & {
  detalleTexto: string;
  fechaTexto: string;
  actasTexto: string;
  clase: string;
};

/** Tamaño máximo del acta firmada (el servidor rechaza más de 10 MB). */
const MAX_ACTA = 10 * 1024 * 1024;

/**
 * Entregas de dotación (API de Yeison, web/nomina/dotacion; reemplaza
 * custom/nomina/dotacion_entregas.php): periodos por fecha límite con la lista de quién tiene
 * derecho, registro por empleado (física con tallas e inventario, vale o tarjeta, o no entregada)
 * o de varias pendientes a la vez, devoluciones, descarga del acta (la genera Dolibarr) y del
 * acta firmada, y subida del acta firmada. Ver pide nomina.dotacion.read; registrar, abrir y
 * cerrar periodos, nomina.dotacion.write (el servidor lo dice en `puede_registrar`). Mientras
 * Dolibarr no cree las tablas, el servidor responde 503 y se muestra su mensaje.
 *
 * Atajos: A abrir periodo; M marcar entregadas las seleccionadas.
 */
@Component({
  selector: 'erp-dotacion-entregas',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    DotacionDevoluciones,
    DotacionEntrega,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, SelectionService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (sinTablas(); as m) {
      <p class="aviso" role="status">
        <mat-icon>system_update</mat-icon> {{ m }} Pida al administrador que actualice el módulo
        de Nómina.
      </p>
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (info(); as d) {
      <div class="cabecera">
        @if (d.periodos.length) {
          <mat-form-field class="periodo" subscriptSizing="dynamic">
            <mat-label>Periodo de entrega</mat-label>
            <mat-select
              name="periodo"
              [ngModel]="periodo()?.rowid"
              (ngModelChange)="cargarPeriodo($event)"
            >
              @for (p of d.periodos; track p.rowid) {
                <mat-option [value]="p.rowid">{{ textoPeriodo(p) }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        <span class="espacio"></span>
        @if (d.puede_registrar) {
          <button
            mat-flat-button
            type="button"
            erpAtajo="A"
            [disabled]="ocupado()"
            (click)="nuevoPeriodo()"
          >
            <mat-icon>add</mat-icon> Abrir periodo
          </button>
          @if (periodo(); as p) {
            <button mat-stroked-button type="button" [matMenuTriggerFor]="menu">
              <mat-icon>more_vert</mat-icon> Más acciones
            </button>
            <mat-menu #menu="matMenu">
              <button mat-menu-item [disabled]="!abierto()" (click)="editarPeriodo(p)">
                <mat-icon>edit</mat-icon> Cambiar periodo
              </button>
              <button mat-menu-item [disabled]="!abierto()" (click)="actualizarLista(p)">
                <mat-icon>sync</mat-icon> Actualizar lista de quién tiene derecho
              </button>
              @if (abierto()) {
                <button mat-menu-item (click)="cambiarEstado(p, 'CERRADO')">
                  <mat-icon>lock</mat-icon> Cerrar periodo
                </button>
              } @else {
                <button mat-menu-item (click)="cambiarEstado(p, 'ABIERTO')">
                  <mat-icon>lock_open</mat-icon> Reabrir periodo
                </button>
              }
              <button mat-menu-item (click)="eliminarPeriodo(p)">
                <mat-icon>delete</mat-icon> Eliminar periodo
              </button>
            </mat-menu>
          }
        }
      </div>
      <p class="pista">
        Lista de quién tiene derecho en cada fecha límite. Registre lo que se entregó a cada
        persona; el acta en PDF se genera en el ERP clásico y aquí se descarga y se sube
        firmada.
      </p>
      @if (!d.activa) {
        <p class="alerta">
          <mat-icon>warning</mat-icon> La dotación está apagada en la configuración de nómina.
          {{
            esAdmin()
              ? 'Actívela en Nómina › Configuración de dotación.'
              : 'Pida a un administrador que la active.'
          }}
        </p>
      }
      @if (!d.acta) {
        <p class="alerta">
          <mat-icon>warning</mat-icon> No hay un formato de acta activo: revise los documentos de la
          configuración de nómina en el ERP clásico.
        </p>
      }
      @if (!d.periodos.length) {
        <div class="vacio">
          <h3>Todavía no hay periodos de entrega</h3>
          <p>
            {{
              d.puede_registrar
                ? 'Abra el periodo de la próxima fecha límite para armar la lista de quién tiene derecho.'
                : 'Cuando se abra un periodo de entrega aparecerá aquí.'
            }}
          </p>
        </div>
      }
      @if (periodo(); as p) {
        @if (!abierto()) {
          <p class="alerta">
            <mat-icon>lock</mat-icon> Este periodo está cerrado: solo se puede consultar.
            @if (d.puede_registrar) {
              Reábralo desde Más acciones para registrar cambios.
            }
          </p>
        }
        <div class="indicadores">
          <div class="indicador">
            <span class="etiqueta">Con derecho</span><strong>{{ p.total }}</strong>
          </div>
          <div class="indicador">
            <span class="etiqueta">Entregadas</span><strong>{{ p.entregadas }}</strong>
            <div class="avance"><div [style.width.%]="avance()"></div></div>
          </div>
          <div class="indicador">
            <span class="etiqueta">Pendientes</span><strong>{{ p.pendientes }}</strong>
          </div>
          <div class="indicador">
            <span class="etiqueta">No entregadas</span><strong>{{ p.no_entregadas }}</strong>
          </div>
          <div class="indicador">
            <span class="etiqueta">Actas firmadas</span><strong>{{ firmadas() }}</strong>
          </div>
        </div>
        @if (d.puede_registrar && seleccion().length) {
          <div class="seleccion">
            <span
              >{{ seleccion().length }}
              {{ seleccion().length === 1 ? 'seleccionada' : 'seleccionadas' }}</span
            >
            <mat-form-field class="fecha" subscriptSizing="dynamic">
              <mat-label>Fecha de entrega</mat-label>
              <input
                matInput
                type="date"
                name="fechaVarias"
                [max]="hoy"
                [(ngModel)]="fechaVarias"
              />
            </mat-form-field>
            <button
              mat-stroked-button
              type="button"
              erpAtajo="M"
              [disabled]="ocupado() || !abierto() || !pendientesSeleccionadas().length"
              (click)="entregarSeleccionadas()"
            >
              <mat-icon>done_all</mat-icon> Marcar entregadas ({{
                pendientesSeleccionadas().length
              }})
            </button>
            <span class="pista"
              >Física: con todos los elementos de su grupo y las tallas de su ficha. Vale o tarjeta:
              con el emisor y valor que ya tienen.</span
            >
          </div>
        }
        <input
          #archivo
          type="file"
          accept="application/pdf,image/jpeg,image/png"
          hidden
          (change)="subirActa(archivo)"
        />
        <div class="contenedor-grilla">
          <ejs-grid
            #grilla
            erpVistaGrilla="nomina-dotacion-entregas"
            #vista="vistaGrilla"
            [dataSource]="filtradas()"
            locale="es"
            height="100%"
            [allowPaging]="true"
            [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100, 200] }"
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
            [selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"
            gridLines="Both"
            [enableHover]="true"
            [urlFila]="urlFicha"
            (clicFila)="alClicFila($event)"
            (rowSelected)="contarSeleccion()"
            (rowDeselected)="contarSeleccion()"
            (dataBound)="contarSeleccion()"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vista"
                [filtrosActivos]="filtros.filtros().size"
                (excel)="exportar(vista, 'excel')"
                (csv)="exportar(vista, 'csv')"
                (recargar)="cargarPeriodo(p.rowid)"
                (quitarFiltros)="filtros.limpiar()"
              />
            </ng-template>
            <e-columns>
              @if (d.puede_registrar) {
                <e-column type="checkbox" width="50" />
              }
              <e-column field="rowid" [isPrimaryKey]="true" [visible]="false" />
              <e-column field="cedula" headerText="Cédula" width="120">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="cedula" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="nombre" headerText="Empleado" width="220">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="cargo" headerText="Cargo" width="170">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="cargo" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="grupo" headerText="Grupo" width="160">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="grupo" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="forma_label" headerText="Forma" width="110">
                <ng-template #filterTemplate>
                  <erp-filtro-columna
                    campo="forma_label"
                    tipo="lista"
                    [opciones]="opcionesForma()"
                    [filtros]="filtros"
                  />
                </ng-template>
              </e-column>
              <e-column
                field="detalleTexto"
                headerText="Qué se entrega"
                width="300"
                clipMode="EllipsisWithTooltip"
              >
                <ng-template #template let-f>
                  @if (f.forma_entrega === 'FISICA' && f.sin_medida && f.estado === 'PENDIENTE') {
                    <mat-icon class="regla" matTooltip="Faltan tallas en su ficha"
                      >straighten</mat-icon
                    >
                  }
                  {{ f.detalleTexto }}
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="detalleTexto" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="fechaTexto"
                headerText="Fecha entrega"
                width="120"
                [allowFiltering]="false"
              />
              <e-column field="entregado_por" headerText="Registró" width="160">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="entregado_por" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="actasTexto" headerText="Acta" width="150">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="actasTexto" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
              <e-column field="estado_label" headerText="Estado" width="130">
                <ng-template #template let-f>
                  <span class="estado" [class]="f.clase">{{ f.estado_label }}</span>
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna
                    campo="estado_label"
                    tipo="lista"
                    [opciones]="opcionesEstado"
                    [filtros]="filtros"
                  />
                </ng-template>
              </e-column>
              <e-column
                headerText="Acciones"
                width="230"
                [allowFiltering]="false"
                [allowSorting]="false"
              >
                <ng-template #template let-f>
                  <button
                    mat-icon-button
                    type="button"
                    [matTooltip]="editable() ? 'Registrar entrega' : 'Ver entrega'"
                    [attr.aria-label]="
                      (editable() ? 'Registrar entrega de ' : 'Ver entrega de ') + f.nombre
                    "
                    (click)="$event.stopPropagation(); abrirEntrega(f)"
                  >
                    <mat-icon>{{ editable() ? 'edit' : 'visibility' }}</mat-icon>
                  </button>
                  <button
                    mat-icon-button
                    type="button"
                    matTooltip="Descargar el acta (la genera el ERP clásico)"
                    [attr.aria-label]="'Descargar el acta de ' + f.nombre"
                    [disabled]="f.estado !== 'ENTREGADO' || !f.tiene_acta || ocupado()"
                    (click)="$event.stopPropagation(); descargar(f, 'acta')"
                  >
                    <mat-icon>picture_as_pdf</mat-icon>
                  </button>
                  <button
                    mat-icon-button
                    type="button"
                    matTooltip="Descargar el acta firmada"
                    [attr.aria-label]="'Descargar el acta firmada de ' + f.nombre"
                    [disabled]="!f.acta_firmada || ocupado()"
                    (click)="$event.stopPropagation(); descargar(f, 'firmada')"
                  >
                    <mat-icon>draw</mat-icon>
                  </button>
                  @if (d.puede_registrar) {
                    <button
                      mat-icon-button
                      type="button"
                      [matTooltip]="
                        f.acta_firmada ? 'Reemplazar el acta firmada' : 'Subir el acta firmada'
                      "
                      [attr.aria-label]="'Subir el acta firmada de ' + f.nombre"
                      [disabled]="f.estado !== 'ENTREGADO' || ocupado()"
                      (click)="$event.stopPropagation(); elegirActa(f, archivo)"
                    >
                      <mat-icon>upload_file</mat-icon>
                    </button>
                  }
                  <button
                    mat-icon-button
                    type="button"
                    [matTooltip]="f.devoluciones ? 'Devoluciones' : 'Registrar devolución'"
                    [attr.aria-label]="'Devoluciones de ' + f.nombre"
                    [disabled]="f.estado !== 'ENTREGADO' || f.forma_entrega !== 'FISICA'"
                    (click)="$event.stopPropagation(); devolucion.set(f.rowid)"
                  >
                    <mat-icon [class.hecho]="f.devoluciones">undo</mat-icon>
                  </button>
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
      }

      @if (entregaAbierta(); as id) {
        <erp-dotacion-entrega
          [idEntrega]="id"
          [info]="d"
          [editable]="editable()"
          [valorDefecto]="periodo()?.valor_defecto ?? '0'"
          (cerrar)="entregaAbierta.set(null)"
          (guardada)="alGuardarEntrega($event.mensaje)"
        />
      }
      @if (devolucion(); as id) {
        <erp-dotacion-devoluciones
          [idEntrega]="id"
          [info]="d"
          [puede]="d.puede_registrar"
          (cerrar)="devolucion.set(null)"
          (cambio)="recargarPeriodo()"
        />
      }
      @if (formularioPeriodo(); as f) {
        <erp-panel-lateral
          [titulo]="f.rowid ? 'Cambiar periodo' : 'Abrir periodo de entrega'"
          subtitulo="Dotación"
          (cerrar)="formularioPeriodo.set(null)"
        >
          <div class="formulario">
            @if (!f.rowid) {
              @if (d.sugeridas.length) {
                <mat-form-field>
                  <mat-label>Fecha límite sugerida</mat-label>
                  <mat-select
                    name="sugerida"
                    [ngModel]="f.fecha"
                    (ngModelChange)="f.fecha = $event; f.label = nombre($event)"
                  >
                    @for (s of d.sugeridas; track s.fecha) {
                      <mat-option [value]="s.fecha"
                        >{{ fecha(s.fecha) }} — {{ s.label }}</mat-option
                      >
                    }
                  </mat-select>
                  <mat-hint>Las fechas de la configuración que aún no tienen periodo.</mat-hint>
                </mat-form-field>
              }
              <mat-form-field>
                <mat-label>Fecha límite</mat-label>
                <input
                  matInput
                  type="date"
                  name="fecha"
                  [ngModel]="f.fecha"
                  (ngModelChange)="f.fecha = $event; f.label = nombre($event)"
                />
                <mat-hint>También puede escribir otra fecha.</mat-hint>
              </mat-form-field>
            }
            <mat-form-field>
              <mat-label>Nombre</mat-label>
              <input matInput name="label" maxlength="100" [(ngModel)]="f.label" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Valor por persona para vale o tarjeta</mat-label>
              <input matInput erpMoneda name="valor" [(ngModel)]="f.valor" />
              <mat-hint
                >Se propone en cada entrega con vale o tarjeta; se puede cambiar persona por
                persona.</mat-hint
              >
            </mat-form-field>
            @if (f.rowid) {
              <mat-form-field>
                <mat-label>Nota</mat-label>
                <textarea
                  matInput
                  name="note"
                  rows="2"
                  maxlength="255"
                  [(ngModel)]="f.note"
                ></textarea>
              </mat-form-field>
            } @else {
              <p class="pista">
                Al abrirlo se arma la lista con quienes tienen derecho a esa fecha (salario,
                antigüedad y tipo de contrato) y los elementos de su grupo con sus tallas.
              </p>
            }
            @if (errorPanel(); as e) {
              <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
            }
            <div class="acciones">
              <button
                mat-flat-button
                type="button"
                erpAtajo="G"
                [disabled]="ocupado()"
                (click)="guardarPeriodo(f)"
              >
                <mat-icon>{{ f.rowid ? 'save' : 'add' }}</mat-icon>
                {{ f.rowid ? 'Guardar' : 'Abrir periodo' }}
              </button>
            </div>
            @if (ocupado()) {
              <mat-progress-bar mode="indeterminate" />
            }
          </div>
        </erp-panel-lateral>
      }
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    :host {
      gap: 0.5rem;
      min-height: 0;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .periodo {
      width: 26rem;
      max-width: 100%;
    }
    .espacio {
      flex: 1;
    }
    .pista {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .aviso,
    .alerta {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      padding: 0.5rem 0.75rem;
    }
    .aviso {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .alerta {
      color: #9a5b00;
      background: color-mix(in srgb, #9a5b00 10%, transparent);
    }
    .vacio {
      padding: 2rem 1rem;
      text-align: center;
      border: 1px dashed var(--mat-sys-outline-variant);
      border-radius: 0.75rem;
    }
    .vacio h3 {
      margin: 0 0 0.25rem;
    }
    .indicadores {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
      gap: 0.75rem;
    }
    .indicador {
      display: flex;
      flex-direction: column;
      padding: 0.5rem 0.9rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0.5rem;
    }
    .indicador .etiqueta {
      font-size: 0.75rem;
      font-weight: 600;
      text-transform: uppercase;
      color: var(--mat-sys-on-surface-variant);
    }
    .indicador strong {
      font-size: 1.4rem;
    }
    .avance {
      height: 0.35rem;
      margin-top: 0.3rem;
      border-radius: 0.2rem;
      background: var(--mat-sys-surface-variant);
      overflow: hidden;
    }
    .avance div {
      height: 100%;
      background: var(--erp-exito);
    }
    .seleccion {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
    }
    .seleccion .fecha {
      width: 11rem;
    }
    .regla {
      vertical-align: middle;
      font-size: 1.1rem;
      height: 1.1rem;
      width: 1.1rem;
      color: #9a5b00;
    }
    .hecho {
      color: var(--erp-exito);
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.5rem 0;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class DotacionEntregas implements OnInit {
  private readonly api = inject(NominaDotacionApi);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly sesion = inject(SesionService);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly info = signal<InfoPeriodosDotacion | null>(null);
  protected readonly periodo = signal<PeriodoDotacion | null>(null);
  protected readonly entregas = signal<EntregaDotacion[]>([]);
  protected readonly seleccion = signal<EntregaDotacion[]>([]);
  protected readonly entregaAbierta = signal<number | null>(null);
  protected readonly devolucion = signal<number | null>(null);
  protected readonly formularioPeriodo = signal<FormularioPeriodo | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly sinTablas = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly filtros = new FiltrosGrilla();
  protected readonly hoy = new Date().toLocaleDateString('sv-SE');
  protected fechaVarias = this.hoy;
  /** Entrega a la que se sube el acta firmada (el archivo se elige después). */
  private actaPara: EntregaDotacion | null = null;

  protected readonly textoPeriodo = textoPeriodo;
  protected readonly fecha = fechaCorta;
  protected readonly nombre = nombrePeriodo;
  protected readonly esAdmin = computed(() => !!this.sesion.usuario()?.admin);
  protected readonly abierto = computed(() => this.periodo()?.estado === 'ABIERTO');
  protected readonly editable = computed(() => !!this.info()?.puede_registrar && this.abierto());
  protected readonly avance = computed(() => {
    const p = this.periodo();
    return p ? avancePeriodo(p) : 0;
  });
  protected readonly firmadas = computed(
    () => this.entregas().filter((e) => e.acta_firmada).length,
  );
  protected readonly pendientesSeleccionadas = computed(() =>
    this.seleccion().filter((e) => e.estado === 'PENDIENTE'),
  );
  protected readonly filas = computed<Fila[]>(() =>
    this.entregas().map((e) => ({
      ...e,
      detalleTexto: detalleEntrega(e),
      fechaTexto: e.fecha_entrega ? fechaCorta(e.fecha_entrega) : '',
      actasTexto: textoActas(e),
      clase: claseEstado(e.estado),
    })),
  );
  protected readonly filtradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly opcionesEstado: OpcionFiltro[] = [
    { valor: 'Pendiente', texto: 'Pendiente' },
    { valor: 'Entregado', texto: 'Entregado' },
    { valor: 'No entregado', texto: 'No entregado' },
  ];
  protected readonly opcionesForma = computed<OpcionFiltro[]>(() =>
    (this.info()?.formas ?? []).map((o) => ({ valor: o.label, texto: o.label })),
  );
  /** Doble clic abre la ficha del usuario (allí, Perfil de Nómina → Dotación). */
  protected readonly urlFicha = (f: EntregaDotacion): string | null =>
    f.fk_user ? '/v/usuarios/' + f.fk_user : null;

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  /** Periodos y listas; deja elegido `elegir`, el actual o el primero abierto. */
  async cargar(elegir?: number): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    this.sinTablas.set(null);
    let d: InfoPeriodosDotacion;
    try {
      d = await this.api.periodosDotacion();
      this.info.set(d);
    } catch (e) {
      if (esSinTablas(e)) this.sinTablas.set(mensajeDeError(e));
      else this.error.set(mensajeDeError(e));
      this.ocupado.set(false);
      return;
    }
    this.ocupado.set(false);
    const id =
      elegir ??
      this.periodo()?.rowid ??
      (d.periodos.find((p) => p.estado === 'ABIERTO') ?? d.periodos[0])?.rowid;
    if (id && d.periodos.some((p) => p.rowid === id)) await this.cargarPeriodo(id);
    else {
      this.periodo.set(null);
      this.entregas.set([]);
    }
  }

  async cargarPeriodo(id: number): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.entregasDotacion(id);
      if (this.periodo()?.rowid !== id) this.grilla()?.clearSelection();
      this.periodo.set(r.periodo);
      this.entregas.set(r.entregas);
      // Los conteos de la lista de periodos cambian con cada registro.
      this.info.update((d) =>
        d ? { ...d, periodos: d.periodos.map((p) => (p.rowid === id ? r.periodo : p)) } : d,
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected recargarPeriodo(): void {
    const p = this.periodo();
    if (p) void this.cargarPeriodo(p.rowid);
  }

  protected contarSeleccion(): void {
    this.seleccion.set((this.grilla()?.getSelectedRecords() ?? []) as EntregaDotacion[]);
  }

  protected alClicFila(e: { rowData?: unknown }): void {
    const f = e.rowData as EntregaDotacion | undefined;
    if (f && !this.ocupado()) this.abrirEntrega(f);
  }

  protected abrirEntrega(f: EntregaDotacion): void {
    this.devolucion.set(null);
    this.entregaAbierta.set(f.rowid);
  }

  protected async alGuardarEntrega(mensaje: string): Promise<void> {
    this.entregaAbierta.set(null);
    this.snack.open(mensaje, 'Cerrar', { duration: 4000 });
    await this.cargar();
  }

  /* ─────────────── Periodos ─────────────── */

  protected nuevoPeriodo(): void {
    const d = this.info();
    if (!d) return;
    const s = fechaPropuesta(d.sugeridas, this.hoy);
    this.errorPanel.set(null);
    this.formularioPeriodo.set({
      rowid: null,
      fecha: s?.fecha ?? '',
      label: s?.label ?? '',
      valor: '0',
      note: '',
    });
  }

  protected editarPeriodo(p: PeriodoDotacion): void {
    this.errorPanel.set(null);
    this.formularioPeriodo.set({
      rowid: p.rowid,
      fecha: p.fecha_limite,
      label: p.label,
      valor: p.valor_defecto,
      note: p.note ?? '',
    });
  }

  protected async guardarPeriodo(f: FormularioPeriodo): Promise<void> {
    if (!f.rowid && !/^\d{4}-\d{2}-\d{2}$/.test(f.fecha)) {
      this.errorPanel.set('Elija la fecha límite del periodo.');
      return;
    }
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      if (f.rowid) {
        await this.api.guardarPeriodoDotacion({
          rowid: f.rowid,
          label: f.label.trim(),
          valor_defecto: f.valor || '0',
          note: f.note,
        });
        this.formularioPeriodo.set(null);
        this.snack.open('Periodo guardado', 'Cerrar', { duration: 4000 });
        await this.cargar(f.rowid);
      } else {
        const r = await this.api.abrirPeriodoDotacion({
          fecha_limite: f.fecha,
          label: f.label.trim(),
          valor_defecto: f.valor || '0',
        });
        this.formularioPeriodo.set(null);
        this.snack.open(`Periodo abierto: ${r.agregados} personas con derecho`, 'Cerrar', {
          duration: 5000,
        });
        await this.cargar(r.rowid);
      }
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async actualizarLista(p: PeriodoDotacion): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: '¿Actualizar la lista?',
      mensaje:
        'Se vuelve a revisar quién tiene derecho a la fecha límite con la configuración actual. Las pendientes toman el grupo, la forma y las tallas de hoy; lo ya entregado no cambia.',
      aceptar: 'Actualizar',
    });
    if (!si) return;
    await this.accion(async () => {
      const c = await this.api.actualizarPeriodoDotacion(p.rowid);
      return `${c.agregados} agregadas, ${c.actualizados} actualizadas, ${c.quitados} quitadas`;
    }, p.rowid);
  }

  protected async cambiarEstado(p: PeriodoDotacion, estado: 'ABIERTO' | 'CERRADO'): Promise<void> {
    const cerrar = estado === 'CERRADO';
    const si = await confirmar(this.dialogo, {
      titulo: cerrar ? '¿Cerrar el periodo?' : '¿Reabrir el periodo?',
      mensaje: cerrar
        ? (p.pendientes ? `Quedan ${p.pendientes} pendientes; seguirán así. ` : '') +
          'Un periodo cerrado solo se consulta.'
        : 'Se podrán registrar y cambiar entregas otra vez.',
      aceptar: cerrar ? 'Cerrar' : 'Reabrir',
    });
    if (!si) return;
    await this.accion(async () => {
      await this.api.estadoPeriodoDotacion(p.rowid, estado);
      return cerrar ? 'Periodo cerrado' : 'Periodo reabierto';
    }, p.rowid);
  }

  protected async eliminarPeriodo(p: PeriodoDotacion): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: `Eliminar "${p.label}"`,
      mensaje: 'Solo se puede si no tiene entregas registradas.',
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    const ok = await this.accion(async () => {
      await this.api.eliminarPeriodoDotacion(p.rowid);
      return 'Periodo eliminado';
    });
    if (ok) {
      this.periodo.set(null);
      await this.cargar();
    }
  }

  /** Ejecuta una acción del periodo, avisa y recarga. */
  private async accion(fn: () => Promise<string>, recargar?: number): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const mensaje = await fn();
      this.snack.open(mensaje, 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
    if (recargar) await this.cargar(recargar);
    return true;
  }

  /* ─────────────── Varias a la vez ─────────────── */

  protected async entregarSeleccionadas(): Promise<void> {
    const pend = this.pendientesSeleccionadas();
    if (!pend.length || !this.fechaVarias) return;
    const si = await confirmar(this.dialogo, {
      titulo: `Marcar ${pend.length} ${pend.length === 1 ? 'entrega' : 'entregas'}`,
      mensaje: `Se registran como entregadas el ${fechaCorta(this.fechaVarias)}. Física: con todos los elementos de su grupo y las tallas de su ficha. Vale o tarjeta: con el emisor y valor que ya tienen.`,
      aceptar: 'Marcar entregadas',
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.registrarVariasDotacion(
        pend.map((e) => e.rowid),
        this.fechaVarias,
      );
      this.grilla()?.clearSelection();
      if (r.omitidas.length) {
        void confirmar(this.dialogo, {
          titulo: `${r.hechas} registradas, ${r.omitidas.length} sin registrar`,
          mensaje: 'Regístrelas una por una con el lápiz:',
          detalles: r.omitidas.map((o) => `${o.nombre}: ${o.motivo}`),
          aceptar: 'Entendido',
          cancelar: null,
          icono: 'warning',
        });
      } else {
        this.snack.open(`${r.hechas} entregas registradas`, 'Cerrar', { duration: 4000 });
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
    await this.cargar();
  }

  /* ─────────────── Actas ─────────────── */

  protected async descargar(f: EntregaDotacion, cual: 'acta' | 'firmada'): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.descargarActaDotacion(f.rowid, cual);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected elegirActa(f: EntregaDotacion, entrada: HTMLInputElement): void {
    this.actaPara = f;
    entrada.value = '';
    entrada.click();
  }

  protected async subirActa(entrada: HTMLInputElement): Promise<void> {
    const archivo = entrada.files?.[0];
    const f = this.actaPara;
    this.actaPara = null;
    if (!archivo || !f) return;
    if (archivo.size > MAX_ACTA) {
      this.error.set('El archivo pesa más de 10 MB.');
      return;
    }
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.subirActaFirmadaDotacion(f.rowid, archivo.name, await leerBase64(archivo));
      this.snack.open(`Acta firmada de ${f.nombre} guardada`, 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return;
    } finally {
      this.ocupado.set(false);
    }
    this.recargarPeriodo();
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filtradas().map((f) => ({
        cedula: f.cedula,
        nombre: f.nombre,
        cargo: f.cargo,
        grupo: f.grupo,
        forma_label: f.forma_label,
        detalleTexto: f.detalleTexto,
        fechaTexto: f.fechaTexto,
        entregado_por: f.entregado_por,
        actasTexto: f.actasTexto,
        estado_label: f.estado_label,
      })),
      `nomina-dotacion-${this.periodo()?.fecha_limite ?? 'entregas'}`,
    );
  }
}
