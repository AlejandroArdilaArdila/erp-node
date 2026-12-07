import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { pesosLibro } from './contabilidad-api';
import {
  ConsolidacionRetencionesApi,
  type FilaConciliacion,
  type MovimientoRetencion,
  RetencionesApi,
  RetencionesGestionApi,
} from './retenciones-api';

/** ¿La fila admite ajuste? (puedeAjustar de integros). */
export function puedeAjustar(f: FilaConciliacion): boolean {
  return (
    f.idTercero > 0 &&
    !f.periodo.startsWith('SI-') &&
    ['diferencia', 'certificada_sin_registrar', 'aceptada'].includes(f.estado) &&
    Math.abs(Number(f.certificado) - Number(f.registrado)) >= 1
  );
}

/** Centavos exactos de un texto decimal ("12.3" → 1230). */
const centavos = (v: string): number => {
  const [e = '0', d = ''] = v.replace('-', '').split('.');
  const n = Number(e) * 100 + Number((d + '00').slice(0, 2));
  return v.startsWith('-') ? -n : n;
};
const deCentavos = (c: number): string => {
  const a = Math.abs(c);
  return `${c < 0 ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
};

/**
 * Ajuste de la diferencia de una fila de la conciliación (postAjustar de integros): genera y valida
 * una nota contable con la cuenta de retención (tercero = el agente) contra la contrapartida.
 *
 * Teclas: R cuenta de retención, S sube / B baja lo registrado, V valor, C contrapartida, K banco
 * de la contrapartida (si varios bancos tienen su cuenta), E tercero de la contrapartida, F fecha,
 * O nota; G o Ctrl+S genera la nota; Esc cierra el panel.
 */
@Component({
  selector: 'erp-ajuste-retencion',
  imports: [
    Atajo,
    FormsModule,
    InputMoneda,
    MatAutocompleteModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="cifras">
      <div>
        <span>Registrado</span><b class="num">{{ pesos(fila().registrado) }}</b>
      </div>
      <div>
        <span>Certificado</span><b class="num">{{ pesos(fila().certificado) }}</b>
      </div>
      <div>
        <span>Ajuste sugerido</span><b class="num">{{ pesos(sugerido()) }}</b>
      </div>
    </div>
    <p class="tenue">
      Genera y valida una nota contable: la cuenta de retención (con el agente como tercero) contra
      la contrapartida que elija. Subir lo registrado es un débito a la retención; bajarlo, un
      crédito.
    </p>
    <form
      class="formulario"
      (keydown.control.s)="$event.preventDefault(); guardar()"
      (submit)="$event.preventDefault()"
    >
      <mat-form-field>
        <mat-label>Cuenta de retención</mat-label>
        <mat-select erpAtajo="R" name="cuenta" [(ngModel)]="cuenta">
          @for (c of cuentas(); track c.codigo) {
            <mat-option [value]="c.codigo">{{ c.codigo }} · {{ c.nombre }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <div class="fila">
        <mat-button-toggle-group
          name="sentido"
          [value]="sentido()"
          (change)="sentido.set($event.value)"
          aria-label="Sentido del ajuste"
        >
          <mat-button-toggle value="sube" erpAtajo="S">Sube lo registrado</mat-button-toggle>
          <mat-button-toggle value="baja" erpAtajo="B">Baja lo registrado</mat-button-toggle>
        </mat-button-toggle-group>
        <mat-form-field class="valor">
          <mat-label>Valor del ajuste</mat-label>
          <input matInput erpMoneda erpAtajo="V" name="valor" [(ngModel)]="valor" />
        </mat-form-field>
      </div>
      <mat-form-field>
        <mat-label>Contrapartida</mat-label>
        <input
          matInput
          erpAtajo="C"
          name="contrapartida"
          [ngModel]="contraTexto()"
          (ngModelChange)="buscarCuenta($event)"
          (focus)="$any($event.target).select()"
          [matAutocomplete]="acCu"
          placeholder="Código o nombre (p. ej. cartera del cliente)"
        />
        <mat-autocomplete #acCu="matAutocomplete" (optionSelected)="elegirCuenta($event.option.value)">
          @for (c of cuentasBuscadas(); track c.codigo) {
            <mat-option [value]="c">{{ c.codigo }} · {{ c.nombre }}</mat-option>
          }
        </mat-autocomplete>
      </mat-form-field>
      @if (bancosContra().length > 1) {
        <mat-form-field>
          <mat-label>Banco de la contrapartida</mat-label>
          <mat-select erpAtajo="K" name="banco" [ngModel]="idBanco()" (ngModelChange)="idBanco.set($event)">
            @for (b of bancosContra(); track b.id) {
              <mat-option [value]="b.id">{{ b.label }}</mat-option>
            }
          </mat-select>
          <mat-hint>Varios bancos usan esa cuenta: la nota deja el movimiento en el que elija.</mat-hint>
        </mat-form-field>
      } @else if (bancosContra().length === 1) {
        <p class="tenue">La nota deja el movimiento en el banco {{ bancosContra()[0]?.label }}.</p>
      }
      <mat-form-field>
        <mat-label>Tercero de la contrapartida</mat-label>
        <input
          matInput
          erpAtajo="E"
          name="tercero"
          [ngModel]="terceroTexto()"
          (ngModelChange)="buscarTercero($event)"
          (focus)="$any($event.target).select()"
          [matAutocomplete]="acTe"
        />
        <mat-autocomplete #acTe="matAutocomplete" (optionSelected)="elegirTercero($event.option.value)">
          @for (t of terceros(); track t.id) {
            <mat-option [value]="t">{{ t.nombre }}{{ t.nit ? ' · ' + t.nit : '' }}</mat-option>
          }
        </mat-autocomplete>
        <mat-hint>Por defecto, el mismo agente retenedor.</mat-hint>
      </mat-form-field>
      <mat-form-field>
        <mat-label>Fecha de la nota</mat-label>
        <input
          matInput
          erpAtajo="F"
          type="date"
          name="fecha"
          [min]="rango().desde"
          [max]="rango().hasta"
          [(ngModel)]="fecha"
        />
        <mat-hint>Dentro del periodo ({{ rango().desde }} a {{ rango().hasta }}).</mat-hint>
      </mat-form-field>
      <mat-form-field>
        <mat-label>Nota</mat-label>
        <input matInput erpAtajo="O" name="nota" maxlength="500" [(ngModel)]="nota" />
      </mat-form-field>
      <div class="acciones">
        <button
          mat-flat-button
          erpAtajo="G"
          type="button"
          [disabled]="ocupado() || !cuenta || !contrapartida() || !valor || faltaBanco()"
          (click)="guardar()"
        >
          <mat-icon>balance</mat-icon> Generar nota contable
        </button>
        <button mat-button type="button" erpAtajo="X" (click)="cancelado.emit()">Cancelar</button>
      </div>
    </form>
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      margin-bottom: 0.75rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .cifras {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
      gap: 0.5rem 1rem;
    }
    .cifras div {
      display: flex;
      flex-direction: column;
    }
    .cifras span,
    .tenue {
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .num {
      text-align: right;
      white-space: nowrap;
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
    .valor {
      flex: 1;
      min-width: 10rem;
    }
    .acciones {
      display: flex;
      gap: 0.75rem;
    }
  `,
})
export class AjusteRetencion implements OnInit {
  private readonly api = inject(RetencionesGestionApi);
  private readonly cons = inject(ConsolidacionRetencionesApi);
  private readonly retenciones = inject(RetencionesApi);

