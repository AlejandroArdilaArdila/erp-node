import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridModule,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { ComprasApi } from '../compras/compras-api';
import { formatoPesos } from '../terceros/formato-tercero';
import { type EgresoFicha, type EgresoFila, EgresosApi } from './egresos-api';

export const TIPOS_EGRESO: Record<EgresoFila['tipo'], string> = {
  pago: 'Pago',
  anticipo: 'Anticipo',
  libre: 'Libre',
};
export const ESTADOS_EGRESO: Record<EgresoFila['estado'], string> = {
  borrador: 'Borrador',
  validado: 'Validado',
  anulado: 'Anulado',
};

type Ficha = EgresoFicha;
/** Factura u otro concepto que pagó el egreso (fila de la grilla). */
interface FilaPagado {
  idFactura: number | null;
  documento: string;
  referencia: string;
  valor: string;
  valorN: number;
}
type FilaLinea = Ficha['lineas'][number] & {
  cuentaTexto: string;
  detalleTexto: string;
  debitoN: number;
  creditoN: number;
};
type FilaAsiento = Ficha['asiento'][number] & {
  fechaIso: string | null;
  cuentaTexto: string;
  debitoN: number;
  creditoN: number;
};

/**
 * Ficha de un comprobante de egreso: estado, datos, medios de pago, lo que pagó, líneas y asiento
 * (en grillas con filtros, exportar y vista: claves `egreso-pagado`, `egreso-lineas` y
 * `egreso-asiento`) y anular (X). La usan el panel del listado de egresos y la pestaña del pago en
 * la factura de proveedor.
 */
