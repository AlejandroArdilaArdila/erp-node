import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  type OnInit,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { HttpClient } from '@angular/common/http';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { descargarArchivo } from '../../../nucleo/descargar-archivo';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { DocumentosFicha } from '../../../nucleo/pestanas-ficha';
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { EgresoNomina } from '../egresos/egreso-nomina';
import { EnvioDesprendibles } from '../desprendibles/envio-desprendibles';
import { ValidacionNomina } from './validacion-nomina';
import { type EmpleadoLiquidacion, type EstadoLiquidacion, type LiquidacionNomina, NominaLiquidacionApi, ORDENABLES_DETALLE, type ResultadoValidarNomina } from './liquidacion-api';
import { NominaEgresosApi } from '../egresos/egresos-api';

interface Fila {
  t_rowid: number;
  t_ref: string;
  fullname: string;
  ue_cedula: string;
  t_fk_user: number;
  t_fecha_liquidacion: Date | null;
  t_dias_trabajados: number | null;
  t_total_devengado: number | null;
  totalExtras: number | null;
  t_bono: number | null;
  t_salud: number | null;
  t_pension: number | null;
  t_fondo_solidaridad: number | null;
  t_retencion: number | null;
  t_total_deducido: number | null;
  t_total_neto: number | null;
}

const num = (t: string | null) => (t === null || t === '' ? null : Number(t));
const aFila = (e: EmpleadoLiquidacion): Fila => ({
  t_rowid: e.t_rowid,
  t_ref: e.t_ref ?? '',
  fullname: e.fullname ?? '',
  ue_cedula: e.ue_cedula ?? '',
  t_fk_user: e.t_fk_user,
  t_fecha_liquidacion: aFecha(e.t_fecha_liquidacion),
  t_dias_trabajados: num(e.t_dias_trabajados),
  t_total_devengado: num(e.t_total_devengado),
  totalExtras: num(e.totalExtras),
  t_bono: num(e.t_bono),
  t_salud: num(e.t_salud),
  t_pension: num(e.t_pension),
  t_fondo_solidaridad: num(e.t_fondo_solidaridad),
  t_retencion: num(e.t_retencion),
  t_total_deducido: num(e.t_total_deducido),
  t_total_neto: num(e.t_total_neto),
});

/** Totales de la liquidación (llx_liquidaciones_totales) que se muestran, en orden. */
const TOTALES: Array<[string, string]> = [
  ['salariosdevengados', 'Salarios devengados'],
  ['auxtransporte', 'Auxilio de transporte'],
  ['totalhorasextras', 'Horas extra'],
  ['salud', 'Salud'],
  ['pensiontotal', 'Pensión'],
  ['fondosdesolidaridad', 'Fondo de solidaridad'],
  ['retenciones', 'Retención en la fuente'],
  ['otrasdeducciones', 'Otras deducciones'],
  ['pagosnetos', 'Neto pagado'],
];

const pesos = (t: string | null | undefined) =>
  t === null || t === undefined || t === ''
    ? '—'
    : '$ ' + Number(t).toLocaleString('es-CO', { maximumFractionDigits: 2 });

/**
 * Detalle de una liquidación (el desplegable del listado de liquidador_list.php): totales y
 * empleados (detalleNomina). Sin validar, se puede quitar un empleado o eliminar la liquidación
 * (nomina.liquidador.delete), y validarla y contabilizarla; validada, revertir la contabilización
 * (nomina.liquidador.write).
 */
