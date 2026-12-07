import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { type MatTabChangeEvent, MatTabsModule } from '@angular/material/tabs';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridComponent,
  GridModule,
  PageService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { DocumentosFicha, horaAmPm } from '../../nucleo/pestanas-ficha';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { FormularioCuenta } from './formulario-cuenta';
import { formatoPesos } from '../terceros/formato-tercero';
import {
  BancosApi,
  ESTADOS_CUENTA,
  type FichaCuenta,
  type MovimientoCuenta,
  TIPOS_CUENTA,
  USOS_CUENTA,
} from './bancos-api';

/**
 * Fila de la grilla de movimientos: montos como número solo para la columna (se muestran y
 * exportan desde el texto exacto del movimiento original).
 */
interface FilaMovimiento {
  id: number;
  fechaValor: string | null;
  descripcion: string;
  tercero: string;
  modo: string;
  entra: number | null;
  sale: number | null;
  saldo: number;
  conciliado: string;
  original: MovimientoCuenta;
}

const aFilaMovimiento = (m: MovimientoCuenta): FilaMovimiento => ({
  id: m.id,
  fechaValor: m.fechaValor,
  descripcion: m.descripcion ?? '',
  tercero: m.tercero ?? '',
  modo: m.nombreTipo ?? m.tipo ?? '',
  entra: +m.monto > 0 ? Number(m.monto) : null,
  sale: +m.monto < 0 ? -Number(m.monto) : null,
  saldo: Number(m.saldo),
  conciliado: m.conciliado ? 'Sí' : '',
  original: m,
});

/**
 * Ficha de una cuenta bancaria o caja en consulta (custom/integros/bank/card.php en lectura y sus
 * movimientos): resumen con el saldo, datos de la cuenta, movimientos con saldo acumulado y
 * documentos.
 *
 * Movimientos en la grilla `banco-movimientos`, paginada en el servidor (el saldo acumulado lo
 * calcula el servidor en orden de fecha). El servidor solo filtra por fecha: la columna Fecha tiene
 * el filtro por rango (reemplaza los campos Desde/Hasta) y las demás columnas no filtran ni ordenan.
 * Exportar trae todas las páginas con el filtro aplicado.
 */
