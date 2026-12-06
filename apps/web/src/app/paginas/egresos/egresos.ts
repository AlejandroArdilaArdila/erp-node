import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  ResizeService,
  type RowDataBoundEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { ComprasApi, type EgresoRegistrado } from '../compras/compras-api';
import { PagoAProveedor } from '../compras/pago-a-proveedor';
import { formatoPesos } from '../terceros/formato-tercero';
import { AnticipoForm } from './anticipo-form';
import { EgresoLibreForm } from './egreso-libre-form';
import {
  type EgresoFicha,
  type EgresoFila,
  type EgresoLibreRegistrado,
  EgresosApi,
  ORDENABLES_EGRESO,
} from './egresos-api';

const TIPOS: Record<EgresoFila['tipo'], string> = {
  pago: 'Pago',
  anticipo: 'Anticipo',
  libre: 'Libre',
};
const ESTADOS: Record<EgresoFila['estado'], string> = {
  borrador: 'Borrador',
  validado: 'Validado',
  anulado: 'Anulado',
};
const TIPOS_FILTRO: OpcionFiltro[] = [
  { valor: '1', texto: 'Pago' },
  { valor: '2', texto: 'Anticipo' },
  { valor: '3', texto: 'Libre' },
];
const ESTADOS_FILTRO: OpcionFiltro[] = [
  { valor: '0', texto: 'Borrador' },
  { valor: '10', texto: 'Validado' },
  { valor: '20', texto: 'Anulado' },
];

type FilaGrilla = Omit<EgresoFila, 'valor'> & {
  valor: number;
  tipoTexto: string;
  estadoTexto: string;
};

type Panel = { modo: 'nuevo'; que: 'libre' | 'anticipo' | 'pago' } | { modo: 'ficha'; id: number };

/**
 * Comprobantes de egreso (reemplaza contabilidad_list.php?action=egresos): listado del servidor de
 * todos los tipos y orígenes, con filtros por columna, total del valor filtrado y exportar; clic o
 * Enter en un egreso → ficha en el panel con medios de pago, facturas, líneas y asiento.
 *
 * Gestionar: pago a proveedor (una o varias facturas), anticipo y egreso libre nuevos; anular un
 * libre o anticipo validado, un pago simple de facturas o un borrador que dejó integros. Los que
 * generó Nómina o Gastos y viáticos se gestionan allí (la ficha lo dice).
 *
 * Corrige integros: el tipo Libre se muestra y se filtra (integros lo pintaba como "Anticipo").
 *
 * Teclas: P pago a proveedor, T anticipo, N egreso libre; en la ficha X anular, Esc cierra.
 */