import {
  type EleccionPdfNota,
  OpcionesPdfNota,
  urlPdfNota,
} from '../contabilidad/opciones-pdf-nota';
import { EnviarCorreo } from '../correo/enviar-correo';
@Component({
  selector: 'erp-ficha-egreso',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    EnviarCorreo,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ResizeService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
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
        <dd>
          {{ e.tercero ?? '—' }} <span class="tenue">({{ e.tipoTercero }})</span>
        </dd>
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
        @if (e.estado === 'validado') {
          <button mat-stroked-button erpAtajo="D" erpAtajoEtiqueta="PDF" (click)="abrirPdf(e)">
            <mat-icon>picture_as_pdf</mat-icon> PDF
          </button>
          <button
            mat-stroked-button
            erpAtajo="M"
            erpAtajoEtiqueta="Enviar por correo"
            [disabled]="correo()"
            (click)="correo.set(true)"
          >
            <mat-icon>forward_to_inbox</mat-icon> Enviar
          </button>
        }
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

      @if (correo()) {
        <erp-enviar-correo
          [incrustado]="true"
          [url]="'/api/web/egresos/' + e.id + '/correo'"
          [documento]="e.ref"
          (cerrar)="correo.set(false)"
        />
      } @else {
        @if (e.medios.length) {
          <h3>Medios de pago</h3>
          <dl class="pares">
            @for (m of e.medios; track $index) {
              <dt>{{ m.banco }}</dt>
              <dd>{{ pesos(m.valor) }}</dd>
            }
          </dl>
        }
        @if (e.facturas.length || e.otrosConceptos.length) {
          <h3>Pagó</h3>
          <ejs-grid
            erpVistaGrilla="egreso-pagado"
            #vistaPagado="vistaGrilla"
            [dataSource]="pagadoVista()"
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
                [vista]="vistaPagado"
                [filtrosActivos]="filtrosPagado.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="exportarPanel(vistaPagado, pagadoVista(), 'egreso-pagado', 'excel')"
                (csv)="exportarPanel(vistaPagado, pagadoVista(), 'egreso-pagado', 'csv')"
                (recargar)="recargarFicha()"
                (quitarFiltros)="filtrosPagado.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="documento" headerText="Documento" width="200">
                <ng-template #template let-x>
                  @if (x.idFactura) {
                    <a
                      [href]="'/v/facturas-proveedor/' + x.idFactura"
                      target="_blank"
                      rel="noopener"
                      >{{ x.documento }}</a
                    >
                  } @else {
                    {{ x.documento }}
                  }
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="documento" tipo="texto" [filtros]="filtrosPagado" />
                </ng-template>
              </e-column>
              <e-column field="referencia" headerText="Ref. proveedor" width="160">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="referencia" tipo="texto" [filtros]="filtrosPagado" />
                </ng-template>
              </e-column>
              <e-column
                field="valorN"
                headerText="Valor"
                width="150"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ pesos(x.valor) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="valorN" tipo="numero" [filtros]="filtrosPagado" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        }
        @if (e.lineas.length) {
          <h3>Líneas</h3>
          <ejs-grid
            erpVistaGrilla="egreso-lineas"
            #vistaLineas="vistaGrilla"
            [dataSource]="lineasVista()"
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
                [vista]="vistaLineas"
                [filtrosActivos]="filtrosLineas.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="exportarPanel(vistaLineas, lineasVista(), 'egreso-lineas', 'excel')"
                (csv)="exportarPanel(vistaLineas, lineasVista(), 'egreso-lineas', 'csv')"
                (recargar)="recargarFicha()"
                (quitarFiltros)="filtrosLineas.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="cuentaTexto" headerText="Cuenta" width="220">
                <ng-template #template let-x
                  >{{ x.cuenta }}
                  <small class="tenue">{{ x.nombreCuenta ?? '' }}</small></ng-template
                >
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="cuentaTexto" tipo="texto" [filtros]="filtrosLineas" />
                </ng-template>
              </e-column>
              <e-column field="tercero" headerText="Tercero" width="180">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosLineas" />
                </ng-template>
              </e-column>
              <e-column field="detalleTexto" headerText="Detalle" width="220">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="detalleTexto" tipo="texto" [filtros]="filtrosLineas" />
                </ng-template>
              </e-column>
              <e-column
                field="debitoN"
                headerText="Débito"
                width="140"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ montoONada(x.debito) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="debitoN" tipo="numero" [filtros]="filtrosLineas" />
                </ng-template>
              </e-column>
              <e-column
                field="creditoN"
                headerText="Crédito"
                width="140"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ montoONada(x.credito) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="creditoN" tipo="numero" [filtros]="filtrosLineas" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        }
        <h3>Asiento contable</h3>
        @if (e.asiento.length) {
          <ejs-grid
            erpVistaGrilla="egreso-asiento"
            #vistaAsiento="vistaGrilla"
            [dataSource]="asientoVista()"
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
                [vista]="vistaAsiento"
                [filtrosActivos]="filtrosAsiento.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="exportarPanel(vistaAsiento, asientoVista(), 'egreso-asiento', 'excel')"
                (csv)="exportarPanel(vistaAsiento, asientoVista(), 'egreso-asiento', 'csv')"
                (recargar)="recargarFicha()"
                (quitarFiltros)="filtrosAsiento.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="fechaIso" headerText="Fecha" width="120">
                <ng-template #template let-x>{{ x.fecha }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fechaIso" tipo="fecha" [filtros]="filtrosAsiento" />
                </ng-template>
              </e-column>
              <e-column field="cuentaTexto" headerText="Cuenta" width="240">
                <ng-template #template let-x
                  >{{ x.cuenta }} <small class="tenue">{{ x.nombre }}</small></ng-template
                >
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="cuentaTexto" tipo="texto" [filtros]="filtrosAsiento" />
                </ng-template>
              </e-column>
              <e-column field="tercero" headerText="Tercero" width="180">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="tercero" tipo="texto" [filtros]="filtrosAsiento" />
                </ng-template>
              </e-column>
              <e-column
                field="debitoN"
                headerText="Débito"
                width="140"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ montoONada(x.debito) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="debitoN" tipo="numero" [filtros]="filtrosAsiento" />
                </ng-template>
              </e-column>
              <e-column
                field="creditoN"
                headerText="Crédito"
                width="140"
                textAlign="Right"
                type="number"
              >
                <ng-template #template let-x>{{ montoONada(x.credito) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="creditoN" tipo="numero" [filtros]="filtrosAsiento" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
          <div class="totales">
            <span>Totales{{ filtrosAsiento.filtros().size ? ' (filas filtradas)' : '' }}</span>
            <span
              >Débito <strong>{{ pesos(sumaAsiento().debito) }}</strong></span
            >
            <span
              >Crédito <strong>{{ pesos(sumaAsiento().credito) }}</strong></span
            >
          </div>
        } @else {
          <p class="tenue">Sin asiento contable.</p>
        }
      }
      @if (teclas(e); as t) {
        <p class="teclas">{{ t }}</p>
      }
    } @else if (!errorPanel()) {
      <p class="tenue">Cargando…</p>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .acciones,
    .estado {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .espacio {
      flex: 1;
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
    .pares {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 0;
      margin: 0;
      font-size: 0.875rem;
    }
    .pares dt,
    .pares dd {
      margin: 0;
      padding: 0.3rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .pares dd {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 0.4rem 1.5rem;
      padding: 0.5rem 0.6rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .tenue,
    .teclas {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
  `,
})
export class FichaEgreso {
  private readonly api = inject(EgresosApi);
  private readonly compras = inject(ComprasApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  readonly id = input.required<number>();
  /** Dentro del panel lateral (Esc lo cierra). */
  readonly enPanel = input(false);
  /** Se anuló: quien la contiene recarga su listado o su factura. */
  readonly cambiado = output<EgresoFicha>();
  /** La ficha cargada (el panel del listado la usa para su título). */
  readonly cargada = output<EgresoFicha>();

  protected readonly pesos = formatoPesos;
  protected readonly tipos = TIPOS_EGRESO;
  protected readonly estados = ESTADOS_EGRESO;
  /** Pagar facturas de proveedor: el mismo permiso que en la factura (fournisseur.facture.creer). */
  private readonly puedePagar = computed(
    () =>
      this.sesion.tiene('fournisseur.facture.lire') &&
      (this.sesion.tiene('fournisseur.facture.creer') ||
        this.sesion.tiene('supplier_invoice.creer')),
  );
  protected readonly ficha = signal<EgresoFicha | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  /** El panel «Enviar por correo» en lugar del detalle. */
  protected readonly correo = signal(false);
  protected readonly filtrosPagado = new FiltrosGrilla();
  protected readonly filtrosLineas = new FiltrosGrilla();
  protected readonly filtrosAsiento = new FiltrosGrilla();
  protected readonly pagadoVista = computed<FilaPagado[]>(() => {
    const e = this.ficha();
    if (!e) return [];
    return [
      ...e.facturas.map((f) => ({
        idFactura: f.id,
        documento: f.ref,
        referencia: f.refProveedor ?? '',
        valor: f.valor,
        valorN: Number(f.valor),
      })),
      ...e.otrosConceptos.map((o) => ({
        idFactura: null,
        documento: o.concepto,
        referencia: '',
        valor: o.valor,
        valorN: Number(o.valor),
      })),
    ].filter((x) => this.filtrosPagado.cumple(x as unknown as Record<string, unknown>));
  });
  protected readonly lineasVista = computed<FilaLinea[]>(() =>
    (this.ficha()?.lineas ?? [])
      .map((l) => ({
        ...l,
        cuentaTexto: `${l.cuenta} ${l.nombreCuenta ?? ''}`.trim(),
        detalleTexto: `${l.detalle ?? ''} ${l.descripcion ?? ''}`.trim(),
        debitoN: Number(l.debito),
        creditoN: Number(l.credito),
      }))
      .filter((x) => this.filtrosLineas.cumple(x as unknown as Record<string, unknown>)),
  );
  protected readonly asientoVista = computed<FilaAsiento[]>(() =>
    (this.ficha()?.asiento ?? [])
      .map((a) => ({
        ...a,
        fechaIso: a.fecha ? a.fecha.slice(0, 10) : null,
        cuentaTexto: `${a.cuenta} ${a.nombre}`.trim(),
        debitoN: Number(a.debito),
        creditoN: Number(a.credito),
      }))
      .filter((x) => this.filtrosAsiento.cumple(x as unknown as Record<string, unknown>)),
  );
  /** Totales del asiento (de las filas filtradas), en centavos enteros. */
  protected readonly sumaAsiento = computed(() => {
    let d = 0;
    let cr = 0;
    for (const a of this.asientoVista()) {
      d += Math.round(Number(a.debito) * 100);
      cr += Math.round(Number(a.credito) * 100);
    }
    return { debito: String(d / 100), credito: String(cr / 100) };
  });

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      const id = this.id();
      untracked(() => void this.abrir(id));
    });
  }

  protected montoONada(v: string): string {
    return Number(v) === 0 ? '' : this.pesos(v);
  }

  private async abrir(id: number): Promise<void> {
    this.correo.set(false);
    this.filtrosPagado.limpiar();
    this.filtrosLineas.limpiar();
    this.filtrosAsiento.limpiar();
    this.errorPanel.set(null);
    this.ficha.set(null);
    try {
      const f = await this.api.ficha(id);
      if (this.id() !== id) return;
      this.ficha.set(f);
      this.cargada.emit(f);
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
      const f = await this.api.ficha(e.id);
      this.ficha.set(f);
      this.cambiado.emit(f);
    } catch (err) {
      this.errorPanel.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** El PDF del comprobante de egreso con las opciones del diálogo de integros, en otra pestaña. */
  protected async abrirPdf(e: EgresoFicha): Promise<void> {
    const o = await firstValueFrom(
      this.dialogo
        .open<OpcionesPdfNota, unknown, EleccionPdfNota>(OpcionesPdfNota, {
          data: { titulo: `PDF de ${e.ref}`, columnas: true, referencia: true },
          width: '28rem',
        })
        .afterClosed(),
    );
    if (o) window.open(urlPdfNota(`/api/web/egresos/${e.id}/pdf`, o), '_blank', 'noopener');
  }

  /** Los atajos de la ficha, separados por «·». */
  protected teclas(e: EgresoFicha): string {
    return [
      e.estado === 'validado' ? 'D PDF · M enviar por correo' : '',
      this.anulable(e) ? 'X anular' : '',
      this.enPanel() ? 'Esc cerrar' : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }

  /** Vuelve a pedir la ficha abierta (botón recargar de las grillas del panel). */
  protected async recargarFicha(): Promise<void> {
    try {
      this.ficha.set(await this.api.ficha(this.id()));
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    }
  }

  /** Exporta una grilla del panel con sus filas filtradas. */
  protected exportarPanel(
    vista: VistaGrilla,
    filas: object[],
    nombre: string,
    formato: 'excel' | 'csv',
  ): void {
    void vista.exportar(formato, filas, nombre);
  }
}