  readonly fila = input.required<FilaConciliacion>();
  /** Fechas del periodo de la fila. */
  readonly rango = input.required<{ desde: string; hasta: string }>();
  /** Movimientos de la fila: la cuenta con más valor es la sugerida. */
  readonly movimientos = input<MovimientoRetencion[]>([]);
  readonly guardado = output<{ refNota: string; valor: string }>();
  readonly cancelado = output<void>();

  protected readonly pesos = pesosLibro;
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly cuentas = signal<Array<{ codigo: string; nombre: string }>>([]);
  protected readonly cuentasBuscadas = signal<Array<{ codigo: string; nombre: string }>>([]);
  protected readonly terceros = signal<Array<{ id: number; nombre: string; nit: string }>>([]);
  protected readonly contrapartida = signal('');
  protected readonly bancos = signal<Array<{ id: number; label: string; cuenta: string }>>([]);
  protected readonly idBanco = signal<number | null>(null);
  /** Bancos conciliables de la cuenta de contrapartida (la nota deja ahí su movimiento). */
  protected readonly bancosContra = computed(() =>
    this.bancos().filter((b) => b.cuenta === this.contrapartida()),
  );
  protected readonly faltaBanco = computed(
    () => this.bancosContra().length > 1 && this.idBanco() === null,
  );
  protected readonly contraTexto = signal('');
  protected readonly idTercero = signal(0);
  protected readonly terceroTexto = signal('');
  protected readonly sentido = signal<'sube' | 'baja'>('sube');
  protected cuenta = '';
  protected valor = '';
  protected fecha = '';
  protected nota = '';

