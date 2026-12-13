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
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog } from '@angular/material/dialog';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { descargarArchivo } from '../../../nucleo/descargar-archivo';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { DetalleLiquidacion } from './detalle-liquidacion';
import { LiquidadorNomina } from '../liquidador/liquidador-nomina';
import { type EstadisticasNomina, type EstadoLiquidacion, type LiquidacionNomina, NominaLiquidacionApi, ORDENABLES_LIQUIDACIONES_NOMINA } from './liquidacion-api';

export const ESTADOS_LIQUIDACION: Record<EstadoLiquidacion, string> = {
  0: 'Borrador',
  1: 'Activa',
  2: 'Liquidada',
};

interface Fila {
  llt_rowid: number;
  llt_ref: string;
  llt_status: EstadoLiquidacion;
  estado: string;
  llt_tms: Date | null;
  llt_fechainicio: Date | null;
  llt_fechafin: Date | null;
  llt_fecha_pago: Date | null;
  llt_salariosdevengados: number | null;
  llt_pagosnetos: number | null;
  llt_centro_costo: string;
  original: LiquidacionNomina;
}

const num = (t: string | null) => (t === null || t === '' ? null : Number(t));
const aFila = (l: LiquidacionNomina): Fila => ({
  llt_rowid: l.llt_rowid,
  llt_ref: l.llt_ref ?? '',
  llt_status: l.llt_status,
  estado: ESTADOS_LIQUIDACION[l.llt_status] ?? String(l.llt_status),
  llt_tms: aFecha(l.llt_tms),
  llt_fechainicio: aFecha(l.llt_fechainicio),
  llt_fechafin: aFecha(l.llt_fechafin),
  llt_fecha_pago: aFecha(l.llt_fecha_pago),
  llt_salariosdevengados: num(l.llt_salariosdevengados),
  llt_pagosnetos: num(l.llt_pagosnetos),
  llt_centro_costo: l.llt_centro_costo,
  original: l,
});

const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

/**
 * Listado de nómina (reemplaza custom/nomina/liquidador_list.php): liquidaciones del año y mes con
 * las tarjetas por estado del año. Clic o Enter en una liquidación: panel con sus totales y sus
 * empleados. La columna Acciones repite las de Dolibarr: ver o editar en el liquidador, Excel, PDF,
 * desprendibles (ZIP), separar por centro de costo, validar, egreso de nómina, revertir y eliminar.
 *
 * "Nueva liquidación" abre el liquidador (liquidador-nomina.ts) en lugar del listado.
 *
 * Atajos: N nueva liquidación, A año, M mes (y los de la grilla).
 */