@Component({
  selector: 'erp-ficha-cuenta',
  imports: [
    BarraGrilla,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatTabsModule,
    DocumentosFicha,
    ResumenFicha,
    FormularioCuenta,
    VistaGrilla,
  ],
  providers: [PageService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ficha-fija' },
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (c(); as c) {
      <erp-resumen-ficha
        [titulo]="c.etiqueta"
        [detalle]="c.ref + (c.banco ? ' · ' + c.banco : '') + (c.numero ? ' · ' + c.numero : '')"
        [icono]="c.tipo === 2 ? 'point_of_sale' : 'account_balance'"
        [inactivo]="c.estado === 'cerrada'"
        [documentos]="'/api/web/bancos/' + c.id"
      >
        <span class="chip" [class.activo]="c.estado === 'abierta'">{{ estados[c.estado] }}</span>
        <span class="chip">{{ tipos[c.tipo] ?? c.tipo }}</span>
        <span class="chip">Uso: {{ usos[c.uso] ?? c.uso }}</span>
        <ng-container acciones>
          @if (puedeConfigurar() && !editando()) {
            <div class="acciones">
              <button mat-stroked-button (click)="editando.set(true)" [disabled]="ocupado()">
                <mat-icon>edit</mat-icon> Editar
              </button>
              @if (c.estado === 'abierta') {
                <button mat-button (click)="cambiarEstado(c.id, false)" [disabled]="ocupado()">
                  <mat-icon>block</mat-icon> Deshabilitar
                </button>
              } @else {
                <button mat-button (click)="cambiarEstado(c.id, true)" [disabled]="ocupado()">
                  <mat-icon>check_circle</mat-icon> Habilitar
                </button>
              }
              <button
                mat-button
                class="peligro"
                (click)="eliminar(c.id, c.etiqueta)"
                [disabled]="ocupado()"
              >
                <mat-icon>delete</mat-icon> Eliminar
              </button>
            </div>
          }
          <div class="saldo">
            <span>Saldo</span>
            <strong class="moneda" [class.negativo]="+c.saldo < 0">{{ pesos(c.saldo) }}</strong>
          </div>
        </ng-container>
      </erp-resumen-ficha>

      @if (editando()) {
        <div class="edicion">
          <erp-formulario-cuenta
            [idCuenta]="c.id"
            (guardada)="guardada()"
            (cancelar)="editando.set(false)"
          />
        </div>
      } @else {
        <mat-tab-group
          mat-stretch-tabs="false"
          animationDuration="150ms"
          class="pestanas"
          (selectedTabChange)="pestana($event)"
        >
          <mat-tab label="Cuenta">
            <dl class="info">
              <dt>Referencia</dt>
              <dd>{{ c.ref }}</dd>
              <dt>Nombre</dt>
              <dd>{{ c.etiqueta }}</dd>
              <dt>Tipo</dt>
              <dd>{{ tipos[c.tipo] ?? c.tipo }}</dd>
              <dt>Uso (integros)</dt>
              <dd>{{ usos[c.uso] ?? c.uso }}</dd>
              <dt>Moneda</dt>
              <dd>{{ c.moneda }}</dd>
              <dt>Cuenta contable</dt>
              <dd [class.negativo]="!c.cuentaContable">
                {{
                  c.cuentaContable
                    ? c.cuentaContable +
                      (c.nombreCuentaContable ? ' · ' + c.nombreCuentaContable : '')
                    : 'Sin cuenta contable: no puede recibir pagos con recibo de caja'
                }}
              </dd>
              @if (c.diario) {
                <dt>Diario contable</dt>
                <dd>{{ c.diario }}</dd>
              }
              @if (c.medioPagoDian) {
                <dt>Medio de pago DIAN</dt>
                <dd>{{ c.medioPagoDian }}</dd>
              }
              <dt>Conciliable</dt>
              <dd>{{ c.conciliable ? 'Sí' : 'No' }}</dd>
              @if (c.minimoPermitido) {
                <dt>Saldo mínimo permitido</dt>
                <dd class="moneda">{{ pesos(c.minimoPermitido) }}</dd>
              }
              @if (c.minimoDeseado) {
                <dt>Saldo mínimo deseado</dt>
                <dd class="moneda">{{ pesos(c.minimoDeseado) }}</dd>
              }
            </dl>
            @if (c.tipo !== 2) {
              <h3>Banco</h3>
              <dl class="info">
                <dt>Banco</dt>
                <dd>{{ c.banco ?? '—' }}</dd>
                <dt>Número</dt>
                <dd>{{ c.numero ?? '—' }}</dd>
                @if (c.iban) {
                  <dt>IBAN</dt>
                  <dd>{{ c.iban }}</dd>
                }
                @if (c.bic) {
                  <dt>BIC / SWIFT</dt>
                  <dd>{{ c.bic }}</dd>
                }
                @if (c.direccionBanco) {
                  <dt>Dirección del banco</dt>
                  <dd>{{ c.direccionBanco }}</dd>
                }
                @if (c.titular) {
                  <dt>Titular</dt>
                  <dd>{{ c.titular }}{{ c.direccionTitular ? ' · ' + c.direccionTitular : '' }}</dd>
                }
                @if (c.terceroBanco) {
                  <dt>Tercero del banco</dt>
                  <dd>
                    <a [href]="'/v/terceros/' + c.idTerceroBanco" target="_blank" rel="noopener">{{
                      c.terceroBanco
                    }}</a>
                  </dd>
                }
              </dl>
            }
            <h3>Otros</h3>
            <dl class="info">
              @if (c.pais) {
                <dt>País</dt>
                <dd>{{ c.pais }}{{ c.departamento ? ' · ' + c.departamento : '' }}</dd>
              }
              @if (c.url) {
                <dt>Sitio web</dt>
                <dd>
                  <a [href]="c.url" target="_blank" rel="noopener noreferrer">{{ c.url }}</a>
                </dd>
              }
              @if (c.comentario) {
                <dt>Comentario</dt>
                <dd class="nota">{{ c.comentario }}</dd>
              }
              <dt>Creada</dt>
              <dd>{{ fecha(c.creada) }}{{ c.autor ? ' por ' + c.autor : '' }}</dd>
            </dl>
          </mat-tab>

          <mat-tab [label]="'Movimientos (' + c.movimientos + ')'">
            <ng-template matTabContent>
              @if (mov.error(); as e) {
                <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
              }
              <div class="contenedor-grilla" [class.cargando]="mov.cargando()">
                <ejs-grid
                  #grillaMov
                  erpVistaGrilla="banco-movimientos"
                  #vista="vistaGrilla"
                  [dataSource]="mov.datos()"
                  locale="es"
                  height="100%"
                  [allowPaging]="true"
                  [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
                  [allowSorting]="false"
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
                  (dataStateChange)="mov.cargar($event)"
                >
                  <ng-template #toolbarTemplate>
                    <erp-barra-grilla
                      [vista]="vista"
                      [filtrosActivos]="mov.filtros.filtros().size"
                      [ocupado]="mov.exportando()"
                      ayudaExcel="Exportar a Excel (todas las páginas, con el filtro de fechas)"
                      (excel)="exportar(vista, 'excel')"
                      (csv)="exportar(vista, 'csv')"
                      (recargar)="mov.cargar()"
                      (quitarFiltros)="mov.filtros.limpiar()"
                    />
                  </ng-template>
                  <ng-template #emptyRecordTemplate>
                    <span class="tenue"
                      >Sin movimientos{{
                        mov.filtros.filtros().size ? ' en esas fechas' : ''
                      }}.</span
                    >
                  </ng-template>
                  <e-columns>
                    <e-column field="fechaValor" headerText="Fecha" width="190">
                      <ng-template #template let-m>
                        <span class="fecha">
                          {{ fecha(m.original.fechaValor) }}
                          @if (
                            m.original.fechaOperacion &&
                            m.original.fechaOperacion !== m.original.fechaValor
                          ) {
                            <span class="tenue">op. {{ fecha(m.original.fechaOperacion) }}</span>
                          }
                        </span>
                      </ng-template>
                      <ng-template #filterTemplate>
                        <erp-filtro-columna
                          campo="fechaValor"
                          tipo="fecha"
                          [filtros]="mov.filtros"
                        />
                      </ng-template>
                    </e-column>
                    <e-column
                      field="descripcion"
                      headerText="Descripción"
                      width="260"
                      [allowFiltering]="false"
                    >
                      <ng-template #template let-m>
                        {{ m.original.descripcion }}
                        @if (m.original.numero) {
                          <span class="tenue"> · N.º {{ m.original.numero }}</span>
                        }
                      </ng-template>
                    </e-column>
                    <e-column
                      field="tercero"
                      headerText="Tercero / pago"
                      width="220"
                      [allowFiltering]="false"
                    >
                      <ng-template #template let-m>
                        @if (m.original.idTercero) {
                          <a
                            [href]="'/v/terceros/' + m.original.idTercero"
                            target="_blank"
                            rel="noopener"
                            >{{ m.original.tercero }}</a
                          >
                        }
                        @if (m.original.pago) {
                          <span class="tenue"
                            >{{ m.original.idTercero ? ' · ' : '' }}{{ m.original.pago.ref }}</span
                          >
                        }
                      </ng-template>
                    </e-column>
                    <e-column field="modo" headerText="Modo" width="140" [allowFiltering]="false" />
                    <e-column
                      field="entra"
                      headerText="Entra"
                      width="140"
                      textAlign="Right"
                      type="number"
                      [allowFiltering]="false"
                    >
                      <ng-template #template let-m>{{
                        +m.original.monto > 0 ? pesos(m.original.monto) : ''
                      }}</ng-template>
                    </e-column>
                    <e-column
                      field="sale"
                      headerText="Sale"
                      width="140"
                      textAlign="Right"
                      type="number"
                      [allowFiltering]="false"
                    >
                      <ng-template #template let-m>
                        <span class="negativo">{{
                          +m.original.monto < 0 ? pesos(abs(m.original.monto)) : ''
                        }}</span>
                      </ng-template>
                    </e-column>
                    <e-column
                      field="saldo"
                      headerText="Saldo"
                      width="150"
                      textAlign="Right"
                      type="number"
                      [allowFiltering]="false"
                    >
                      <ng-template #template let-m>
                        <span [class.negativo]="+m.original.saldo < 0">{{
                          pesos(m.original.saldo)
                        }}</span>
                      </ng-template>
                    </e-column>
                    <e-column
                      field="conciliado"
                      headerText="Conc."
                      width="90"
                      [allowFiltering]="false"
                    />
                  </e-columns>
                </ejs-grid>
              </div>
            </ng-template>
          </mat-tab>

          <mat-tab label="Documentos">
            <ng-template matTabContent>
              <erp-documentos-ficha [base]="'/api/web/bancos/' + c.id" />
            </ng-template>
          </mat-tab>
        </mat-tab-group>
      }
    }
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem;
      margin-right: 1rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .edicion {
      flex: 1;
      min-height: 0;
      overflow: auto;
    }
    .saldo {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
    }
    .saldo span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .saldo strong {
      font: var(--mat-sys-headline-small);
      font-variant-numeric: tabular-nums;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
    }
    h3 {
      margin: 1.25rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.3rem 1rem;
      margin: 0;
      font-size: 0.9rem;
    }
    .info dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .info dd {
      margin: 0;
    }
    .nota {
      white-space: pre-line;
    }
    .contenedor-grilla {
      height: max(20rem, calc(100dvh - 24rem));
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .fecha {
      white-space: nowrap;
    }
    .fecha .tenue {
      display: block;
      font-size: 0.78rem;
    }
    .tenue,
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .negativo {
      color: var(--mat-sys-error);
    }
  `,
})
export class FichaCuentaComponente {
  private readonly api = inject(BancosApi);
  readonly id = input.required<number>();
  /** Título para el panel ("ref · nombre"). */
  readonly cargada = output<string>();
  /** Se guardó, deshabilitó o eliminó (para refrescar el listado). */
  readonly cambiada = output<void>();
  readonly eliminada = output<void>();
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  protected readonly editando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly puedeConfigurar = () => this.sesion.tiene('banque.configurer');

  protected readonly tipos = TIPOS_CUENTA;
  protected readonly usos = USOS_CUENTA;
  protected readonly estados = ESTADOS_CUENTA;
  protected readonly pesos = formatoPesos;
  protected readonly c = signal<FichaCuenta | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);

  private readonly grillaMov = viewChild<GridComponent>('grillaMov');
  /** Movimientos de la cuenta: página, tamaño y filtro de fechas van al servidor. */
  protected readonly mov = new CargadorGrilla<MovimientoCuenta, FilaMovimiento>(
    (q) => this.pedirMovimientos(q),
    aFilaMovimiento,
    [],
  );

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
    let primera = true;
    effect(() => {
      this.mov.filtros.filtros();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => this.mov.volverAPrimeraPagina(this.grillaMov()));
    });
  }

  private async cargar(id: number): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    this.mov.datos.set({ result: [], count: 0 });
    this.mov.ultimoEstado = { ...this.mov.ultimoEstado, skip: 0 };
    this.mov.filtros.limpiar();
    try {
      const c = await this.api.ficha(id);
      this.c.set(c);
      this.cargada.emit(`${c.ref} · ${c.etiqueta}`);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected async guardada(): Promise<void> {
    this.editando.set(false);
    await this.cargar(this.id());
    this.cambiada.emit();
  }

  protected async cambiarEstado(id: number, habilitar: boolean): Promise<void> {
    if (!habilitar) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Deshabilitar la cuenta',
        mensaje:
          'No se ofrecerá para nuevos pagos ni recibos. Su saldo y movimientos se conservan.',
        aceptar: 'Deshabilitar',
      });
      if (!ok) return;
    }
    this.ocupado.set(true);
    try {
      await this.api.estado(id, habilitar);
      await this.cargar(id);
      this.cambiada.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(id: number, nombre: string): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar la cuenta',
      mensaje: `¿Eliminar "${nombre}"? Solo se puede si no tiene movimientos ni documentos.`,
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    try {
      await this.api.eliminar(id);
      this.aviso.open('Cuenta eliminada.', 'Cerrar', { duration: 3000 });
      this.eliminada.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /**
   * Los movimientos se piden al abrir su pestaña. La grilla se crea de nuevo en cada visita
   * (empieza en la primera página), así que se pide la primera página con el filtro actual.
   */
  protected pestana(e: MatTabChangeEvent): void {
    if (e.index === 1) void this.mov.cargar({ ...this.mov.ultimoEstado, skip: 0 });
  }

  /** Consulta de la grilla → API de movimientos (solo página y rango de fechas). */
  private async pedirMovimientos(
    q: ConsultaServidor,
  ): Promise<{ filas: MovimientoCuenta[]; total: number }> {
    const c = this.c();
    if (!c) return { filas: [], total: 0 };
    const fecha = (operador: 'mayorIgual' | 'menorIgual') =>
      q.filtros.find((f) => f.campo === 'fechaValor' && f.operador === operador)?.valores[0] as
        string | undefined;
    const r = await this.api.movimientos(c.id, {
      desde: q.desde,
      cantidad: q.cantidad,
      fechaDesde: fecha('mayorIgual'),
      fechaHasta: fecha('menorIgual'),
    });
    return { filas: r.movimientos, total: r.total };
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const c = this.c();
    void this.mov.exportar(vista, formato, `movimientos-${c?.ref ?? 'cuenta'}`, (m) => ({
      fechaValor: this.fecha(m.fechaValor),
      descripcion: (m.descripcion ?? '') + (m.numero ? ` · N.º ${m.numero}` : ''),
      tercero: [m.tercero, m.pago?.ref].filter(Boolean).join(' · '),
      modo: m.nombreTipo ?? m.tipo ?? '',
      entra: +m.monto > 0 ? m.monto : '',
      sale: +m.monto < 0 ? this.abs(m.monto) : '',
      saldo: m.saldo,
      conciliado: m.conciliado ? 'Sí' : '',
    }));
  }

  protected abs(t: string): string {
    return t.replace(/^-/, '');
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a}${h ? ` ${horaAmPm(h)}` : ''}`;
  }
}
