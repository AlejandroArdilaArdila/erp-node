import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  type Signal,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTabsModule } from '@angular/material/tabs';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { Syncfusion } from '../../nucleo/syncfusion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type DatosResolucion,
  type GrupoResoluciones,
  type Resolucion,
  ResolucionesApi,
  type TipoResolucion,
} from './resoluciones-api';

/** Fila de la grilla de un tipo: textos para filtrar y la resolución original para las acciones. */
type FilaResolucion = Resolucion & {
  uso: string;
  claveTecnica: string;
  estado: string;
  original: Resolucion;
};

const VACIA = (): DatosResolucion => ({
  prefijo: '',
  resolucion: '',
  claveTecnica: '',
  tipoFactura: 1,
  desde: null,
  hasta: null,
  fechaDesde: '',
  fechaHasta: '',
  infoQr: '',
});

/** Pestaña de la página: un tipo de facturación con su documento y sus notas crédito. */
interface Seccion {
  clave: string;
  titulo: string;
  icono: string;
  /** Interruptor que la habilita (FACTURA_*); null = siempre disponible. */
  constante: string | null;
  /** Tipos de resolución: el documento y sus notas crédito (id de la pestaña de integros). */
  tipos: number[];
  /** Tipos que solo se muestran si ya tienen resoluciones (notas débito: el ERP no las emite). */
  opcionales?: number[];
}

const SECCIONES: readonly Seccion[] = [
  {
    clave: 'factura',
    titulo: 'Factura',
    icono: 'receipt_long',
    constante: 'FACTURA_ELECTRONICA',
    tipos: [1, 3],
    opcionales: [4],
  },
  { clave: 'pos', titulo: 'POS', icono: 'point_of_sale', constante: 'FACTURA_POS', tipos: [2, 6] },
  {
    clave: 'precuenta',
    titulo: 'Precuenta',
    icono: 'request_quote',
    constante: 'FACTURA_BORRADOR',
    tipos: [7, 8],
  },
  {
    clave: 'soporte',
    titulo: 'Documento soporte',
    icono: 'description',
    constante: null,
    tipos: [5, 9],
  },
];

/**
 * Resoluciones de facturación (solo administradores; reemplaza custom/integros/admin/
 * setupFacturacion.php y la copia de integrospos). Arriba, los interruptores Factura, POS y
 * Precuenta (con el color con que el POS muestra cada tipo); cada uno habilita su pestaña. Cada
 * pestaña tiene los consecutivos del documento y los de sus notas crédito (Documento soporte: sus
 * notas de ajuste), cada uno en una grilla que reparte el alto disponible (clave
 * `resoluciones-tipo-<id>`; filtro por columna, ordenar, vista, exportar). Crear y editar en un
 * panel lateral; activar, desactivar y eliminar (si no tiene documentos ni cajas) en la columna de
 * acciones. Atajos: N nueva resolución del documento, D nueva nota crédito; en el panel, G guardar.
 */