@Component({
  selector: 'erp-listado-nominas',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    DetalleLiquidacion,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    LiquidadorNomina,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (liquidando()) {
      <erp-liquidador-nomina [idLiquidacion]="idLiquidador()" (volver)="alVolver($event)" />
    } @else {
    <div class="cabecera-listado">
      @if (puedeLiquidar()) {
        <button mat-flat-button type="button" class="nueva" erpAtajo="N" (click)="abrirLiquidador(null)">
          <mat-icon>add</mat-icon> Nueva liquidación
        </button>
      }
      <mat-form-field class="corto">
        <mat-label>Año</mat-label>
        <mat-select erpAtajo="A" [ngModel]="anio()" (ngModelChange)="anio.set($event)">
          @for (a of anios; track a) {
            <mat-option [value]="a">{{ a }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field class="corto">
        <mat-label>Mes</mat-label>
        <mat-select erpAtajo="M" [ngModel]="mes()" (ngModelChange)="mes.set($event)">
          <mat-option [value]="0">Todos</mat-option>
          @for (m of meses; track $index) {
            <mat-option [value]="$index + 1">{{ m }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      @if (estadisticas(); as e) {
        <div class="tarjetas" aria-label="Liquidaciones del año">
          <div class="tarjeta"><span>Total</span><strong>{{ e.total }}</strong></div>
          <div class="tarjeta"><span>Borradores</span><strong>{{ e.borradores }}</strong></div>
          <div class="tarjeta"><span>Activas</span><strong>{{ e.activas }}</strong></div>
          <div class="tarjeta"><span>Liquidadas</span><strong>{{ e.liquidadas }}</strong></div>
          <div class="tarjeta ancha">
            <span>Neto liquidado {{ anio() }}</span><strong>$ {{ e.neto_liquidado }}</strong>
          </div>
        </div>
      }
    </div>
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="nomina-liquidaciones"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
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
        [selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"
        (rowSelected)="contarSeleccion()"
        (rowDeselected)="contarSeleccion()"
        (dataStateChange)="c.cargar($event)"
        [urlFila]="sinVentana"
        (clicFila)="abrir($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
            [ocupado]="c.exportando()"
            (excel)="exportar('excel')"
            (csv)="exportar('csv')"
            (recargar)="recargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          >
            <span class="seleccion">{{ seleccionados() }} elegidas</span>
            <button
              mat-stroked-button
              type="button"
              erpAtajo="Z"
              erpAtajoEtiqueta="ZIP con el PDF de cada liquidación elegida"
              [disabled]="seleccionados() === 0 || descargando()"
              (click)="descargarElegidas('zip')"
            >
              <mat-icon>folder_zip</mat-icon> PDF de cada una (ZIP)
            </button>
            <button
              mat-stroked-button
              type="button"
              erpAtajo="U"
              erpAtajoEtiqueta="Un solo PDF con las liquidaciones elegidas"
              [disabled]="seleccionados() === 0 || descargando()"
              (click)="descargarElegidas('pdf-combinado')"
            >
              <mat-icon>picture_as_pdf</mat-icon> PDF combinado
            </button>
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column type="checkbox" width="50" />
          <e-column field="llt_rowid" [isPrimaryKey]="true" headerText="ID" width="90" textAlign="Right" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="llt_rowid" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="llt_ref" headerText="Referencia" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="llt_ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="llt_status" headerText="Estado" width="130" textAlign="Center">
            <ng-template #template let-f>
              <span
                class="estado"
                [class.activo]="f.llt_status === 2"
                [class.alerta]="f.llt_status === 1"
                >{{ f.estado }}</span
              >
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="llt_status"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="opcionesEstado"
              />
            </ng-template>
          </e-column>
          <e-column
            field="llt_tms"
            headerText="Creación"
            width="140"
            type="date"
            format="dd/MM/yyyy"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="llt_tms" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="llt_fechainicio"
            headerText="Periodo inicio"
            width="140"
            type="date"
            format="dd/MM/yyyy"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="llt_fechainicio" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="llt_fechafin"
            headerText="Periodo fin"
            width="140"
            type="date"
            format="dd/MM/yyyy"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="llt_fechafin" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="llt_fecha_pago"
            headerText="Fecha de pago"
            width="140"
            type="date"
            format="dd/MM/yyyy"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="llt_fecha_pago" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="llt_salariosdevengados"
            headerText="Salarios devengados"
            width="170"
            textAlign="Right"
            format="N2"
            [visible]="false"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="llt_salariosdevengados"
                tipo="numero"
                [filtros]="c.filtros"
              />
            </ng-template>
          </e-column>
          <e-column
            field="llt_pagosnetos"
            headerText="Neto pagado"
            width="160"
            textAlign="Right"
            format="N2"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="llt_pagosnetos" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="llt_centro_costo" headerText="Centro de costo" width="190">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="llt_centro_costo" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column headerText="Acciones" width="340" [allowFiltering]="false" [allowSorting]="false">
            <ng-template #template let-f>
              <div class="acciones-fila">
                @if (puedeLiquidar()) {
                  <button
                    mat-icon-button
                    type="button"
                    [matTooltip]="f.llt_status === 2 ? 'Ver en el liquidador' : 'Editar en el liquidador'"
                    (click)="$event.stopPropagation(); abrirLiquidador(f.llt_rowid)"
                  >
                    <mat-icon>{{ f.llt_status === 2 ? 'visibility' : 'edit' }}</mat-icon>
                  </button>
                }
                <button mat-icon-button type="button" matTooltip="Descargar Excel" class="excel" [disabled]="descargando()" (click)="$event.stopPropagation(); descargar(f, 'excel')">
                  <mat-icon>table_view</mat-icon>
                </button>
                <button mat-icon-button type="button" matTooltip="Descargar PDF" class="pdf" [disabled]="descargando()" (click)="$event.stopPropagation(); descargar(f, 'pdf')">
                  <mat-icon>picture_as_pdf</mat-icon>
                </button>
                <button mat-icon-button type="button" matTooltip="Desprendibles de todos los empleados (ZIP)" [disabled]="descargando()" (click)="$event.stopPropagation(); descargar(f, 'desprendibles')">
                  <mat-icon>folder_zip</mat-icon>
                </button>
                @if (f.llt_status !== 2 && puedeLiquidar()) {
                  <button
                    mat-icon-button
                    type="button"
                    matTooltip="Separar por centro de costo"
                    (click)="$event.stopPropagation(); separar(f)"
                  >
                    <mat-icon>account_tree</mat-icon>
                  </button>
                }
                @if (f.llt_status === 1 && puedeLiquidar()) {
                  <button mat-icon-button type="button" matTooltip="Validar y contabilizar" class="validar" (click)="$event.stopPropagation(); validar(f)">
                    <mat-icon>task_alt</mat-icon>
                  </button>
                }
                @if (f.llt_status === 2 && puedeLiquidar()) {
                  <button
                    mat-icon-button
                    type="button"
                    matTooltip="Egreso de nómina"
                    class="egreso"
                    (click)="$event.stopPropagation(); pagarNomina(f)"
                  >
                    <mat-icon>payments</mat-icon>
                  </button>
                }
                @if (f.llt_status === 2 && puedeLiquidar()) {
                  <button mat-icon-button type="button" matTooltip="Revertir contabilización" (click)="$event.stopPropagation(); revertir(f)">
                    <mat-icon>undo</mat-icon>
                  </button>
                }
                @if (f.llt_status !== 2 && puedeBorrar()) {
                  <button mat-icon-button type="button" matTooltip="Eliminar liquidación" class="peligro" (click)="$event.stopPropagation(); eliminar(f)">
                    <mat-icon>delete</mat-icon>
                  </button>
                }
              </div>
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
    @if (abierta(); as l) {
      <erp-panel-lateral
        [titulo]="l.llt_ref || 'Liquidación ' + l.llt_rowid"
        [subtitulo]="'Liquidación de nómina · ' + estados[l.llt_status]"
        (cerrar)="abierta.set(null)"
      >
        @for (x of [l]; track x.llt_rowid) {
          <erp-detalle-liquidacion
            [liquidacion]="x"
            [validarAlAbrir]="validarAlAbrir()"
            [egresoAlAbrir]="egresoAlAbrir()"
            (eliminada)="eliminada()"
            (cambiada)="cambiada(x, $event)"
            (abrirLiquidador)="abrirLiquidador($event)"
          />
        }
      </erp-panel-lateral>
    }
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    .seleccion {
      margin-right: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .cabecera-listado {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      gap: 0 1rem;
    }
    .corto {
      width: 9rem;
    }
    .nueva {
      margin: 0.5rem 0 1.25rem;
    }
    .tarjetas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      flex: 1;
      justify-content: flex-end;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      min-width: 7rem;
      padding: 0.4rem 0.75rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .tarjeta.ancha {
      min-width: 12rem;
    }
    .acciones-fila {
      display: flex;
      align-items: center;
    }
    .acciones-fila .excel mat-icon {
      color: var(--erp-exito);
    }
    .acciones-fila .pdf mat-icon,
    .acciones-fila .peligro mat-icon {
      color: var(--mat-sys-error);
    }
    .acciones-fila .egreso mat-icon {
      color: var(--erp-exito);
    }
    .acciones-fila .validar mat-icon {
      color: var(--erp-info);
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.1rem;
      text-align: right;
    }
  `,
})
export class ListadoNominas implements OnInit {
  private readonly api = inject(NominaLiquidacionApi);
  private readonly sesion = inject(SesionService);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly estados = ESTADOS_LIQUIDACION;
  /** El liquidador abierto (en vez del listado). */
  protected readonly liquidando = signal(false);
  /** La liquidación guardada que se abrió en el liquidador (null: una nueva). */
  protected readonly idLiquidador = signal<number | null>(null);
  protected readonly puedeLiquidar = computed(() => this.sesion.tiene('nomina.liquidador.write'));
  protected readonly puedeBorrar = computed(() => this.sesion.tiene('nomina.liquidador.delete'));
  /** El panel se abrió desde la acción Validar de la fila: abre el panel de validación. */
  protected readonly validarAlAbrir = signal(false);
  /** El panel se abrió desde la acción Egreso de la fila: abre el panel del egreso. */
  protected readonly egresoAlAbrir = signal(false);
  protected readonly descargando = signal(false);
  /** Liquidaciones marcadas con la casilla. */
  protected readonly seleccionados = signal(0);
  private readonly http = inject(HttpClient);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  protected readonly meses = MESES;
  private readonly hoy = new Date();
  protected readonly anios = Array.from({ length: 8 }, (_, i) => this.hoy.getFullYear() + 1 - i);
  protected readonly anio = signal(this.hoy.getFullYear());
  protected readonly mes = signal(0);
  protected readonly estadisticas = signal<EstadisticasNomina | null>(null);
  protected readonly abierta = signal<LiquidacionNomina | null>(null);
  protected readonly opcionesEstado: OpcionFiltro[] = ([0, 1, 2] as const).map((v) => ({
    valor: String(v),
    texto: ESTADOS_LIQUIDACION[v],
  }));
  private readonly periodo = computed(() => ({ anio: this.anio(), mes: this.mes() }));

  protected readonly c = new CargadorGrilla<LiquidacionNomina, Fila>(
    (q) => this.api.liquidacionesNomina(this.anio(), this.mes(), q),
    aFila,
    ORDENABLES_LIQUIDACIONES_NOMINA,
  );
  protected readonly sinVentana = (): string | null => null;

  constructor() {
    inject(Syncfusion).preparar();
    let primera = true;
    effect(() => {
      this.c.filtros.filtros();
      this.periodo();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
    effect(() => {
      const anio = this.anio();
      untracked(() => void this.cargarEstadisticas(anio));
    });
  }

  ngOnInit(): void {
    void this.c.cargar({
      skip: 0,
      take: 50,
      sorted: [{ name: 'llt_fechainicio', direction: 'descending' }],
    });
  }

  private async cargarEstadisticas(anio: number): Promise<void> {
    try {
      this.estadisticas.set(await this.api.estadisticas(anio));
    } catch {
      this.estadisticas.set(null);
    }
  }

  protected recargar(): void {
    void this.c.cargar();
    void this.cargarEstadisticas(this.anio());
  }

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) {
      this.validarAlAbrir.set(false);
      this.egresoAlAbrir.set(false);
      this.abierta.set(f.original);
    }
  }

  protected contarSeleccion(): void {
    this.seleccionados.set(this.grilla()?.getSelectedRecords().length ?? 0);
  }

  /** Varias liquidaciones: ZIP con el PDF de cada una o un solo PDF (web/nomina/exportaciones). */
  protected async descargarElegidas(que: 'zip' | 'pdf-combinado'): Promise<void> {
    const ids = ((this.grilla()?.getSelectedRecords() ?? []) as Fila[]).map((f) => f.llt_rowid);
    if (!ids.length) return;
    this.descargando.set(true);
    try {
      await descargarArchivo(this.http, `/api/web/nomina/exportaciones/${que}`, { ids });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    } finally {
      this.descargando.set(false);
    }
  }

  protected async descargar(f: Fila, que: 'excel' | 'pdf' | 'desprendibles'): Promise<void> {
    this.descargando.set(true);
    try {
      await descargarArchivo(this.http, `/api/web/nomina/nominas/${f.llt_rowid}/${que}`);
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    } finally {
      this.descargando.set(false);
    }
  }

  /** Validar: el panel de la liquidación con la validación (simulación primero) abierta. */
  /** Egreso de nómina: el panel de la liquidación con el egreso abierto. */
  protected pagarNomina(f: Fila): void {
    this.validarAlAbrir.set(false);
    this.egresoAlAbrir.set(true);
    this.abierta.set(f.original);
  }

  protected validar(f: Fila): void {
    this.egresoAlAbrir.set(false);
    this.validarAlAbrir.set(true);
    this.abierta.set(f.original);
  }

  /** Separar por centro de costo padre: vista previa (grupos o errores) y confirmación. */
  protected async separar(f: Fila): Promise<void> {
    const ref = f.llt_ref || String(f.llt_rowid);
    try {
      const p = await this.api.previaSeparacion(f.llt_rowid);
      if (!p.puede) {
        await confirmar(this.dialogo, {
          titulo: `No se puede separar ${ref}`,
          mensaje: (p.errores ?? []).join(' '),
          aceptar: 'Entendido',
          cancelar: null,
        });
        return;
      }
      const grupos = (p.grupos ?? [])
        .map((g) => `${g.ref} (${g.titulo}: ${g.empleados} empleado(s))`)
        .join('; ');
      const si = await confirmar(this.dialogo, {
        titulo: 'Separar por centro de costo',
        mensaje: `${ref} se separará en ${p.grupos?.length ?? 0} liquidación(es): ${grupos}. Los empleados se mueven con sus valores, sin recalcular, y ${ref} desaparece (queda en el historial).`,
        aceptar: 'Separar',
      });
      if (!si) return;
      const r = await this.api.separarPorCentroCosto(f.llt_rowid);
      this.aviso.open(r.puede ? (r.msg ?? 'Separada') : (r.errores ?? []).join(' '), 'Cerrar', {
        duration: 6000,
      });
      this.recargar();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    }
  }

  protected async revertir(f: Fila): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Revertir contabilización',
      mensaje: `¿Borrar el asiento de ${f.llt_ref || f.llt_rowid} y volver la liquidación a Activa? No se puede si ya tiene egresos o pagos a entidades del mes.`,
      aceptar: 'Revertir',
      peligro: true,
    });
    if (!si) return;
    try {
      const r = await this.api.revertirNomina(f.llt_rowid);
      this.aviso.open(r.msg, 'Cerrar', { duration: 6000 });
      if (r.status === 1) this.recargar();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    }
  }

  protected async eliminar(f: Fila): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar liquidación',
      mensaje: `¿Eliminar la liquidación ${f.llt_ref || f.llt_rowid} con todos sus empleados? Queda en el historial.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    try {
      await this.api.eliminarLiquidacion(f.llt_rowid);
      this.aviso.open('Liquidación eliminada', 'Cerrar', { duration: 4000 });
      this.recargar();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    }
  }

  protected abrirLiquidador(id: number | null): void {
    this.abierta.set(null);
    this.idLiquidador.set(id);
    this.liquidando.set(true);
  }

  protected alVolver(guardada: boolean): void {
    this.liquidando.set(false);
    if (guardada) this.recargar();
  }

  /** Validada o revertida: el panel sigue abierto con el estado nuevo y el listado se recarga. */
  protected cambiada(l: LiquidacionNomina, status: EstadoLiquidacion): void {
    this.abierta.set({ ...l, llt_status: status });
    this.recargar();
  }

  protected eliminada(): void {
    this.abierta.set(null);
    this.recargar();
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'nomina-liquidaciones', (l) => {
      const { original: _o, llt_status: _s, ...f } = aFila(l);
      return f;
    });
  }
}
