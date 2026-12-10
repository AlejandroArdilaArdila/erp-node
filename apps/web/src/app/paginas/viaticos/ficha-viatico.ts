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
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import {
  GridModule,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  type DatosDialogoCobroNomina,
  DialogoCobroNominaViatico,
} from './dialogo-cobro-nomina-viatico';
import { type DatosDialogoGasto, DialogoGasto, DialogoSoportesGasto } from './dialogo-gasto';
import { type DatosDialogoPagoViatico, DialogoPagoViatico } from './dialogo-pago-viatico';
import { type DatosDialogoViatico, DialogoViatico } from './dialogo-viatico';
import {
  type DocumentoViatico,
  type GastoViatico,
  type FichaViatico as Ficha,
  type PagoViaticoHecho,
  type SolicitudViatico,
  ViaticosApi,
} from './viaticos-api';

const permiso = (clave: string) => `gastosviaticos.solicitudes.${clave}`;

const ESTADO_CUOTA: Record<string, string> = {
  aplicada: 'Descontada',
  en_borrador: 'En nómina sin validar',
  pendiente: 'Por descontar',
};

/**
 * Ficha de consulta de un viático (detalle_viatico.php): datos, totales, revisión para legalizar,
 * gastos con sus soportes, documentos contables (egreso, nota de legalización, recibo del
 * reintegro, egreso del exceso), el asiento (real o el que se generaría), el cobro por nómina y el
 * historial. Sobre la solicitud: editar (M), solicitar (S), aprobar (A), anular y eliminar. Con el
 * viático desembolsado: registrar gastos (R), editarlos (doble clic), eliminarlos y sus soportes.
 * Desembolsar (D) y anular el desembolso; con el viático legalizado, pagar lo gastado de más (X) y
 * anular ese pago, y registrar o anular el reintegro del saldo. Legalizar (L) con nota contable y
 * revertir la legalización. Cobrar el saldo por nómina (B) en cuotas, anular ese cobro y, si el
 * empleado paga lo que falta, «Pagar el resto» con recibo (quita las cuotas pendientes).
 */