@Component({
  selector: 'erp-resoluciones',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTabsModule,
    MatTooltipModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>verified</mat-icon> Resoluciones de facturación</h1>
      <div class="interruptores">
        @for (s of conInterruptor; track s.clave) {
          @let p = pos()[s.constante!];
          <div class="interruptor" [class.encendido]="p?.activo">
            <mat-slide-toggle
              [checked]="!!p?.activo"
              (change)="guardarPos(s.constante!, $event.checked, p?.color ?? '#000000ff')"
              [disabled]="ocupado()"
              [matTooltip]="'Habilita ' + s.titulo + ' en el POS y su pestaña'"
              >{{ s.titulo }}</mat-slide-toggle
            >
            @if (p?.activo) {
              <input
                type="color"
                [value]="p!.color.slice(0, 7)"
                [matTooltip]="'Color con que el POS muestra ' + s.titulo"
                (change)="
                  guardarPos(s.constante!, true, $any($event.target).value + p!.color.slice(7, 9))
                "
              />
            }
          </div>
        }
      </div>
    </header>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    <mat-tab-group
      class="pestanas"
      animationDuration="0ms"
      mat-stretch-tabs="false"
      [selectedIndex]="pestana()"
      (selectedIndexChange)="pestana.set($event)"
    >
      @for (s of secciones; track s.clave) {
        <mat-tab [disabled]="!habilitada(s)">
          <ng-template mat-tab-label>
            <mat-icon class="icono-pestana">{{ s.icono }}</mat-icon> {{ s.titulo }}
            @if (!habilitada(s)) {
              <small class="apagada">(inactiva)</small>
            }
          </ng-template>
          <ng-template matTabContent>
            <div class="bloques">
              @for (t of tiposDe(s); track t.id; let primero = $first) {
                <section class="bloque">
                  <div class="titulo-tipo">
                    <h3>{{ t.nombre }}</h3>
                    <button
                      mat-stroked-button
                      [erpAtajo]="primero ? 'N' : 'D'"
                      (click)="nueva(t)"
                      [disabled]="ocupado()"
                    >
                      <mat-icon>add</mat-icon> Nueva
                    </button>
                  </div>
                  <ejs-grid
                    [erpVistaGrilla]="'resoluciones-tipo-' + t.id"
                    #vista="vistaGrilla"
                    [dataSource]="filasDe(t.id)"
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
                    (rowDataBound)="marcarFila($event)"
                    (recordDoubleClick)="editar(t, $any($event.rowData).original)"
                  >
                    <ng-template #toolbarTemplate>
                      <erp-barra-grilla
                        [vista]="vista"
                        [filtrosActivos]="filtrosDe(t.id).filtros().size"
                        [exportable]="true"
                        [ocupado]="ocupado()"
                        (excel)="exportar(vista, t, 'excel')"
                        (csv)="exportar(vista, t, 'csv')"
                        (recargar)="cargar()"
                        (quitarFiltros)="filtrosDe(t.id).limpiar()"
                      />
                    </ng-template>
                    <e-columns>
                      <e-column field="prefijo" headerText="Prefijo" width="110">
                        <ng-template #template let-r
                          ><strong>{{ r.prefijo }}</strong></ng-template
                        >
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="prefijo"
                            tipo="texto"
                            [filtros]="filtrosDe(t.id)"
                          />
                        </ng-template>
                      </e-column>
                      <e-column field="resolucion" headerText="Resolución" width="170">
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="resolucion"
                            tipo="texto"
                            [filtros]="filtrosDe(t.id)"
                          />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="desde"
                        headerText="Desde"
                        width="110"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-r>{{ numero(r.desde) }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="desde"
                            tipo="numero"
                            [filtros]="filtrosDe(t.id)"
                          />
                        </ng-template>
                      </e-column>
                      <e-column
                        field="hasta"
                        headerText="Hasta"
                        width="110"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-r>{{ numero(r.hasta) }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="hasta"
                            tipo="numero"
                            [filtros]="filtrosDe(t.id)"
                          />
                        </ng-template>
                      </e-column>
                      @if (t.fechas) {
                        <e-column field="fechaHasta" headerText="Vigencia" width="210">
                          <ng-template #template let-r>
                            <span [class.vencida]="vencida(r)">
                              {{ fecha(r.fechaDesde) }} – {{ fecha(r.fechaHasta) }}
                              @if (vencida(r)) {
                                <small>vencida</small>
                              }
                            </span>
                          </ng-template>
                          <ng-template #filterTemplate>
                            <erp-filtro-columna
                              campo="fechaHasta"
                              tipo="fecha"
                              [filtros]="filtrosDe(t.id)"
                            />
                          </ng-template>
                        </e-column>
                      }
                      <e-column field="uso" headerText="Uso" width="90">
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="uso"
                            tipo="lista"
                            [filtros]="filtrosDe(t.id)"
                            [opciones]="opcionesUso"
                          />
                        </ng-template>
                      </e-column>
                      @if (t.claveTecnica) {
                        <e-column field="claveTecnica" headerText="Clave técnica" width="130">
                          <ng-template #filterTemplate>
                            <erp-filtro-columna
                              campo="claveTecnica"
                              tipo="lista"
                              [filtros]="filtrosDe(t.id)"
                              [opciones]="opcionesClave"
                            />
                          </ng-template>
                        </e-column>
                      }
                      <e-column field="estado" headerText="Estado" width="110">
                        <ng-template #template let-r>
                          <span class="chip" [class.activa]="r.activa">{{ r.estado }}</span>
                        </ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna
                            campo="estado"
                            tipo="lista"
                            [filtros]="filtrosDe(t.id)"
                            [opciones]="opcionesEstado"
                          />
                        </ng-template>
                      </e-column>
                      <e-column
                        headerText=""
                        width="150"
                        textAlign="Center"
                        [allowFiltering]="false"
                        [allowSorting]="false"
                        [allowReordering]="false"
                        [showInColumnChooser]="false"
                      >
                        <ng-template #template let-r>
                          <span class="acciones">
                            <button
                              mat-icon-button
                              type="button"
                              matTooltip="Editar"
                              (click)="editar(t, r.original)"
                              [disabled]="ocupado()"
                            >
                              <mat-icon>edit</mat-icon>
                            </button>
                            <button
                              mat-icon-button
                              type="button"
                              [matTooltip]="r.activa ? 'Desactivar' : 'Activar'"
                              (click)="activar(t, r.original)"
                              [disabled]="ocupado()"
                            >
                              <mat-icon>{{ r.activa ? 'toggle_on' : 'toggle_off' }}</mat-icon>
                            </button>
                            <button
                              mat-icon-button
                              type="button"
                              matTooltip="Eliminar"
                              (click)="eliminar(t, r.original)"
                              [disabled]="ocupado()"
                            >
                              <mat-icon>delete</mat-icon>
                            </button>
                          </span>
                        </ng-template>
                      </e-column>
                    </e-columns>
                  </ejs-grid>
                </section>
              }
            </div>
          </ng-template>
        </mat-tab>
      }
    </mat-tab-group>

    @if (enEdicion(); as t) {
      <erp-panel-lateral
        [titulo]="(editando()?.id ? 'Editar resolución' : 'Nueva resolución') + ' · ' + t.nombre"
        [subtitulo]="seccionDe(t.id)?.titulo ?? ''"
        (cerrar)="editando.set(null)"
      >
        <form class="formulario" (ngSubmit)="guardar(t)">
          <mat-form-field>
            <mat-label>Prefijo</mat-label>
            <input matInput name="prefijo" [(ngModel)]="d.prefijo" maxlength="10" required />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Número de resolución</mat-label>
            <input
              matInput
              name="resolucion"
              [(ngModel)]="d.resolucion"
              inputmode="numeric"
              required
            />
          </mat-form-field>
          <div class="fila">
            <mat-form-field>
              <mat-label>Desde</mat-label>
              <input
                matInput
                class="numero"
                type="number"
                name="desde"
                [(ngModel)]="d.desde"
                min="0"
                required
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Hasta</mat-label>
              <input
                matInput
                class="numero"
                type="number"
                name="hasta"
                [(ngModel)]="d.hasta"
                min="0"
                required
              />
            </mat-form-field>
          </div>
          <mat-form-field>
            <mat-label>Uso</mat-label>
            <mat-select name="tipoFactura" [(ngModel)]="d.tipoFactura">
              <mat-option [value]="1">ERP</mat-option>
              <mat-option [value]="2">POS</mat-option>
            </mat-select>
          </mat-form-field>
          @if (t.fechas) {
            <div class="fila">
              <mat-form-field>
                <mat-label>Vigente desde</mat-label>
                <input
                  matInput
                  type="date"
                  name="fechaDesde"
                  [(ngModel)]="d.fechaDesde"
                  [required]="!t.fechasOpcionales"
                />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Vigente hasta</mat-label>
                <input
                  matInput
                  type="date"
                  name="fechaHasta"
                  [(ngModel)]="d.fechaHasta"
                  [required]="!t.fechasOpcionales"
                />
              </mat-form-field>
            </div>
          }
          @if (t.claveTecnica) {
            <mat-form-field>
              <mat-label>Clave técnica</mat-label>
              <input
                matInput
                type="password"
                autocomplete="off"
                name="claveTecnica"
                [(ngModel)]="d.claveTecnica"
                [placeholder]="editando()?.id ? 'Guardada: escriba otra para cambiarla' : ''"
              />
            </mat-form-field>
          }
          @if (t.infoQr) {
            <mat-form-field>
              <mat-label>Información del QR</mat-label>
              <input matInput name="infoQr" [(ngModel)]="d.infoQr" maxlength="255" />
            </mat-form-field>
          }
          <div class="botones">
            <button mat-button type="button" (click)="editando.set(null)">Cancelar</button>
            <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado()">
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
        </form>
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 30rem;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1.5rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .interruptores {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-left: auto;
    }
    .interruptor {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      min-height: 2.5rem;
      padding: 0 0.75rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .interruptor.encendido {
      border-color: var(--mat-sys-primary);
    }
    .interruptor input {
      width: 2.2rem;
      height: 1.6rem;
      padding: 0;
      border: 1px solid var(--mat-sys-outline-variant);
      cursor: pointer;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      margin: 0;
      color: var(--mat-sys-error);
    }
    /* Las pestañas y sus grillas ocupan todo el alto y el ancho disponibles */
    .pestanas {
      flex: 1;
      min-height: 0;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-wrapper {
      flex: 1;
      min-height: 0;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      height: 100%;
      box-sizing: border-box;
      padding-top: 0.75rem;
      overflow: hidden;
    }
    .icono-pestana {
      margin-right: 0.4rem;
    }
    .apagada {
      margin-left: 0.3rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .bloques {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      height: 100%;
      min-height: 0;
    }
    .bloque {
      display: flex;
      flex-direction: column;
      flex: 1 1 0;
      min-height: 12rem;
    }
    .bloque ejs-grid {
      flex: 1;
      min-height: 0;
    }
    .titulo-tipo {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      margin-bottom: 0.3rem;
    }
    h3 {
      margin: 0;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .acciones {
      display: inline-flex;
      white-space: nowrap;
    }
    /* Resolución inactiva: la fila en tono apagado (rowDataBound). */
    ejs-grid ::ng-deep .e-row.inactiva .e-rowcell {
      color: var(--mat-sys-on-surface-variant);
    }
    .vencida {
      color: var(--mat-sys-error);
    }
    .vencida small {
      margin-left: 0.3rem;
      font-weight: 600;
    }
    .chip {
      padding: 0.1rem 0.5rem;
      font-size: 0.78rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .chip.activa {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      padding: 0.5rem 0;
    }
    .fila {
      display: flex;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 0;
    }
    .numero {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
  `,
})
export class ResolucionesPagina implements OnInit {
  private readonly api = inject(ResolucionesApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  protected readonly grupos = signal<GrupoResoluciones[]>([]);
  protected readonly pos = signal<Record<string, { activo: boolean; color: string }>>({});
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Resolución en edición (id null = nueva) del tipo. */
  protected readonly editando = signal<{ tipo: number; id: number | null } | null>(null);
  protected d: DatosResolucion = VACIA();
  private readonly hoy = new Date().toLocaleDateString('sv-SE');
  protected readonly secciones = SECCIONES;
  protected readonly conInterruptor = SECCIONES.filter((s) => s.constante);
  /** Pestaña elegida; si su interruptor se apaga pasa a la primera habilitada. */
  protected readonly pestana = signal(0);
  /** Tipo de la resolución en edición. */
  protected readonly enEdicion = computed(() => {
    const e = this.editando();
    return e ? (this.tipos().find((t) => t.id === e.tipo) ?? null) : null;
  });
  private readonly tipos = computed(() => this.grupos().flatMap((g) => g.tipos));

  protected readonly opcionesUso: OpcionFiltro[] = [
    { valor: 'ERP', texto: 'ERP' },
    { valor: 'POS', texto: 'POS' },
  ];
  protected readonly opcionesClave: OpcionFiltro[] = [
    { valor: 'Registrada', texto: 'Registrada' },
    { valor: '—', texto: 'Sin registrar' },
  ];
  protected readonly opcionesEstado: OpcionFiltro[] = [
    { valor: 'Activa', texto: 'Activa' },
    { valor: 'Inactiva', texto: 'Inactiva' },
  ];
  /** Filtros y filas de la grilla de cada tipo (se crean al pintarla; el id del tipo es fijo). */
  private readonly filtrosTipo = new Map<number, FiltrosGrilla>();
  private readonly filasTipo = new Map<number, Signal<FilaResolucion[]>>();

  constructor() {
    inject(Syncfusion).preparar();
  }

  /** La pestaña está disponible: sin interruptor o con su interruptor encendido. */
  protected habilitada(s: Seccion): boolean {
    return !s.constante || this.pos()[s.constante]?.activo === true;
  }

  /** Tipos de la pestaña (los opcionales solo si ya tienen resoluciones). */
  protected tiposDe(s: Seccion): TipoResolucion[] {
    const todos = this.tipos();
    const opcionales = (s.opcionales ?? []).filter(
      (id) => (todos.find((t) => t.id === id)?.resoluciones.length ?? 0) > 0,
    );
    return [...s.tipos, ...opcionales]
      .map((id) => todos.find((t) => t.id === id))
      .filter((t): t is TipoResolucion => !!t);
  }

  protected seccionDe(idTipo: number): Seccion | undefined {
    return SECCIONES.find((s) => s.tipos.includes(idTipo) || s.opcionales?.includes(idTipo));
  }

  /** Si la pestaña elegida quedó inactiva, pasa a la primera habilitada. */
  private ajustarPestana(): void {
    if (this.habilitada(SECCIONES[this.pestana()]!)) return;
    const i = SECCIONES.findIndex((s) => this.habilitada(s));
    if (i >= 0) this.pestana.set(i);
  }

  protected filtrosDe(idTipo: number): FiltrosGrilla {
    let f = this.filtrosTipo.get(idTipo);
    if (!f) {
      f = new FiltrosGrilla();
      this.filtrosTipo.set(idTipo, f);
    }
    return f;
  }

  /** Filas del tipo (una lista estable mientras no cambien los datos ni los filtros). */
  protected filasDe(idTipo: number): FilaResolucion[] {
    let filas = this.filasTipo.get(idTipo);
    if (!filas) {
      const filtros = this.filtrosDe(idTipo);
      filas = computed(() => {
        const tipo = this.grupos()
          .flatMap((g) => g.tipos)
          .find((t) => t.id === idTipo);
        return (tipo?.resoluciones ?? [])
          .map((r) => ({
            ...r,
            uso: r.tipoFactura === 2 ? 'POS' : 'ERP',
            claveTecnica: r.tieneClaveTecnica ? 'Registrada' : '—',
            estado: r.activa ? 'Activa' : 'Inactiva',
            original: r,
          }))
          .filter((r) => filtros.cumple(r as unknown as Record<string, unknown>));
      });
      this.filasTipo.set(idTipo, filas);
    }
    return filas();
  }

  /** Resolución inactiva: fila apagada. */
  protected marcarFila(e: RowDataBoundEventArgs): void {
    e.row?.classList.toggle('inactiva', !(e.data as FilaResolucion).activa);
  }

  protected exportar(vista: VistaGrilla, t: TipoResolucion, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasDe(t.id).map(({ original: _o, ...r }) => ({
        ...r,
        fechaHasta: `${r.fechaDesde ?? ''} – ${r.fechaHasta ?? ''}`,
      })),
      `resoluciones-${t.nombre}`,
    );
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.ocupado.set(true);
    try {
      const [g, p] = await Promise.all([this.api.listar(), this.api.facturacion()]);
      this.grupos.set(g);
      this.pos.set(p);
      this.ajustarPestana();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected nueva(t: TipoResolucion): void {
    this.d = VACIA();
    this.editando.set({ tipo: t.id, id: null });
  }

  protected editar(t: TipoResolucion, r: Resolucion): void {
    this.d = {
      prefijo: r.prefijo,
      resolucion: r.resolucion,
      claveTecnica: '',
      tipoFactura: r.tipoFactura,
      desde: r.desde,
      hasta: r.hasta,
      fechaDesde: r.fechaDesde ?? '',
      fechaHasta: r.fechaHasta ?? '',
      infoQr: r.infoQr ?? '',
    };
    this.editando.set({ tipo: t.id, id: r.id });
  }

  private async hacer(accion: () => Promise<unknown>, mensaje: string): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await accion();
      this.aviso.open(mensaje, 'Cerrar', { duration: 3000 });
      await this.cargar();
      return true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(t: TipoResolucion): Promise<void> {
    const e = this.editando();
    if (!e) return;
    const ok = await this.hacer(
      () => (e.id ? this.api.editar(t.id, e.id, this.d) : this.api.crear(t.id, this.d)),
      e.id ? 'Resolución actualizada.' : 'Resolución creada.',
    );
    if (ok) this.editando.set(null);
  }

  protected activar(t: TipoResolucion, r: Resolucion): Promise<boolean> {
    return this.hacer(
      () => this.api.activar(t.id, r.id, !r.activa),
      r.activa ? 'Resolución desactivada.' : 'Resolución activada.',
    );
  }

  protected async eliminar(t: TipoResolucion, r: Resolucion): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar resolución',
      mensaje: `¿Eliminar la resolución ${r.prefijo} ${r.resolucion}? Si ya tiene documentos o cajas que la usan no se elimina: desactívela.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (si) await this.hacer(() => this.api.eliminar(t.id, r.id), 'Resolución eliminada.');
  }

  protected guardarPos(constante: string, activo: boolean, color: string): Promise<boolean> {
    return this.hacer(
      () => this.api.guardarFacturacion(constante, activo, color),
      'Guardado. Las cajas lo reciben en tiempo real.',
    );
  }

  protected vencida(r: Resolucion): boolean {
    return !!r.fechaHasta && r.fechaHasta < this.hoy;
  }

  protected numero(n: number): string {
    return n.toLocaleString('es-CO');
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [a, m, d] = t.split('-');
    return `${d}/${m}/${a}`;
  }
}