@Component({
  selector: 'erp-detalle-liquidacion',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    EgresoNomina,
    EnvioDesprendibles,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    DocumentosFicha,
    PanelLateral,
    ValidacionNomina,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="resumen">
      <div>
        <span>Periodo</span>
        <strong>{{ fecha(liquidacion().llt_fechainicio) }} — {{ fecha(liquidacion().llt_fechafin) }}</strong>
      </div>
      <div>
        <span>Fecha de pago</span><strong>{{ fecha(liquidacion().llt_fecha_pago) }}</strong>
      </div>
      <div><span>Centro de costo</span><strong>{{ liquidacion().llt_centro_costo }}</strong></div>
      @for (t of totales(); track t.clave) {
        <div [class.neto]="t.clave === 'pagosnetos'">
          <span>{{ t.etiqueta }}</span><strong>{{ t.valor }}</strong>
        </div>
      }
    </section>
    <div class="descargas">
      <button mat-stroked-button type="button" erpAtajo="X" [disabled]="descargando()" (click)="descargar('excel')">
        <mat-icon>table_view</mat-icon> Excel
      </button>
      <button mat-stroked-button type="button" erpAtajo="Q" [disabled]="descargando()" (click)="descargar('pdf')">
        <mat-icon>picture_as_pdf</mat-icon> PDF resumen
      </button>
      <button mat-stroked-button type="button" erpAtajo="D" [disabled]="descargando()" (click)="descargar('desprendibles')">
        <mat-icon>folder_zip</mat-icon> Desprendibles (ZIP)
      </button>
      <button
        mat-stroked-button
        type="button"
        erpAtajo="Z"
        [disabled]="descargando() || seleccionados() === 0"
        (click)="desprendiblesElegidos()"
      >
        <mat-icon>checklist</mat-icon> Desprendibles elegidos ({{ seleccionados() }})
      </button>
      @if (puedeEnviar()) {
        <button mat-stroked-button type="button" erpAtajo="B" (click)="correo.set(!correo())">
          <mat-icon>forward_to_inbox</mat-icon> Enviar por correo
        </button>
      }
      @if (descargando()) {
        <span class="ayuda">Generando…</span>
      }
    </div>
    @if (correo()) {
      <erp-envio-desprendibles [idNomina]="liquidacion().llt_rowid" (cerrar)="correo.set(false)" />
    }
    @if (egreso()) {
      <erp-egreso-nomina
        [idNomina]="liquidacion().llt_rowid"
        (cerrar)="egreso.set(false)"
        (pagado)="c.cargar()"
      />
    }
    @if (validacion()) {
      <erp-validacion-nomina
        [idNomina]="liquidacion().llt_rowid"
        (cerrar)="validacion.set(false)"
        (validada)="alValidar($event)"
      />
    }
    @if (documentos(); as d) {
      <erp-panel-lateral
        titulo="Documentos"
        [subtitulo]="d.t_ref + ' · ' + d.fullname"
        (cerrar)="documentos.set(null)"
      >
        <erp-documentos-ficha [base]="'/api/web/nomina/desprendibles/' + d.t_rowid" />
      </erp-panel-lateral>
    }
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="nomina-liquidacion-empleados"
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
        [urlFila]="urlFila"
        [selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"
        (rowSelected)="contarSeleccion()"
        (rowDeselected)="contarSeleccion()"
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
          <e-column type="checkbox" width="50" />
          <e-column field="t_rowid" [isPrimaryKey]="true" headerText="Id" width="80" [visible]="false" [allowFiltering]="false" />
          <e-column field="t_ref" headerText="Referencia" width="170" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="t_ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fullname" headerText="Empleado" width="220">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fullname" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="ue_cedula" headerText="Cédula" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ue_cedula" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="t_dias_trabajados" headerText="Días" width="90" textAlign="Right">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="t_dias_trabajados" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="t_total_devengado" headerText="Devengado" width="150" textAlign="Right" format="N2">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="t_total_devengado" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="totalExtras" headerText="Extras" width="130" textAlign="Right" format="N2" [allowSorting]="false" [allowFiltering]="false" [visible]="false" />
          <e-column field="t_bono" headerText="Bonificación" width="140" textAlign="Right" format="N2" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="t_bono" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="t_salud" headerText="Salud" width="130" textAlign="Right" format="N2">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="t_salud" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="t_pension" headerText="Pensión" width="130" textAlign="Right" format="N2">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="t_pension" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="t_fondo_solidaridad" headerText="Fondo solidaridad" width="150" textAlign="Right" format="N2" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="t_fondo_solidaridad" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="t_retencion" headerText="Retención" width="130" textAlign="Right" format="N2" [allowSorting]="false" [allowFiltering]="false" [visible]="false" />
          <e-column field="t_total_deducido" headerText="Total deducido" width="140" textAlign="Right" format="N2" [allowSorting]="false" [allowFiltering]="false" />
          <e-column field="t_total_neto" headerText="Neto" width="150" textAlign="Right" format="N2">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="t_total_neto" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column headerText="" width="60" [allowFiltering]="false" [allowSorting]="false">
            <ng-template #template let-f>
              <button
                mat-icon-button
                type="button"
                matTooltip="Desprendible de pago"
                (click)="$event.stopPropagation(); descargarDesprendible(f)"
              >
                <mat-icon>receipt_long</mat-icon>
              </button>
              <button
                mat-icon-button
                type="button"
                matTooltip="Documentos"
                [attr.aria-label]="'Documentos de la liquidación de ' + f.fullname"
                (click)="$event.stopPropagation(); documentos.set(f)"
              >
                <mat-icon>folder_open</mat-icon>
              </button>
            </ng-template>
          </e-column>
          <e-column
            headerText=""
            width="70"
            [visible]="puedeBorrar()"
            [allowFiltering]="false"
            [allowSorting]="false"
          >
            <ng-template #template let-f>
              <button
                mat-icon-button
                type="button"
                matTooltip="Quitar al empleado de la liquidación"
                (click)="$event.stopPropagation(); quitar(f)"
              >
                <mat-icon>person_remove</mat-icon>
              </button>
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
    <div class="acciones">
      <span class="ayuda">
        @if (liquidacion().llt_status === 2) {
          Validada y contabilizada.
        }
      </span>
      @if (puedeValidar() && !validacion()) {
        <button mat-flat-button type="button" erpAtajo="V" (click)="validacion.set(true)">
          <mat-icon>task_alt</mat-icon> Validar y contabilizar
        </button>
      }
      @if (puedeRevertir() && !egreso()) {
        <button mat-flat-button type="button" erpAtajo="G" (click)="egreso.set(true)">
          <mat-icon>payments</mat-icon> Egreso de nómina
        </button>
      }
      @if (puedeRevertir()) {
        <button mat-stroked-button type="button" [disabled]="revirtiendo()" (click)="anularEgresos()">
          <mat-icon>block</mat-icon> Anular egresos
        </button>
      }
      @if (puedeRevertir()) {
        <button mat-stroked-button type="button" class="peligro" [disabled]="revirtiendo()" (click)="revertir()">
          <mat-icon>undo</mat-icon> Revertir contabilización
        </button>
      }
      @if (puedeAbrir()) {
        <button
          mat-stroked-button
          type="button"
          (click)="abrirLiquidador.emit(liquidacion().llt_rowid)"
        >
          <mat-icon>{{ liquidacion().llt_status === 2 ? 'visibility' : 'edit' }}</mat-icon>
          {{ liquidacion().llt_status === 2 ? 'Ver en el liquidador' : 'Editar en el liquidador' }}
        </button>
      }
      @if (puedeBorrar()) {
        <button mat-stroked-button type="button" class="peligro" (click)="eliminar()">
          <mat-icon>delete</mat-icon> Eliminar liquidación
        </button>
      }
    </div>
  `,
  styles:
    ESTILOS_GRILLA +
    `
    :host {
      min-height: 32rem;
    }
    .resumen {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
      gap: 0.5rem;
    }
    .resumen div {
      display: flex;
      flex-direction: column;
      padding: 0.4rem 0.6rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .resumen span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen strong {
      text-align: right;
    }
    .resumen .neto strong {
      color: var(--mat-sys-primary);
    }
    .descargas {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
    }
    .acciones {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 1rem;
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
  `,
})
export class DetalleLiquidacion implements OnInit {
  private readonly api = inject(NominaLiquidacionApi);
  private readonly apiEgresos = inject(NominaEgresosApi);
  private readonly sesion = inject(SesionService);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  readonly liquidacion = input.required<LiquidacionNomina>();
  /** Abrir con el panel de validar y contabilizar (acción Validar del listado). */
  readonly validarAlAbrir = input(false);
  /** Abrir con el panel del egreso de nómina (acción Egreso del listado). */
  readonly egresoAlAbrir = input(false);
  readonly eliminada = output<void>();
  /** Abrir esta liquidación en el liquidador web (editar, o ver si está validada). */
  readonly abrirLiquidador = output<number>();
  /** Cambió el estado (validada: 2, revertida: 1). */
  readonly cambiada = output<EstadoLiquidacion>();

  protected readonly error = signal<string | null>(null);
  protected readonly descargando = signal(false);
  /** Filas marcadas con la casilla (para el ZIP de desprendibles elegidos). */
  protected readonly seleccionados = signal(0);
  /** Fila cuyos documentos están abiertos en el panel. */
  protected readonly documentos = signal<Fila | null>(null);
  /** El formulario para enviar los desprendibles por correo abierto. */
  protected readonly correo = signal(false);
  /** Solo nóminas liquidadas (validadas), como Dolibarr. */
  protected readonly puedeEnviar = computed(
    () => this.liquidacion().llt_status === 2 && this.sesion.tiene('nomina.liquidador.write'),
  );
  private readonly http = inject(HttpClient);
  private readonly datos = signal<Record<string, string | null> | null>(null);
  protected readonly totales = computed(() => {
    const d = this.datos();
    return TOTALES.map(([clave, etiqueta]) => ({ clave, etiqueta, valor: pesos(d?.[clave]) }));
  });
  protected readonly puedeAbrir = computed(() => this.sesion.tiene('nomina.liquidador.write'));
  /** El panel del egreso de nómina abierto. */
  protected readonly egreso = signal(false);
  /** El panel para validar y contabilizar abierto. */
  protected readonly validacion = signal(false);
  protected readonly revirtiendo = signal(false);
  protected readonly puedeValidar = computed(
    () => this.liquidacion().llt_status === 1 && this.sesion.tiene('nomina.liquidador.write'),
  );
  protected readonly puedeRevertir = computed(
    () => this.liquidacion().llt_status === 2 && this.sesion.tiene('nomina.liquidador.write'),
  );
  /** Sin validar y con permiso de borrar (como el listado de Dolibarr). */
  protected readonly puedeBorrar = computed(
    () => this.liquidacion().llt_status !== 2 && this.sesion.tiene('nomina.liquidador.delete'),
  );

  protected readonly c = new CargadorGrilla<EmpleadoLiquidacion, Fila>(
    (q) => this.api.empleadosLiquidacion(this.liquidacion().llt_rowid, q),
    aFila,
    ORDENABLES_DETALLE,
  );

  constructor() {
    inject(Syncfusion).preparar();
    let primera = true;
    effect(() => {
      this.c.filtros.filtros();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  async ngOnInit(): Promise<void> {
    if (this.validarAlAbrir() && this.puedeValidar()) this.validacion.set(true);
    if (this.egresoAlAbrir() && this.puedeRevertir()) this.egreso.set(true);
    void this.c.cargar({ skip: 0, take: 100, sorted: [{ name: 'fullname', direction: 'ascending' }] });
    try {
      this.datos.set(await this.api.totalLiquidacion(this.liquidacion().llt_rowid));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private async bajar(url: string): Promise<void> {
    this.descargando.set(true);
    this.error.set(null);
    try {
      await descargarArchivo(this.http, url);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.descargando.set(false);
    }
  }

  protected descargar(que: 'excel' | 'pdf' | 'desprendibles'): Promise<void> {
    return this.bajar(`/api/web/nomina/nominas/${this.liquidacion().llt_rowid}/${que}`);
  }

  protected contarSeleccion(): void {
    this.seleccionados.set(this.grilla()?.getSelectedRecords().length ?? 0);
  }

  /** ZIP con los desprendibles de las filas marcadas (POST desprendibles/zip). */
  protected desprendiblesElegidos(): Promise<void> {
    const ids = ((this.grilla()?.getSelectedRecords() ?? []) as Fila[]).map((f) => f.t_rowid);
    return this.bajarPost('/api/web/nomina/desprendibles/zip', { ids });
  }

  private async bajarPost(url: string, cuerpo: unknown): Promise<void> {
    this.descargando.set(true);
    this.error.set(null);
    try {
      await descargarArchivo(this.http, url, cuerpo);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.descargando.set(false);
    }
  }

  protected descargarDesprendible(f: Fila): Promise<void> {
    return this.bajar(
      `/api/web/nomina/nominas/${this.liquidacion().llt_rowid}/empleados/${f.t_rowid}/desprendible`,
    );
  }

  protected fecha(t: string | null): string {
    const d = aFecha(t);
    return d ? d.toLocaleDateString('es-CO') : '—';
  }

  /** Doble clic: la ficha del empleado. */
  protected readonly urlFila = (f: Fila): string | null => '/v/usuarios/' + f.t_fk_user;

  protected async quitar(f: Fila): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Quitar empleado',
      mensaje: `¿Quitar a ${f.fullname} de esta liquidación con todo su detalle?`,
      aceptar: 'Quitar',
      peligro: true,
    });
    if (!si) return;
    try {
      await this.api.eliminarFilaEmpleado(f.t_rowid);
      this.aviso.open('Empleado quitado de la liquidación', 'Cerrar', { duration: 4000 });
      void this.c.cargar();
      this.datos.set(await this.api.totalLiquidacion(this.liquidacion().llt_rowid));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async eliminar(): Promise<void> {
    const l = this.liquidacion();
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar liquidación',
      mensaje: `¿Eliminar la liquidación ${l.llt_ref ?? l.llt_rowid} con todos sus empleados? Queda en el historial.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    try {
      await this.api.eliminarLiquidacion(l.llt_rowid);
      this.aviso.open('Liquidación eliminada', 'Cerrar', { duration: 4000 });
      this.eliminada.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected alValidar(r: ResultadoValidarNomina): void {
    this.validacion.set(false);
    const n = r.advertencias?.length ?? 0;
    this.aviso.open(
      `Liquidación validada y contabilizada${n ? ` (${n} advertencia(s))` : ''}`,
      'Cerrar',
      { duration: 6000 },
    );
    if (n) this.error.set(r.advertencias?.join(' · ') ?? null);
    this.cambiada.emit(2);
  }

  /** Anular los egresos vigentes de la liquidación (anularEgresosNomina). */
  protected async anularEgresos(): Promise<void> {
    const l = this.liquidacion();
    const si = await confirmar(this.dialogo, {
      titulo: 'Anular egresos de nómina',
      mensaje: `¿Anular todos los comprobantes de egreso vigentes de ${l.llt_ref ?? l.llt_rowid}? Cada uno se anula con su asiento contrario y su movimiento de banco, y los empleados vuelven a quedar por pagar.`,
      aceptar: 'Anular egresos',
      peligro: true,
    });
    if (!si) return;
    this.revirtiendo.set(true);
    this.error.set(null);
    try {
      const r = await this.apiEgresos.anularEgresosNomina(l.llt_rowid);
      if (r.status === 1) this.aviso.open(r.msg, 'Cerrar', { duration: 6000 });
      else this.error.set(r.msg);
      void this.c.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.revirtiendo.set(false);
    }
  }

  protected async revertir(): Promise<void> {
    const l = this.liquidacion();
    const si = await confirmar(this.dialogo, {
      titulo: 'Revertir contabilización',
      mensaje: `¿Borrar el asiento de ${l.llt_ref ?? l.llt_rowid} y volver la liquidación a Activa? No se puede si ya tiene egresos o pagos a entidades del mes.`,
      aceptar: 'Revertir',
      peligro: true,
    });
    if (!si) return;
    this.revirtiendo.set(true);
    this.error.set(null);
    try {
      const r = await this.api.revertirNomina(l.llt_rowid);
      if (r.status !== 1) {
        this.error.set(r.msg);
        return;
      }
      this.aviso.open(r.msg, 'Cerrar', { duration: 5000 });
      this.cambiada.emit(1);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.revirtiendo.set(false);
    }
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, `nomina-${this.liquidacion().llt_ref ?? 'liquidacion'}`, aFila);
  }
}