@Component({
  selector: 'erp-egresos',
  imports: [
    AnticipoForm,
    Atajo,
    BarraGrilla,
    EgresoLibreForm,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    PagoAProveedor,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>outbox</mat-icon> Comprobantes de egreso</h1>
      <span class="espacio"></span>
      @if (puedePagar()) {
        <button
          mat-stroked-button
          erpAtajo="P"
          erpAtajoEtiqueta="Pago a proveedor"
          (click)="nuevo('pago')"
        >
          <mat-icon>payments</mat-icon> Pago a proveedor
        </button>
      }
      <button
        mat-stroked-button
        erpAtajo="T"
        erpAtajoEtiqueta="Nuevo anticipo"
        (click)="nuevo('anticipo')"
      >
        <mat-icon>savings</mat-icon> Nuevo anticipo
      </button>
      <button mat-flat-button erpAtajo="N" (click)="nuevo('libre')">
        <mat-icon>add</mat-icon> Nuevo egreso libre
      </button>
    </header>
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div
      class="contenedor-grilla"
      [class.cargando]="c.cargando()"
      (keydown.enter)="abrirSeleccionado()"
    >
      <ejs-grid
        #grilla
        erpVistaGrilla="egresos"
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
        (rowDataBound)="marcarFila($event)"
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
          <e-column field="ref" headerText="Referencia" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fecha" headerText="Fecha" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tercero" headerText="Tercero" width="240">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipoTexto" headerText="Tipo" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="tipo"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="tiposFiltro"
              />
            </ng-template>
          </e-column>
          <e-column field="valor" headerText="Valor" width="150" textAlign="Right">
            <ng-template #template let-fila>
              {{ pesos(fila.valor) }}
              @if (fila.saldo !== null) {
                <span class="pista">saldo {{ pesos(fila.saldo) }}</span>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="valor" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="medioPago" headerText="Medio de pago" width="200">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="medioPago" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estadoTexto" headerText="Estado" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna
                campo="estado"
                tipo="lista"
                [filtros]="c.filtros"
                [opciones]="estadosFiltro"
              />
            </ng-template>
          </e-column>
          <e-column field="observacion" headerText="Observación" width="280">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="observacion" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="creador" headerText="Creador" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="creador" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaModificacion" headerText="Modificado" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaModificacion" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="modificador" headerText="Modificador" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="modificador" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
    <p class="pie">
      Total de lo filtrado ({{ c.datos().count }} egresos):
      <strong>{{ pesos(valorTotal()) }}</strong>
    </p>

    @if (panel(); as pn) {
      @if (pn.modo === 'nuevo') {
        <erp-panel-lateral
          [titulo]="tituloNuevo[pn.que]"
          subtitulo="Comprobante de egreso"
          (cerrar)="panel.set(null)"
        >
          @switch (pn.que) {
            @case ('libre') {
              <erp-egreso-libre-form
                (registrado)="alRegistrar($event)"
                (cancelar)="panel.set(null)"
              />
            }
            @case ('anticipo') {
              <erp-anticipo-form (registrado)="alRegistrar($event)" (cancelar)="panel.set(null)" />
            }
            @case ('pago') {
              <erp-pago-a-proveedor (registrado)="alPagar($event)" (cancelar)="panel.set(null)" />
            }
          }
        </erp-panel-lateral>
      } @else {
        <erp-panel-lateral
          [titulo]="ficha()?.ref ?? 'Comprobante de egreso'"
          subtitulo="Comprobante de egreso"
          (cerrar)="panel.set(null)"
        >
          @if (errorPanel(); as m) {
            <div class="error" role="alert"><mat-icon>error</mat-icon> {{ m }}</div>
          }
          @if (ficha(); as e) {
            <p class="estado">
              <span class="chip" [class]="e.estado">{{ estados[e.estado] }}</span>
              <span>{{ tipos[e.tipo] }}</span>
              <span class="tenue">· {{ e.fecha }}</span>
              @if (e.creador) {
                <span class="tenue">· creado {{ e.fechaCreacion }} por {{ e.creador }}</span>
              }
              @if (e.modificador) {
                <span class="tenue">
                  · modificado {{ e.fechaModificacion }} por {{ e.modificador }}
                </span>
              }
            </p>
            <dl class="datos">
              <dt>Tercero</dt>
              <dd>{{ e.tercero ?? '—' }} <span class="tenue">({{ e.tipoTercero }})</span></dd>
              <dt>Valor</dt>
              <dd class="num-izq">
                {{ pesos(e.valor) }}
                @if (e.saldo !== null) {
                  <span class="tenue">· saldo por aplicar {{ pesos(e.saldo) }}</span>
                }
              </dd>
              @if (e.observacion) {
                <dt>Observación</dt>
                <dd>{{ e.observacion }}</dd>
              }
            </dl>
            @if (e.bloqueo) {
              <p class="bloqueo"><mat-icon>lock</mat-icon> {{ e.bloqueo }}</p>
            }
            <div class="acciones">
              <span class="espacio"></span>
              @if (anulable(e)) {
                <button
                  mat-stroked-button
                  class="peligro"
                  erpAtajo="X"
                  [disabled]="ocupado()"
                  (click)="anular(e)"
                >
                  <mat-icon>block</mat-icon>
                  {{ e.estado === 'borrador' ? 'Anular borrador' : 'Anular' }}
                </button>
              }
            </div>

            @if (e.medios.length) {
              <h3>Medios de pago</h3>
              <table class="tabla">
                <tbody>
                  @for (m of e.medios; track $index) {
                    <tr>
                      <td>{{ m.banco }}</td>
                      <td class="num">{{ pesos(m.valor) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            }
            @if (e.facturas.length || e.otrosConceptos.length) {
              <h3>Pagó</h3>
              <table class="tabla">
                <tbody>
                  @for (f of e.facturas; track $index) {
                    <tr>
                      <td>
                        <a [href]="'/v/facturas-proveedor/' + f.id" target="_blank" rel="noopener">
                          {{ f.ref }}
                        </a>
                        @if (f.refProveedor) {
                          <span class="tenue">· {{ f.refProveedor }}</span>
                        }
                      </td>
                      <td class="num">{{ pesos(f.valor) }}</td>
                    </tr>
                  }
                  @for (o of e.otrosConceptos; track $index) {
                    <tr>
                      <td>{{ o.concepto }}</td>
                      <td class="num">{{ pesos(o.valor) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            }
            @if (e.lineas.length) {
              <h3>Líneas</h3>
              <table class="tabla">
                <thead>
                  <tr>
                    <th>Cuenta</th>
                    <th>Tercero</th>
                    <th>Detalle</th>
                    <th class="num">Débito</th>
                    <th class="num">Crédito</th>
                  </tr>
                </thead>
                <tbody>
                  @for (l of e.lineas; track $index) {
                    <tr>
                      <td>
                        {{ l.cuenta }} <small class="tenue">{{ l.nombreCuenta ?? '' }}</small>
                      </td>
                      <td>{{ l.tercero ?? '' }}</td>
                      <td>{{ l.detalle ?? '' }} {{ l.descripcion ?? '' }}</td>
                      <td class="num">{{ montoONada(l.debito) }}</td>
                      <td class="num">{{ montoONada(l.credito) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            }
            <h3>Asiento contable</h3>
            @if (e.asiento.length) {
              <table class="tabla">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Cuenta</th>
                    <th>Tercero</th>
                    <th class="num">Débito</th>
                    <th class="num">Crédito</th>
                  </tr>
                </thead>
                <tbody>
                  @for (a of e.asiento; track $index) {
                    <tr>
                      <td>{{ a.fecha }}</td>
                      <td>{{ a.cuenta }} <small class="tenue">{{ a.nombre }}</small></td>
                      <td>{{ a.tercero ?? '' }}</td>
                      <td class="num">{{ montoONada(a.debito) }}</td>
                      <td class="num">{{ montoONada(a.credito) }}</td>
                    </tr>
                  }
                </tbody>
                <tfoot>
                  <tr>
                    <td colspan="3" class="num">Totales</td>
                    <td class="num">{{ pesos(sumaAsiento().debito) }}</td>
                    <td class="num">{{ pesos(sumaAsiento().credito) }}</td>
                  </tr>
                </tfoot>
              </table>
            } @else {
              <p class="tenue">Sin asiento contable.</p>
            }
            <p class="teclas">
              @if (anulable(e)) {
                X anular ·
              }
              Esc cerrar
            </p>
          } @else if (!errorPanel()) {
            <p class="tenue">Cargando…</p>
          }
        </erp-panel-lateral>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 1rem;
      height: calc(100vh - 6rem);
      box-sizing: border-box;
    }
    .cabecera,
    .acciones,
    .estado {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.4rem;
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
    .contenedor-grilla ::ng-deep .e-row.anulado td {
      color: var(--mat-sys-on-surface-variant);
      text-decoration: line-through;
    }
    .pie {
      margin: 0;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .bloqueo {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 0.75rem;
      background: var(--mat-sys-surface-container-high);
    }
    .chip {
      padding: 0.15rem 0.6rem;
      font-size: 0.8rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .chip.validado {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.anulado {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .datos {
      display: grid;
      grid-template-columns: 8rem 1fr;
      gap: 0.25rem 0.75rem;
      margin: 0.75rem 0;
    }
    .datos dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
    }
    h3 {
      margin: 1rem 0 0.25rem;
      font-size: 1rem;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
      vertical-align: top;
    }
    .tabla th {
      background: var(--mat-sys-surface-container-high);
    }
    .tabla tfoot td {
      font-weight: 600;
      background: var(--mat-sys-surface-container);
    }
    .tabla .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .tenue,
    .teclas {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .pista {
      display: block;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.75rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
  `,
})
export class EgresosPagina {
  private readonly api = inject(EgresosApi);
  private readonly compras = inject(ComprasApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly pesos = formatoPesos;
  protected readonly tipos = TIPOS;
  protected readonly estados = ESTADOS;
  protected readonly tiposFiltro = TIPOS_FILTRO;
  protected readonly estadosFiltro = ESTADOS_FILTRO;
  protected readonly tituloNuevo = {
    libre: 'Nuevo egreso libre',
    anticipo: 'Nuevo anticipo',
    pago: 'Pago a proveedor',
  };
  protected readonly valorTotal = signal('0');
  protected readonly c = new CargadorGrilla<EgresoFila, FilaGrilla>(
    async (q) => {
      const r = await this.api.consultar(q);
      this.valorTotal.set(r.valorTotal);
      return r;
    },
    (f) => ({
      ...f,
      valor: Number(f.valor),
      tipoTexto: TIPOS[f.tipo],
      estadoTexto: ESTADOS[f.estado],
    }),
    ORDENABLES_EGRESO,
  );

  /** Pagar facturas de proveedor: el mismo permiso que en la factura (fournisseur.facture.creer). */
  protected readonly puedePagar = computed(
    () =>
      this.sesion.tiene('fournisseur.facture.lire') &&
      (this.sesion.tiene('fournisseur.facture.creer') ||
        this.sesion.tiene('supplier_invoice.creer')),
  );
  protected readonly panel = signal<Panel | null>(null);
  protected readonly ficha = signal<EgresoFicha | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly sumaAsiento = computed(() => {
    let d = 0;
    let cr = 0;
    for (const a of this.ficha()?.asiento ?? []) {
      d += Math.round(Number(a.debito) * 100);
      cr += Math.round(Number(a.credito) * 100);
    }
    return { debito: String(d / 100), credito: String(cr / 100) };
  });

  protected marcarFila(a: RowDataBoundEventArgs): void {
    const f = a.data as FilaGrilla | undefined;
    if (f?.estado === 'anulado') a.row?.classList.add('anulado');
  }

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.c.filtros.filtros();
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  protected montoONada(v: string): string {
    return Number(v) === 0 ? '' : this.pesos(v);
  }

  protected nuevo(que: 'libre' | 'anticipo' | 'pago'): void {
    this.panel.set({ modo: 'nuevo', que });
  }

  protected clic(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaGrilla | undefined;
    if (f) void this.abrir(f.id);
  }

  protected abrirSeleccionado(): void {
    if (this.panel()) return;
    const f = this.grilla()?.getSelectedRecords()[0] as FilaGrilla | undefined;
    if (f) void this.abrir(f.id);
  }

  private async abrir(id: number): Promise<void> {
    this.errorPanel.set(null);
    this.ficha.set(null);
    this.panel.set({ modo: 'ficha', id });
    try {
      this.ficha.set(await this.api.ficha(id));
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    }
  }

  /**
   * Se anula aquí: un borrador de cualquier tipo; un libre o anticipo validado; un pago validado
   * (con permiso de pagar; el servidor rechaza los que tienen cruces o líneas libres). Nunca los
   * de Nómina o Gastos y viáticos.
   */
  protected anulable(e: EgresoFicha): boolean {
    if (e.bloqueo || e.estado === 'anulado') return false;
    if (e.estado === 'borrador') return true;
    return e.tipo !== 'pago' || this.puedePagar();
  }

  protected alRegistrar(r: Pick<EgresoLibreRegistrado, 'ref' | 'pagadas'>): void {
    this.panel.set(null);
    const n = r.pagadas.length;
    this.aviso.open(
      `Comprobante de egreso ${r.ref} registrado.${n > 0 ? ` ${n === 1 ? 'Una factura quedó pagada' : `${n} facturas quedaron pagadas`}.` : ''}`,
      'Cerrar',
      { duration: 8000 },
    );
    void this.c.cargar();
  }

  protected alPagar(r: EgresoRegistrado): void {
    this.alRegistrar(r);
  }

  /** Anular (api_contabilidad anularPago): quita el banco y el asiento, o registra el contrario. */
  protected async anular(e: EgresoFicha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: e.estado === 'borrador' ? 'Anular el borrador' : 'Anular el comprobante de egreso',
      mensaje:
        e.estado === 'borrador'
          ? `¿Anular el borrador ${e.ref}? No tiene movimientos de banco ni asiento: solo queda anulado.`
          : `¿Anular ${e.ref} por ${this.pesos(e.valor)}${e.tercero ? ` a ${e.tercero}` : ''}? Se quita el movimiento de los bancos y su asiento contable (si el mes está cerrado, se registra el contrario con fecha de hoy).${e.tipo === 'pago' ? ' Las facturas vuelven a quedar pendientes.' : ''}`,
      aceptar: 'Anular',
      peligro: true,
      icono: 'block',
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const r =
        e.tipo === 'pago' && e.estado === 'validado'
          ? await this.compras.anularEgreso(e.id)
          : await this.api.anular(e.id);
      this.aviso.open(`${r.ref}: ${r.mensaje}`, 'Cerrar', { duration: 8000 });
      await this.c.cargar();
      this.ficha.set(await this.api.ficha(e.id));
    } catch (err) {
      this.errorPanel.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'comprobantes-egreso', (f) => ({
      ...f,
      tipo: TIPOS[f.tipo],
      estado: ESTADOS[f.estado],
      valor: Number(f.valor),
      saldo: f.saldo === null ? null : Number(f.saldo),
    }));
  }
}