  /** Certificado − registrado (lo que falta registrar; negativo: sobra). */
  protected readonly sugerido = computed(() =>
    deCentavos(centavos(this.fila().certificado) - centavos(this.fila().registrado)),
  );

  async ngOnInit(): Promise<void> {
    const f = this.fila();
    const s = centavos(this.sugerido());
    this.sentido.set(s >= 0 ? 'sube' : 'baja');
    this.valor = deCentavos(Math.abs(s));
    const hoy = new Date().toLocaleDateString('sv-SE');
    const r = this.rango();
    this.fecha = hoy >= r.desde && hoy <= r.hasta ? hoy : r.hasta;
    this.idTercero.set(f.idTercero);
    this.terceroTexto.set(`${f.tercero}${f.nit ? ` · ${f.nit}` : ''}`);
    void this.api
      .bancosConciliables()
      .then((b) => this.bancos.set(b))
      .catch(() => undefined);
    try {
      const cuentas = await this.api.cuentasRetencion(f.tipo);
      this.cuentas.set(cuentas);
      const porCuenta = new Map<string, number>();
      for (const m of this.movimientos()) {
        porCuenta.set(m.cuenta, (porCuenta.get(m.cuenta) ?? 0) + Math.abs(Number(m.valor)));
      }
      const mejor = [...porCuenta].sort((a, b) => b[1] - a[1])[0]?.[0];
      this.cuenta =
        mejor && cuentas.some((c) => c.codigo === mejor)
          ? mejor
          : cuentas.length === 1
            ? (cuentas[0]?.codigo ?? '')
            : '';
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async buscarCuenta(v: unknown): Promise<void> {
    if (typeof v !== 'string') return;
    this.contraTexto.set(v);
    this.contrapartida.set('');
    this.idBanco.set(null);
    if (v.trim().length < 2) return this.cuentasBuscadas.set([]);
    this.cuentasBuscadas.set(await this.cons.cuentas(v.trim()).catch(() => []));
  }

  protected elegirCuenta(c: { codigo: string; nombre: string }): void {
    this.contrapartida.set(c.codigo);
    this.contraTexto.set(`${c.codigo} · ${c.nombre}`);
    this.idBanco.set(null);
  }

  protected async buscarTercero(v: unknown): Promise<void> {
    if (typeof v !== 'string') return;
    this.terceroTexto.set(v);
    this.idTercero.set(0);
    if (v.trim().length < 2) return this.terceros.set([]);
    this.terceros.set(await this.retenciones.terceros(v.trim()).catch(() => []));
  }

  protected elegirTercero(t: { id: number; nombre: string; nit: string }): void {
    this.idTercero.set(t.id);
    this.terceroTexto.set(`${t.nombre}${t.nit ? ` · ${t.nit}` : ''}`);
  }

  protected async guardar(): Promise<void> {
    if (this.ocupado() || !this.cuenta || !this.contrapartida() || !this.valor || this.faltaBanco())
      return;
    const f = this.fila();
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.ajustar({
        idTercero: f.idTercero,
        tipo: f.tipo,
        idCiudad: f.idCiudad,
        periodo: f.periodo,
        cuenta: this.cuenta,
        contrapartida: this.contrapartida(),
        idTerceroContrapartida: this.idTercero() || f.idTercero,
        fecha: this.fecha,
        valor: `${this.sentido() === 'baja' ? '-' : ''}${this.valor}`,
        nota: this.nota.trim(),
        idBancoContrapartida: this.bancosContra().length > 1 ? this.idBanco() : null,
      });
      this.guardado.emit({ refNota: r.refNota, valor: r.valor });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
