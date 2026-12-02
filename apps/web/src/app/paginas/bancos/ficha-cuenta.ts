import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatPaginatorModule, type PageEvent } from '@angular/material/paginator';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { type MatTabChangeEvent, MatTabsModule } from '@angular/material/tabs';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { confirmar } from '../../nucleo/confirmacion';
import { DocumentosFicha, horaAmPm } from '../../nucleo/pestanas-ficha';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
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
 * Ficha de una cuenta bancaria o caja en consulta (custom/integros/bank/card.php en lectura y sus
 * movimientos): resumen con el saldo, datos de la cuenta, movimientos con saldo acumulado y
 * documentos.
 */
@Component({
  selector: 'erp-ficha-cuenta',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatPaginatorModule,
    MatProgressBarModule,
    MatTabsModule,
    DocumentosFicha,
    ResumenFicha,
    FormularioCuenta,
  ],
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
            <div class="filtros">
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>Desde</mat-label>
                <input
                  matInput
                  type="date"
                  [value]="fechaDesde()"
                  (change)="cambiarDesde($any($event.target).value)"
                />
              </mat-form-field>
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>Hasta</mat-label>
                <input
                  matInput
                  type="date"
                  [value]="fechaHasta()"
                  (change)="cambiarHasta($any($event.target).value)"
                />
              </mat-form-field>
            </div>
            @if (cargandoMovimientos()) {
              <mat-progress-bar mode="indeterminate" />
            }
            <div class="desliza">
              <table class="tabla">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Descripción</th>
                    <th>Tercero / pago</th>
                    <th>Modo</th>
                    <th class="num">Entra</th>
                    <th class="num">Sale</th>
                    <th class="num">Saldo</th>
                    <th>Conc.</th>
                  </tr>
                </thead>
                <tbody>
                  @for (m of movimientos(); track m.id) {
                    <tr>
                      <td class="fecha">
                        {{ fecha(m.fechaValor) }}
                        @if (m.fechaOperacion && m.fechaOperacion !== m.fechaValor) {
                          <span class="tenue">op. {{ fecha(m.fechaOperacion) }}</span>
                        }
                      </td>
                      <td>
                        {{ m.descripcion }}
                        @if (m.numero) {
                          <span class="tenue"> · N.º {{ m.numero }}</span>
                        }
                      </td>
                      <td>
                        @if (m.idTercero) {
                          <a [href]="'/v/terceros/' + m.idTercero" target="_blank" rel="noopener">{{
                            m.tercero
                          }}</a>
                        }
                        @if (m.pago) {
                          <span class="tenue">{{ m.idTercero ? ' · ' : '' }}{{ m.pago.ref }}</span>
                        }
                      </td>
                      <td>{{ m.nombreTipo ?? m.tipo }}</td>
                      <td class="num">{{ +m.monto > 0 ? pesos(m.monto) : '' }}</td>
                      <td class="num negativo">{{ +m.monto < 0 ? pesos(abs(m.monto)) : '' }}</td>
                      <td class="num" [class.negativo]="+m.saldo < 0">{{ pesos(m.saldo) }}</td>
                      <td>{{ m.conciliado ? 'Sí' : '' }}</td>
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="8" class="vacio">
                        Sin movimientos{{ fechaDesde() || fechaHasta() ? ' en esas fechas' : '' }}.
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <mat-paginator
              [length]="totalMovimientos()"
              [pageIndex]="pagina()"
              [pageSize]="tamano()"
              [pageSizeOptions]="[50, 100, 200, 500]"
              (page)="paginar($event)"
            />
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
    .filtros {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
      margin-bottom: 0.5rem;
    }
    .desliza {
      overflow-x: auto;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.35rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
      vertical-align: top;
    }
    .tabla thead th {
      background: var(--mat-sys-surface-container-high);
    }
    .tabla tbody tr:nth-child(even) {
      background: var(--mat-sys-surface-container-lowest);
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

  protected readonly movimientos = signal<MovimientoCuenta[]>([]);
  protected readonly totalMovimientos = signal(0);
  protected readonly pagina = signal(0);
  protected readonly tamano = signal(50);
  protected readonly fechaDesde = signal('');
  protected readonly fechaHasta = signal('');
  protected readonly cargandoMovimientos = signal(false);
  private movimientosCargados = false;

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
  }

  private async cargar(id: number): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    this.movimientosCargados = false;
    this.movimientos.set([]);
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

  /** Los movimientos se piden al abrir su pestaña. */
  protected pestana(e: MatTabChangeEvent): void {
    if (e.index === 1 && !this.movimientosCargados) void this.cargarMovimientos();
  }

  private async cargarMovimientos(): Promise<void> {
    const c = this.c();
    if (!c) return;
    this.cargandoMovimientos.set(true);
    try {
      const r = await this.api.movimientos(c.id, {
        desde: this.pagina() * this.tamano(),
        cantidad: this.tamano(),
        fechaDesde: this.fechaDesde() || undefined,
        fechaHasta: this.fechaHasta() || undefined,
      });
      this.movimientos.set(r.movimientos);
      this.totalMovimientos.set(r.total);
      this.movimientosCargados = true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargandoMovimientos.set(false);
    }
  }

  protected paginar(e: PageEvent): void {
    this.pagina.set(e.pageIndex);
    this.tamano.set(e.pageSize);
    void this.cargarMovimientos();
  }

  protected cambiarDesde(v: string): void {
    this.fechaDesde.set(v);
    this.pagina.set(0);
    void this.cargarMovimientos();
  }

  protected cambiarHasta(v: string): void {
    this.fechaHasta.set(v);
    this.pagina.set(0);
    void this.cargarMovimientos();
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
