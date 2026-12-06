import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import {
  type CierreFila,
  CierreFiscalApi,
  type CuentaResultado,
  type VistaPreviaCierre,
} from './cierre-fiscal-api';
import { pesosLibro } from './contabilidad-api';

const ESTADOS: Record<number, string> = { 0: 'Borrador', 10: 'Validado', 20: 'Anulado' };

/**
 * Cierre fiscal (reemplaza cierreFiscal.php de integros, sin la pestaña de depreciaciones): cuentas
 * de utilidad y pérdida, vista previa de las clases 4 a 7 por cuenta y tercero, generar la nota de
 * cierre (periodo 13 si la empresa cierra periodos) e historial con anular. Lectura con
 * integros.contabilidad.read; escribir con integros.cierreFiscal.write.
 */
@Component({
  selector: 'erp-cierre-fiscal',
  imports: [
    Atajo,
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (aviso(); as a) {
      <div class="aviso" role="status"><mat-icon>check_circle</mat-icon> {{ a }}</div>
    }

    <section class="bloque">
      <h2>Cuentas del resultado del ejercicio</h2>
      <div class="fila">
        <mat-form-field class="cuenta">
          <mat-label>Cuenta de utilidad</mat-label>
          <input
            matInput
            erpAtajo="U"
            [disabled]="!puedeEscribir()"
            [ngModel]="utilidad()"
            (ngModelChange)="escribir('utilidad', $event)"
            (focus)="opciones.set([])"
            [matAutocomplete]="acU"
          />
          <mat-autocomplete
            #acU="matAutocomplete"
            panelWidth="26rem"
            (optionSelected)="utilidad.set($event.option.value)"
          >
            @for (x of opciones(); track x.codigo) {
              <mat-option [value]="x.codigo">{{ x.codigo }} · {{ x.nombre }}</mat-option>
            }
          </mat-autocomplete>
          <mat-hint>{{ nombreUtilidad() }}</mat-hint>
        </mat-form-field>
        <mat-form-field class="cuenta">
          <mat-label>Cuenta de pérdida</mat-label>
          <input
            matInput
            erpAtajo="R"
            [disabled]="!puedeEscribir()"
            [ngModel]="perdida()"
            (ngModelChange)="escribir('perdida', $event)"
            (focus)="opciones.set([])"
            [matAutocomplete]="acP"
          />
          <mat-autocomplete
            #acP="matAutocomplete"
            panelWidth="26rem"
            (optionSelected)="perdida.set($event.option.value)"
          >
            @for (x of opciones(); track x.codigo) {
              <mat-option [value]="x.codigo">{{ x.codigo }} · {{ x.nombre }}</mat-option>
            }
          </mat-autocomplete>
          <mat-hint>{{ nombrePerdida() }}</mat-hint>
        </mat-form-field>
        @if (puedeEscribir()) {
          <button
            mat-stroked-button
            erpAtajo="K"
            [disabled]="ocupado()"
            (click)="guardarCuentas()"
          >
            <mat-icon>save</mat-icon> Guardar cuentas
          </button>
        }
      </div>
    </section>

    <section class="bloque">
      <h2>Periodo a cerrar</h2>
      <div class="fila">
        <mat-form-field>
          <mat-label>Desde</mat-label>
          <input
            matInput
            type="date"
            erpAtajo="D"
            [(ngModel)]="desde"
            (ngModelChange)="previa.set(null)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Hasta</mat-label>
          <input
            matInput
            type="date"
            erpAtajo="H"
            [ngModel]="hasta()"
            (ngModelChange)="cambiarHasta($event)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fecha de la nota</mat-label>
          <input matInput type="date" erpAtajo="F" [(ngModel)]="fecha" />
          <mat-hint>Dentro del periodo; normalmente el último día.</mat-hint>
        </mat-form-field>
        <mat-form-field class="obs">
          <mat-label>Observación</mat-label>
          <input matInput erpAtajo="O" maxlength="5000" [(ngModel)]="observacion" />
        </mat-form-field>
      </div>
      <div class="fila">
        <button
          mat-stroked-button
          erpAtajo="P"
          [disabled]="ocupado()"
          (click)="verPrevia()"
        >
          <mat-icon>preview</mat-icon> Vista previa
        </button>
        @if (puedeEscribir()) {
          <button
            mat-flat-button
            erpAtajo="G"
            [disabled]="ocupado() || !previa() || previa()!.lineas.length === 0"
            (click)="generar()"
          >
            <mat-icon>lock_clock</mat-icon> Generar cierre
          </button>
        }
      </div>
    </section>

    @if (previa(); as p) {
      <section class="bloque">
        <h2>Vista previa ({{ p.lineas.length }} {{ p.lineas.length === 1 ? 'línea' : 'líneas' }})</h2>
        <div class="resumen">
          <div><span>Ingresos</span><b class="num">{{ pesos(p.resumen.ingresos) }}</b></div>
          <div><span>Gastos</span><b class="num">{{ pesos(p.resumen.gastos) }}</b></div>
          <div><span>Costos</span><b class="num">{{ pesos(p.resumen.costos) }}</b></div>
          <div [class.perdida]="p.resumen.tipo === 'perdida'">
            <span>{{ p.resumen.tipo === 'perdida' ? 'Pérdida' : 'Utilidad' }}</span>
            <b class="num">{{ pesos(p.resumen.resultado) }}</b>
          </div>
        </div>
        @if (p.cuentaFaltante) {
          <div class="error" role="alert">
            <mat-icon>warning</mat-icon> Configure la cuenta de
            {{ p.resumen.tipo === 'perdida' ? 'pérdida' : 'utilidad' }} antes de generar el cierre.
          </div>
        }
        @if (p.lineas.length === 0) {
          <p class="tenue">No hay saldos en las clases 4 a 7 para el periodo.</p>
        } @else {
          <div class="tabla">
            <table class="lineas">
              <thead>
                <tr>
                  <th>Cuenta</th>
                  <th>Nombre</th>
                  <th>Tercero</th>
                  <th>Clase</th>
                  <th class="num">Débito</th>
                  <th class="num">Crédito</th>
                </tr>
              </thead>
              <tbody>
                @for (l of p.lineas; track $index) {
                  <tr>
                    <td>{{ l.cuenta }}</td>
                    <td>{{ l.nombreCuenta }}</td>
                    <td>{{ l.tipoTercero === 0 ? '—' : l.tercero }}</td>
                    <td>{{ l.clase }}</td>
                    <td class="num">{{ cero(l.debito) ? '' : pesos(l.debito) }}</td>
                    <td class="num">{{ cero(l.credito) ? '' : pesos(l.credito) }}</td>
                  </tr>
                }
                @if (p.resultado; as r) {
                  <tr class="resultado">
                    <td>{{ r.cuenta }}</td>
                    <td>{{ r.nombreCuenta }}</td>
                    <td>—</td>
                    <td>{{ p.resumen.tipo === 'perdida' ? 'Pérdida' : 'Utilidad' }}</td>
                    <td class="num">{{ cero(r.debito) ? '' : pesos(r.debito) }}</td>
                    <td class="num">{{ cero(r.credito) ? '' : pesos(r.credito) }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr>
                  <td colspan="4">Totales</td>
                  <td class="num">{{ pesos(totales().debito) }}</td>
                  <td class="num">{{ pesos(totales().credito) }}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        }
      </section>
    }

    <section class="bloque">
      <h2>Historial de cierres</h2>
      @if (historial().length === 0) {
        <p class="tenue">Aún no hay cierres fiscales.</p>
      } @else {
        <div class="tabla">
          <table
            class="lineas historial"
            tabindex="0"
            aria-label="Historial de cierres (flechas para elegir, X para anular)"
            (keydown.arrowdown)="mover(1, $event)"
            (keydown.arrowup)="mover(-1, $event)"
          >
            <thead>
              <tr>
                <th>Nota</th>
                <th>Periodo</th>
                <th>Fecha</th>
                <th>Estado</th>
                <th>Usuario</th>
                <th class="num">Filas del asiento</th>
                <th>Observación</th>
              </tr>
            </thead>
            <tbody>
              @for (h of historial(); track h.id; let i = $index) {
                <tr [class.sel]="i === sel()" (click)="sel.set(i)">
                  <td>{{ h.ref }}</td>
                  <td>{{ h.desde }} a {{ h.hasta }}</td>
                  <td>{{ h.fecha }}</td>
                  <td>
                    <span class="chip" [class]="'chip e' + h.estado">{{ estado(h.estado) }}</span>
                  </td>
                  <td>{{ h.usuario }}</td>
                  <td class="num">{{ h.filasAsiento }}</td>
                  <td>{{ h.observacion }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (puedeEscribir()) {
          <div class="fila">
            <button
              mat-stroked-button
              class="peligro"
              erpAtajo="X"
              [disabled]="ocupado() || !anulable()"
              (click)="anular()"
            >
              <mat-icon>block</mat-icon> Anular cierre seleccionado
            </button>
          </div>
        }
      }
    </section>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    h2 {
      margin: 0 0 0.5rem;
      font-size: 1.05rem;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
    .cuenta {
      width: 18rem;
    }
    .obs {
      flex: 1;
      min-width: 16rem;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      white-space: pre-line;
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .aviso {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .resumen {
      display: flex;
      flex-wrap: wrap;
      gap: 1.5rem;
      margin-bottom: 0.75rem;
    }
    .resumen div {
      display: flex;
      flex-direction: column;
    }
    .resumen span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen .perdida b {
      color: var(--mat-sys-error);
    }
    .tabla {
      overflow-x: auto;
    }
    .lineas {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .lineas th,
    .lineas td {
      text-align: left;
      padding: 0.3rem 0.4rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .lineas .num {
      text-align: right;
      white-space: nowrap;
    }
    .lineas tfoot td {
      font-weight: 600;
    }
    .resultado td {
      font-weight: 600;
      background: var(--mat-sys-surface-container);
    }
    .historial tbody tr {
      cursor: pointer;
    }
    .historial tr.sel td {
      background: var(--mat-sys-secondary-container);
    }
    .chip {
      padding: 0.15rem 0.6rem;
      font-size: 0.8rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .chip.e10 {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.e20 {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class CierreFiscal implements OnInit {
  private readonly api = inject(CierreFiscalApi);
  private readonly dialogo = inject(MatDialog);
  private readonly sesion = inject(SesionService);

  protected readonly puedeEscribir = computed(() =>
    this.sesion.tiene('integros.cierreFiscal.write'),
  );
  protected readonly error = signal<string | null>(null);
  protected readonly aviso = signal<string | null>(null);
  protected readonly ocupado = signal(false);

  protected readonly utilidad = signal('');
  protected readonly perdida = signal('');
  private readonly guardadas = signal<{
    utilidad: CuentaResultado | null;
    perdida: CuentaResultado | null;
  }>({ utilidad: null, perdida: null });
  protected readonly opciones = signal<Array<{ codigo: string; nombre: string }>>([]);
  protected readonly nombreUtilidad = computed(() =>
    this.utilidad() === this.guardadas().utilidad?.codigo
      ? (this.guardadas().utilidad?.nombre ?? '')
      : '',
  );
  protected readonly nombrePerdida = computed(() =>
    this.perdida() === this.guardadas().perdida?.codigo
      ? (this.guardadas().perdida?.nombre ?? '')
      : '',
  );

  protected desde = '';
  protected readonly hasta = signal('');
  protected fecha = '';
  protected observacion = '';

  protected readonly previa = signal<VistaPreviaCierre | null>(null);
  protected readonly historial = signal<CierreFila[]>([]);
  protected readonly sel = signal(0);
  protected readonly anulable = computed(() => {
    const h = this.historial()[this.sel()];
    return !!h && h.estado !== 20;
  });
  protected readonly totales = computed(() => {
    const p = this.previa();
    let d = 0n;
    let c = 0n;
    for (const l of [...(p?.lineas ?? []), ...(p?.resultado ? [p.resultado] : [])]) {
      d += centavos(l.debito);
      c += centavos(l.credito);
    }
    return { debito: deCentavos(d), credito: deCentavos(c) };
  });

  private busqueda = 0;

  protected readonly pesos = pesosLibro;
  protected cero(v: string): boolean {
    return centavos(v) === 0n;
  }
  protected estado(e: number): string {
    return ESTADOS[e] ?? String(e);
  }

  async ngOnInit(): Promise<void> {
    await this.hacer(async () => {
      const r = await this.api.inicio();
      this.guardadas.set({ utilidad: r.utilidad, perdida: r.perdida });
      this.utilidad.set(r.utilidad?.codigo ?? '');
      this.perdida.set(r.perdida?.codigo ?? '');
      this.desde = r.sugerido.desde;
      this.hasta.set(r.sugerido.hasta);
      this.fecha = r.sugerido.hasta;
      this.historial.set(r.historial);
    });
  }

  private async hacer(fn: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    this.aviso.set(null);
    try {
      await fn();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async escribir(campo: 'utilidad' | 'perdida', v: unknown): Promise<void> {
    const texto = typeof v === 'string' ? v : '';
    (campo === 'utilidad' ? this.utilidad : this.perdida).set(texto);
    const n = ++this.busqueda;
    if (texto.trim().length < 2) {
      this.opciones.set([]);
      return;
    }
    try {
      const r = await this.api.cuentas(texto.trim());
      if (n === this.busqueda) this.opciones.set(r);
    } catch {
      /* La búsqueda es solo una ayuda. */
    }
  }

  /** Al cambiar el fin del periodo, la fecha de la nota lo sigue si iba igual. */
  protected cambiarHasta(v: string): void {
    if (this.fecha === this.hasta()) this.fecha = v;
    this.hasta.set(v);
    this.previa.set(null);
  }

  protected guardarCuentas(): Promise<void> {
    return this.hacer(async () => {
      const r = await this.api.guardarCuentas(this.utilidad().trim(), this.perdida().trim());
      this.guardadas.set(r);
      this.aviso.set('Cuentas guardadas.');
      if (this.previa()) await this.cargarPrevia();
    });
  }

  private async cargarPrevia(): Promise<void> {
    this.previa.set(await this.api.vistaPrevia(this.desde, this.hasta()));
  }

  protected verPrevia(): Promise<void> {
    return this.hacer(() => this.cargarPrevia());
  }

  protected async generar(): Promise<void> {
    const p = this.previa();
    if (!p) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Generar cierre fiscal',
      mensaje: `Se crea y valida la nota de cierre del ${this.desde} al ${this.hasta()} con fecha ${this.fecha}: deja en cero las cuentas de las clases 4 a 7 y lleva la ${p.resumen.tipo === 'perdida' ? 'pérdida' : 'utilidad'} de ${pesosLibro(p.resumen.resultado)} a su cuenta.`,
      aceptar: 'Generar',
      icono: 'lock_clock',
    });
    if (!ok) return;
    await this.hacer(async () => {
      const r = await this.api.generar({
        desde: this.desde,
        hasta: this.hasta(),
        fecha: this.fecha,
        observacion: this.observacion,
      });
      this.historial.set(await this.api.historial());
      this.sel.set(0);
      this.previa.set(null);
      this.aviso.set(`Cierre fiscal ${r.ref} generado con ${r.lineas} líneas.`);
    });
  }

  protected mover(delta: number, ev: Event): void {
    ev.preventDefault();
    const n = this.historial().length;
    this.sel.set(Math.min(n - 1, Math.max(0, this.sel() + delta)));
  }

  protected async anular(): Promise<void> {
    const h = this.historial()[this.sel()];
    if (!h || h.estado === 20) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Anular cierre fiscal',
      mensaje: `¿Anular ${h.ref} (${h.desde} a ${h.hasta})? Se quita su asiento y las cuentas de resultado vuelven a mostrar sus saldos.`,
      aceptar: 'Anular',
      peligro: true,
    });
    if (!ok) return;
    await this.hacer(async () => {
      this.historial.set(await this.api.anular(h.id));
      this.aviso.set(`Cierre ${h.ref} anulado.`);
    });
  }
}

function centavos(v: string): bigint {
  const m = /^\s*(-?)(\d*)(?:\.(\d{0,2}))?\s*$/.exec(v ?? '');
  if (!m) return 0n;
  const c = BigInt(m[2] || '0') * 100n + BigInt((m[3] ?? '').padEnd(2, '0') || '0');
  return m[1] === '-' ? -c : c;
}

function deCentavos(c: bigint): string {
  const neg = c < 0n;
  const a = neg ? -c : c;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}