@Component({
  selector: 'erp-ficha-viatico',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    GridModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [SortService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (ficha(); as f) {
      @if (acciones(); as a) {
        @if (
          a.editar ||
          a.solicitar ||
          a.aprobar ||
          a.anular ||
          a.eliminar ||
          f.acciones.desembolsar ||
          f.acciones.anularDesembolso ||
          f.acciones.legalizar ||
          f.acciones.revertirLegalizacion ||
          f.acciones.pagarExceso ||
          f.acciones.anularExceso ||
          f.acciones.reintegro ||
          f.acciones.anularReintegro
        ) {
          <div class="acciones">
            @if (f.acciones.desembolsar) {
              <button
                mat-flat-button
                erpAtajo="D"
                [disabled]="ocupado()"
                (click)="pagar(f, 'desembolso')"
              >
                <mat-icon>payments</mat-icon> Desembolsar
              </button>
            }
            @if (f.acciones.legalizar) {
              <button
                mat-flat-button
                erpAtajo="L"
                [disabled]="ocupado() || hayErrores(f)"
                [title]="hayErrores(f) ? 'Corrige lo marcado en la revisión para legalizar.' : ''"
                (click)="legalizar(f)"
              >
                <mat-icon>task_alt</mat-icon> Legalizar
              </button>
            }
            @if (f.acciones.pagarExceso) {
              <button
                mat-flat-button
                erpAtajo="X"
                [disabled]="ocupado()"
                (click)="pagar(f, 'exceso')"
              >
                <mat-icon>payments</mat-icon> Pagar el exceso
              </button>
            }
            @if (f.acciones.cobrarNomina) {
              <button mat-flat-button erpAtajo="B" [disabled]="ocupado()" (click)="cobrarNomina(f)">
                <mat-icon>event_repeat</mat-icon> Cobrar por nómina
              </button>
            }
            @if (f.acciones.reintegro) {
              @if (f.cobroNomina?.activo) {
                <button
                  mat-flat-button
                  erpAtajo="I"
                  [disabled]="ocupado()"
                  (click)="pagar(f, 'resto')"
                >
                  <mat-icon>savings</mat-icon> Pagar el resto
                </button>
              } @else {
                <button
                  mat-flat-button
                  erpAtajo="I"
                  [disabled]="ocupado()"
                  (click)="pagar(f, 'reintegro')"
                >
                  <mat-icon>savings</mat-icon> Registrar reintegro
                </button>
              }
            }
            @if (f.acciones.anularDesembolso) {
              <button
                mat-stroked-button
                class="peligro"
                [disabled]="ocupado()"
                (click)="anularDesembolso(f)"
              >
                <mat-icon>undo</mat-icon> Anular desembolso
              </button>
            }
            @if (f.acciones.revertirLegalizacion) {
              <button
                mat-stroked-button
                class="peligro"
                [disabled]="ocupado()"
                (click)="revertirLegalizacion(f)"
              >
                <mat-icon>undo</mat-icon> Revertir legalización
              </button>
            }
            @if (f.acciones.anularExceso) {
              <button
                mat-stroked-button
                class="peligro"
                [disabled]="ocupado()"
                (click)="anularExceso(f)"
              >
                <mat-icon>undo</mat-icon> Anular pago del exceso
              </button>
            }
            @if (f.acciones.anularCobroNomina) {
              <button
                mat-stroked-button
                class="peligro"
                [disabled]="ocupado()"
                (click)="anularCobroNomina(f)"
              >
                <mat-icon>undo</mat-icon> Anular cobro por nómina
              </button>
            }
            @if (f.acciones.anularReintegro) {
              <button
                mat-stroked-button
                class="peligro"
                [disabled]="ocupado()"
                (click)="anularReintegro(f)"
              >
                <mat-icon>undo</mat-icon> Anular reintegro
              </button>
            }
            @if (a.editar) {
              <button mat-stroked-button erpAtajo="M" [disabled]="ocupado()" (click)="editar(f)">
                <mat-icon>edit</mat-icon> Editar
              </button>
            }
            @if (a.solicitar) {
              <button mat-stroked-button erpAtajo="S" [disabled]="ocupado()" (click)="solicitar(f)">
                <mat-icon>send</mat-icon> Solicitar
              </button>
            }
            @if (a.aprobar) {
              <button mat-flat-button erpAtajo="A" [disabled]="ocupado()" (click)="aprobar(f)">
                <mat-icon>check</mat-icon> Aprobar
              </button>
            }
            @if (a.anular) {
              <button mat-stroked-button class="peligro" [disabled]="ocupado()" (click)="anular(f)">
                <mat-icon>block</mat-icon> Anular
              </button>
            }
            @if (a.eliminar) {
              <button
                mat-stroked-button
                class="peligro"
                [disabled]="ocupado()"
                (click)="eliminar(f)"
              >
                <mat-icon>delete</mat-icon> Eliminar
              </button>
            }
          </div>
        }
      }
      <dl class="datos">
        <div>
          <dt>Solicitante</dt>
          <dd>{{ f.viatico.solicitante || '—' }}</dd>
        </div>
        <div>
          <dt>Estado</dt>
          <dd [class.negativo]="f.viatico.estado === 5">{{ f.viatico.estadoTexto }}</dd>
        </div>
        <div>
          <dt>Solicitud</dt>
          <dd>{{ f.viatico.fechaSolicitud ?? '—' }}</dd>
        </div>
        <div>
          <dt>Aprobación</dt>
          <dd>
            {{ f.viatico.fechaAprobacion ?? '—' }}
            @if (f.viatico.aprobador) {
              · {{ f.viatico.aprobador }}
            }
          </dd>
        </div>
        <div>
          <dt>Desembolso</dt>
          <dd>{{ f.viatico.fechaEntrega ?? '—' }}</dd>
        </div>
        <div>
          <dt>Cierre</dt>
          <dd>{{ f.viatico.fechaCierre ?? '—' }}</dd>
        </div>
        <div class="ancho">
          <dt>Descripción</dt>
          <dd class="nota">{{ f.viatico.descripcion || '—' }}</dd>
        </div>
      </dl>

      <div class="totales">
        <span>Solicitado</span><strong class="moneda">{{ pesos(f.viatico.montoSolicitado) }}</strong>
        <span>Aprobado</span><strong class="moneda">{{ pesos(f.totales.aprobado) }}</strong>
        <span>Gastado</span><strong class="moneda">{{ pesos(f.totales.gastado) }}</strong>
        @if (f.viatico.estado === 3 || f.viatico.estado === 4) {
          <span>{{ saldoTexto(f) }}</span
          ><strong class="moneda" [class.negativo]="negativo(f.totales.saldo)">{{
            pesos(abs(f.totales.saldo))
          }}</strong>
        }
        @if (f.totales.cantSinSoporte > 0) {
          <span>Sin soporte ({{ f.totales.cantSinSoporte }})</span
          ><strong class="moneda">{{ pesos(f.totales.sinSoporte) }}</strong>
        }
        @if (positivo(f.totales.porCobrar)) {
          <span>Por cobrar al empleado</span
          ><strong class="moneda">{{ pesos(f.totales.porCobrar) }}</strong>
        }
        @if (positivo(f.totales.porPagar)) {
          <span>Por pagar al empleado</span
          ><strong class="moneda">{{ pesos(f.totales.porPagar) }}</strong>
        }
      </div>

      @if (f.validaciones.length) {
        <h3>Revisión para legalizar</h3>
        <ul class="validaciones">
          @for (v of f.validaciones; track $index) {
            <li [class]="v.nivel">
              <mat-icon>{{
                v.nivel === 'ok' ? 'check_circle' : v.nivel === 'aviso' ? 'warning' : 'error'
              }}</mat-icon>
              {{ v.texto }}
            </li>
          }
        </ul>
      }

      <h3>Gastos</h3>
      @if (f.motivoGastosBloqueados) {
        <p class="tenue">{{ f.motivoGastosBloqueados }}</p>
      }
      <ejs-grid
        erpVistaGrilla="viatico-gastos"
        #vistaGastos="vistaGrilla"
        [dataSource]="gastos()"
        locale="es"
        [allowSorting]="true"
        [allowResizing]="true"
        [allowReordering]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
        (recordDoubleClick)="abrirGasto(f, $any($event.rowData))"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vistaGastos"
            [filtrosActivos]="0"
            (excel)="exportarGastos(vistaGastos, 'excel')"
            (csv)="exportarGastos(vistaGastos, 'csv')"
            (recargar)="cargar()"
          >
            <span class="conteo">{{ conteoGastos() }}</span>
            @if (puedeGastos().registrar) {
              <button
                mat-flat-button
                erpAtajo="R"
                erpAtajoEtiqueta="Registrar gasto"
                [disabled]="ocupado()"
                (click)="registrarGasto(f)"
              >
                <mat-icon>add</mat-icon> Registrar gasto
              </button>
            }
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column
            field="id"
            [isPrimaryKey]="true"
            [visible]="false"
            [showInColumnChooser]="false"
          />
          <e-column field="fecha" headerText="Fecha" width="110" />
          <e-column field="concepto" headerText="Concepto" width="240" />
          <e-column field="tercero" headerText="Tercero" width="180" />
          <e-column field="cuentaTexto" headerText="Cuenta" width="220" />
          <e-column field="centroCostos" headerText="Centro de costos" width="150" [visible]="false" />
          <e-column field="baseN" headerText="Base" width="130" textAlign="Right" [visible]="false">
            <ng-template #template let-x>{{ pesos(x.base) }}</ng-template>
          </e-column>
          <e-column field="valorN" headerText="Valor" width="130" textAlign="Right">
            <ng-template #template let-x>{{ pesos(x.valor) }}</ng-template>
          </e-column>
          <e-column field="soporteTexto" headerText="Soporte" width="120">
            <ng-template #template let-x>
              <span [class.negativo]="x.sinSoporte">{{ x.soporteTexto }}</span>
            </ng-template>
          </e-column>
          @if (puedeGastos().alguna) {
            <e-column
              headerText="Acciones"
              width="140"
              textAlign="Center"
              [allowSorting]="false"
              [showInColumnChooser]="false"
            >
              <ng-template #template let-x>
                @if (puedeGastos().editar) {
                  <button
                    mat-icon-button
                    matTooltip="Editar el gasto"
                    [attr.aria-label]="'Editar el gasto ' + x.concepto"
                    (click)="editarGasto(f, x)"
                  >
                    <mat-icon>edit</mat-icon>
                  </button>
                }
                @if (puedeGastos().soportes) {
                  <button
                    mat-icon-button
                    matTooltip="Soportes"
                    [attr.aria-label]="'Soportes del gasto ' + x.concepto"
                    (click)="verSoportes(f, x)"
                  >
                    <mat-icon>attach_file</mat-icon>
                  </button>
                }
                @if (puedeGastos().eliminar) {
                  <button
                    mat-icon-button
                    class="peligro"
                    matTooltip="Eliminar el gasto"
                    [attr.aria-label]="'Eliminar el gasto ' + x.concepto"
                    (click)="eliminarGasto(f, x)"
                  >
                    <mat-icon>delete</mat-icon>
                  </button>
                }
              </ng-template>
            </e-column>
          }
        </e-columns>
      </ejs-grid>

      @if (f.documentos.length) {
        <h3>Documentos contables</h3>
        <ejs-grid
          erpVistaGrilla="viatico-documentos"
          #vistaDocs="vistaGrilla"
          [dataSource]="documentos()"
          locale="es"
          [allowResizing]="true"
          gridLines="Both"
          [enableHover]="true"
          [urlFila]="urlDocumento"
          (clicFila)="nada($event)"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaDocs"
              [filtrosActivos]="0"
              [exportable]="false"
              (recargar)="cargar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="titulo" headerText="Documento" width="200" />
            <e-column field="ref" headerText="Referencia" width="160" />
            <e-column field="fecha" headerText="Fecha" width="110" />
            <e-column field="valorN" headerText="Valor" width="130" textAlign="Right">
              <ng-template #template let-x>{{ x.valor === null ? '' : pesos(x.valor) }}</ng-template>
            </e-column>
            <e-column field="estadoTexto" headerText="Estado" width="130">
              <ng-template #template let-x>
                <span [class.negativo]="x.anulado || !x.existe">{{ x.estadoTexto }}</span>
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      }

      @if (f.asiento.lineas.length) {
        <h3>{{ f.asiento.real ? 'Asiento contable' : 'Asiento que se generaría' }}</h3>
        <ejs-grid
          erpVistaGrilla="viatico-asiento"
          #vistaAsiento="vistaGrilla"
          [dataSource]="asiento()"
          locale="es"
          [allowResizing]="true"
          gridLines="Both"
          [enableHover]="true"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaAsiento"
              [filtrosActivos]="0"
              [exportable]="false"
              (recargar)="cargar()"
            >
              <span class="conteo">{{
                f.asiento.real
                  ? 'Asiento registrado en contabilidad.'
                  : 'Vista previa: aún no está en contabilidad.'
              }}</span>
            </erp-barra-grilla>
          </ng-template>
          <e-columns>
            <e-column field="cuentaTexto" headerText="Cuenta" width="280" />
            <e-column field="debitoN" headerText="Débito" width="140" textAlign="Right">
              <ng-template #template let-x>{{ x.debitoN ? pesos(x.debito) : '' }}</ng-template>
            </e-column>
            <e-column field="creditoN" headerText="Crédito" width="140" textAlign="Right">
              <ng-template #template let-x>{{ x.creditoN ? pesos(x.credito) : '' }}</ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      }

      @if (f.cobroNomina; as cn) {
        <h3>Cobro por nómina</h3>
        <p class="tenue">
          {{ cn.etiqueta }} · {{ cn.activo ? 'Activo' : 'Cerrado' }} · Total
          {{ pesos(cn.total) }} · Descontado {{ pesos(cn.aplicado) }} · En nóminas sin validar
          {{ pesos(cn.programado) }} · Pendiente {{ pesos(cn.pendiente) }}
        </p>
        <ejs-grid
          erpVistaGrilla="viatico-cuotas"
          #vistaCuotas="vistaGrilla"
          [dataSource]="cuotas()"
          locale="es"
          [allowResizing]="true"
          gridLines="Both"
          [enableHover]="true"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaCuotas"
              [filtrosActivos]="0"
              [exportable]="false"
              (recargar)="cargar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="desde" headerText="Desde" width="120" />
            <e-column field="hasta" headerText="Hasta" width="120" />
            <e-column field="valorN" headerText="Valor" width="130" textAlign="Right">
              <ng-template #template let-x>{{ pesos(x.valor) }}</ng-template>
            </e-column>
            <e-column field="estadoTexto" headerText="Estado" width="180" />
          </e-columns>
        </ejs-grid>
      }

      @if (f.historial.length) {
        <h3>Historial</h3>
        <ejs-grid
          erpVistaGrilla="viatico-historial"
          #vistaHistorial="vistaGrilla"
          [dataSource]="f.historial"
          locale="es"
          [allowSorting]="true"
          [allowResizing]="true"
          gridLines="Both"
          [enableHover]="true"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaHistorial"
              [filtrosActivos]="0"
              [exportable]="false"
              (recargar)="cargar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="fecha" headerText="Fecha" width="160" />
            <e-column field="accion" headerText="Acción" width="180" />
            <e-column field="detalle" headerText="Detalle" width="280" />
            <e-column field="usuario" headerText="Usuario" width="180" />
          </e-columns>
        </ejs-grid>
      }
    } @else if (!error()) {
      <p class="tenue">Cargando…</p>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
      margin-bottom: 1rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-error);
    }
    .datos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
      gap: 0.5rem 1.5rem;
      margin: 0 0 1rem;
    }
    .datos .ancho {
      grid-column: 1 / -1;
    }
    .datos dt {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
    }
    .nota {
      white-space: pre-wrap;
    }
    .totales {
      display: grid;
      grid-template-columns: 1fr auto;
      justify-items: end;
      gap: 0.15rem 1rem;
      padding: 0.5rem 0.6rem;
      background: var(--mat-sys-surface-container-high);
    }
    .moneda {
      font-variant-numeric: tabular-nums;
    }
    .negativo {
      color: var(--mat-sys-error);
    }
    h3 {
      margin: 1rem 0 0.5rem;
    }
    .validaciones {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: 0.25rem;
    }
    .validaciones li {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .validaciones .ok mat-icon {
      color: #2e7d32;
    }
    .validaciones .aviso mat-icon {
      color: #9a5b00;
    }
    .validaciones .error mat-icon {
      color: var(--mat-sys-error);
    }
    .conteo {
      margin-right: auto;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
  `,
})
export class FichaViatico {
  private readonly api = inject(ViaticosApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  readonly id = input.required<number>();
  /** Al cargar: la referencia y el solicitante, para el título del panel o la ventana. */
  readonly cargada = output<{ ref: string; solicitante: string }>();
  /** Cambió la solicitud: el listado se recarga. */
  readonly cambiada = output<void>();
  /** Se eliminó: el panel se cierra. */
  readonly eliminada = output<void>();
  protected readonly ocupado = signal(false);
  /** Acciones de la solicitud según el estado y los permisos (el servidor vuelve a revisarlos). */
  protected readonly acciones = computed(() => {
    const f = this.ficha();
    if (!f) return null;
    const e = f.viatico.estado;
    const t = (c: string) => this.sesion.tiene(permiso(c));
    const editar = t('edit_viatico');
    return {
      editar: editar && e <= 3,
      solicitar: editar && e === 0,
      aprobar: editar && t('aprobar_viatico') && e <= 1,
      anular: editar && t('anular_viatico') && e <= 2,
      eliminar: t('delete_viatico') && e <= 2,
    };
  });
  protected readonly ficha = signal<Ficha | null>(null);
  /** Qué se puede hacer con los gastos: según los permisos y si el viático está desembolsado. */
  protected readonly puedeGastos = computed(() => {
    const f = this.ficha();
    const libre = !!f && !f.motivoGastosBloqueados;
    const p = f?.permisos;
    const r = {
      registrar: libre && !!p?.guardarGasto,
      editar: libre && !!p?.editarGasto,
      eliminar: libre && !!p?.eliminarGasto,
      soportes: !!p?.verSoportes,
    };
    return { ...r, alguna: r.editar || r.eliminar || r.soportes };
  });
  protected readonly error = signal<string | null>(null);
  protected readonly pesos = (v: string | number) => formatoPesos(String(v));
  protected readonly negativo = (v: string) => v.trim().startsWith('-');
  protected readonly positivo = (v: string) => !this.negativo(v) && Number(v) !== 0;
  protected readonly abs = (v: string) => v.trim().replace(/^-/, '');

  protected readonly gastos = computed(() =>
    (this.ficha()?.gastos ?? []).map((g) => ({
      ...g,
      cuentaTexto: [g.cuenta, g.cuentaNombre].filter(Boolean).join(' · '),
      valorN: Number(g.valor),
      baseN: Number(g.base),
      soporteTexto: g.sinSoporte
        ? 'Sin soporte'
        : g.soportes === 0
          ? '—'
          : `${g.soportes} ${g.soportes === 1 ? 'archivo' : 'archivos'}`,
    })),
  );
  protected readonly conteoGastos = computed(() => {
    const n = this.ficha()?.gastos.length ?? 0;
    return `${n} ${n === 1 ? 'gasto' : 'gastos'} en este viático`;
  });
  protected readonly documentos = computed(() =>
    (this.ficha()?.documentos ?? []).map((d) => ({
      ...d,
      valorN: d.valor === null ? null : Number(d.valor),
      estadoTexto: !d.existe ? 'No existe' : d.anulado ? 'Anulado' : 'Vigente',
    })),
  );
  protected readonly asiento = computed(() =>
    (this.ficha()?.asiento.lineas ?? []).map((l) => ({
      ...l,
      cuentaTexto: [l.cuenta, l.nombre].filter(Boolean).join(' · '),
      debitoN: Number(l.debito),
      creditoN: Number(l.credito),
    })),
  );
  protected readonly cuotas = computed(() =>
    (this.ficha()?.cobroNomina?.cuotas ?? []).map((c) => ({
      ...c,
      valorN: Number(c.valor),
      estadoTexto: ESTADO_CUOTA[c.estado] ?? c.estado,
    })),
  );

  /** El recibo de caja se abre en su ventana; egresos y notas aún no tienen una. */
  protected readonly urlDocumento = (d: DocumentoViatico): string | null =>
    d.tipo === 'recibo' && d.existe ? `/v/recibos/${d.id}` : null;

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.id();
      untracked(() => void this.cargar());
    });
  }

  async cargar(): Promise<void> {
    this.error.set(null);
    try {
      const f = await this.api.ficha(this.id());
      this.ficha.set(f);
      this.cargada.emit({ ref: f.viatico.ref, solicitante: f.viatico.solicitante });
    } catch (e) {
      this.ficha.set(null);
      this.error.set(mensajeDeError(e));
    }
  }

  private async dialogoSolicitud(
    f: Ficha,
    modo: DatosDialogoViatico['modo'],
  ): Promise<SolicitudViatico | undefined> {
    this.ocupado.set(true);
    let opciones;
    try {
      opciones = await this.api.opciones();
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return undefined;
    } finally {
      this.ocupado.set(false);
    }
    const v = f.viatico;
    return firstValueFrom(
      this.dialogo
        .open<DialogoViatico, DatosDialogoViatico, SolicitudViatico>(DialogoViatico, {
          data: {
            modo,
            ref: v.ref,
            opciones,
            estado: v.estado,
            valores: {
              idSolicitante: v.idSolicitante,
              montoSolicitado: v.montoSolicitado,
              montoAprobado: v.montoAprobado,
              descripcion: v.descripcion,
              fechaSolicitud: v.fechaSolicitud ?? '',
              fechaAprobacion: v.fechaAprobacion ?? '',
            },
          },
        })
        .afterClosed(),
    );
  }

  private async guardar(f: Ficha, cambios: SolicitudViatico, texto: string): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.editar(f.viatico.id, cambios);
      this.aviso.open(`${f.viatico.ref}: ${texto}`, 'Cerrar', { duration: 5000 });
      this.cambiada.emit();
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async editar(f: Ficha): Promise<void> {
    const c = await this.dialogoSolicitud(f, 'editar');
    if (c && Object.keys(c).length) await this.guardar(f, c, 'guardado.');
  }

  protected async aprobar(f: Ficha): Promise<void> {
    const c = await this.dialogoSolicitud(f, 'aprobar');
    if (c) await this.guardar(f, c, 'aprobado.');
  }

  protected async solicitar(f: Ficha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Solicitar el viático',
      mensaje: `${f.viatico.ref} pasa de borrador a solicitado por ${this.pesos(f.viatico.montoSolicitado)}.`,
      aceptar: 'Solicitar',
      icono: 'send',
    });
    if (ok) await this.guardar(f, { estado: 1 }, 'solicitado.');
  }

  protected async anular(f: Ficha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Anular el viático',
      mensaje: `${f.viatico.ref} queda anulado y ya no se puede cambiar.`,
      aceptar: 'Anular',
      icono: 'block',
      peligro: true,
    });
    if (ok) await this.guardar(f, { estado: 5 }, 'anulado.');
  }

  protected async eliminar(f: Ficha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar el viático',
      mensaje: `${f.viatico.ref} se borra y no se puede recuperar.`,
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.eliminar(f.viatico.id);
      this.aviso.open(`${f.viatico.ref}: eliminado.`, 'Cerrar', { duration: 5000 });
      this.eliminada.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /**
   * Desembolsar, pagar el exceso o registrar el reintegro: el panel genera el egreso (o el recibo)
   * y devuelve su referencia.
   */
  protected async pagar(f: Ficha, tipo: DatosDialogoPagoViatico['tipo']): Promise<void> {
    const v = f.viatico;
    const r = await firstValueFrom(
      this.dialogo
        .open<DialogoPagoViatico, DatosDialogoPagoViatico, PagoViaticoHecho>(DialogoPagoViatico, {
          data: {
            tipo,
            id: v.id,
            ref: v.ref,
            solicitante: v.solicitante,
            monto:
              tipo === 'desembolso'
                ? v.montoAprobado
                : tipo === 'exceso'
                  ? f.totales.porPagar
                  : f.totales.porCobrar,
            desde: (tipo === 'desembolso' ? v.fechaAprobacion : v.fechaEntrega)?.slice(0, 10) ?? null,
          },
        })
        .afterClosed(),
    );
    if (!r) return;
    this.aviso.open(`${v.ref}: ${r.mensaje}`, 'Cerrar', { duration: 6000 });
    this.cambiada.emit();
    await this.cargar();
  }

  private async anularPago(
    f: Ficha,
    titulo: string,
    mensaje: string,
    llamar: () => Promise<{ mensaje: string }>,
    boton: { aceptar: string; icono: string; peligro: boolean } = {
      aceptar: 'Anular',
      icono: 'undo',
      peligro: true,
    },
  ): Promise<void> {
    const ok = await confirmar(this.dialogo, { titulo, mensaje, ...boton });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await llamar();
      this.aviso.open(`${f.viatico.ref}: ${r.mensaje}`, 'Cerrar', { duration: 6000 });
      this.cambiada.emit();
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected anularDesembolso(f: Ficha): Promise<void> {
    return this.anularPago(
      f,
      'Anular el desembolso',
      `Se anula el egreso del desembolso de ${f.viatico.ref} (con su asiento y el movimiento del banco) y el viático vuelve a Aprobado.`,
      () => this.api.anularDesembolso(f.viatico.id),
    );
  }

  protected anularExceso(f: Ficha): Promise<void> {
    return this.anularPago(
      f,
      'Anular el pago del exceso',
      `Se anula el egreso con que se pagó lo gastado de más en ${f.viatico.ref}; la deuda con el empleado vuelve a quedar pendiente.`,
      () => this.api.anularExceso(f.viatico.id),
    );
  }

  protected legalizar(f: Ficha): Promise<void> {
    const saldo = Number(f.totales.saldo);
    const resto =
      saldo > 0
        ? ` Quedan ${this.pesos(f.totales.saldo)} por cobrar al empleado.`
        : saldo < 0
          ? ` Quedan ${this.pesos(String(-saldo))} por pagar al empleado.`
          : '';
    return this.anularPago(
      f,
      'Legalizar el viático',
      `Se genera y valida la nota contable de la legalización de ${f.viatico.ref} (gastos por ${this.pesos(f.totales.gastado)} contra el anticipo) y el viático queda Legalizado.${resto}`,
      () => this.api.legalizar(f.viatico.id),
      { aceptar: 'Legalizar', icono: 'task_alt', peligro: false },
    );
  }

  protected revertirLegalizacion(f: Ficha): Promise<void> {
    return this.anularPago(
      f,
      'Revertir la legalización',
      `Se anula la nota contable de la legalización de ${f.viatico.ref} (con su asiento) y el viático vuelve a Desembolsado para corregir los gastos.`,
      () => this.api.revertirLegalizacion(f.viatico.id),
      { aceptar: 'Revertir', icono: 'undo', peligro: true },
    );
  }

  protected anularReintegro(f: Ficha): Promise<void> {
    return this.anularPago(
      f,
      'Anular el reintegro',
      `Se anula el recibo de caja del reintegro de ${f.viatico.ref} (con su asiento y el movimiento del banco); el saldo vuelve a quedar pendiente.`,
      () => this.api.anularReintegro(f.viatico.id),
    );
  }

  /** Programa el cobro del saldo por nómina (panel con desde, cuotas y autorización). */
  protected async cobrarNomina(f: Ficha): Promise<void> {
    const v = f.viatico;
    const mensaje = await firstValueFrom(
      this.dialogo
        .open<DialogoCobroNominaViatico, DatosDialogoCobroNomina, string>(
          DialogoCobroNominaViatico,
          { data: { id: v.id, ref: v.ref, solicitante: v.solicitante, saldo: f.totales.porCobrar } },
        )
        .afterClosed(),
    );
    if (!mensaje) return;
    this.aviso.open(`${v.ref}: ${mensaje}`, 'Cerrar', { duration: 6000 });
    this.cambiada.emit();
    await this.cargar();
  }

  protected anularCobroNomina(f: Ficha): Promise<void> {
    return this.anularPago(
      f,
      'Anular el cobro por nómina',
      `Se quitan de nómina las cuotas programadas para cobrar el saldo de ${f.viatico.ref}; el saldo vuelve a quedar pendiente.`,
      () => this.api.anularCobroNomina(f.viatico.id),
    );
  }

  protected hayErrores(f: Ficha): boolean {
    return f.validaciones.some((v) => v.nivel === 'error');
  }

  protected saldoTexto(f: Ficha): string {
    if (Number(f.totales.saldo) === 0) return 'Saldo';
    return this.negativo(f.totales.saldo) ? 'Gastó de más' : 'Saldo a favor de la empresa';
  }

  protected exportarGastos(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.gastos().map((g) => ({ ...g })),
      `viatico-${this.ficha()?.viatico.ref ?? this.id()}-gastos`,
    );
  }

  private async dialogoGasto(f: Ficha, idGasto?: number): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    let opciones;
    try {
      opciones = await this.api.opcionesGasto();
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return;
    } finally {
      this.ocupado.set(false);
    }
    const cambio = await firstValueFrom(
      this.dialogo
        .open<DialogoGasto, DatosDialogoGasto, boolean>(DialogoGasto, {
          data: {
            idViatico: f.viatico.id,
            ref: f.viatico.ref,
            idGasto,
            opciones,
            verSoportes: f.permisos.verSoportes,
          },
        })
        .afterClosed(),
    );
    if (cambio !== false) await this.recargarGastos();
  }

  /** Cambió un gasto: el monto gastado cambia también en el listado. */
  private async recargarGastos(): Promise<void> {
    await this.cargar();
    this.cambiada.emit();
  }

  protected registrarGasto(f: Ficha): void {
    void this.dialogoGasto(f);
  }

  protected editarGasto(f: Ficha, g: GastoViatico): void {
    void this.dialogoGasto(f, g.id);
  }

  /** Doble clic: editar si se puede; si no, ver sus soportes. */
  protected abrirGasto(f: Ficha, g: GastoViatico | undefined): void {
    if (!g) return;
    if (this.puedeGastos().editar) this.editarGasto(f, g);
    else if (this.puedeGastos().soportes) this.verSoportes(f, g);
  }

  protected verSoportes(f: Ficha, g: GastoViatico): void {
    void firstValueFrom(
      this.dialogo
        .open(DialogoSoportesGasto, {
          data: { base: this.api.baseSoportes(f.viatico.id, g.id), concepto: g.concepto },
        })
        .afterClosed(),
    ).then(() => this.cargar());
  }

  protected async eliminarGasto(f: Ficha, g: GastoViatico): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar el gasto',
      mensaje: `«${g.concepto}» por ${this.pesos(g.valor)} se borra con sus soportes y no se puede recuperar.`,
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.eliminarGasto(f.viatico.id, g.id);
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 4000 });
      await this.recargarGastos();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Un clic en una fila no abre nada (la ficha es de consulta). */
  protected nada(_: RecordClickEventArgs): void {
    /* consulta */
  }
}
