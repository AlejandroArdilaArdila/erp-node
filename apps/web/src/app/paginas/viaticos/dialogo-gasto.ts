import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  type MatAutocompleteSelectedEvent,
  MatAutocompleteModule,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Atajo } from '../../nucleo/atajos/atajo';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { DocumentosFicha } from '../../nucleo/pestanas-ficha';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type CuentaGasto,
  type GastoEscrito,
  type OpcionesGastoViatico,
  type OpcionGasto,
  ViaticosApi,
} from './viaticos-api';

export interface DatosDialogoGasto {
  idViatico: number;
  ref: string;
  /** Sin id: gasto nuevo (después de guardarlo se pueden agregar sus soportes). */
  idGasto?: number;
  opciones: OpcionesGastoViatico;
  /** Ver y agregar soportes («Ver los soportes de los gastos»). */
  verSoportes: boolean;
}

const hoy = () => new Date().toLocaleDateString('sv-SE');
/** Pesos enteros: la caja de moneda puede dar "1500.00"; el servidor rechaza los decimales. */
const enteros = (v: string) => (v || '').replace(/\.0+$/, '');

/** Tarifa decimal exacta ("0.02500") como fracción de BigInt. */
function fraccion(p: string): { num: bigint; den: bigint } | null {
  if (!/^\d+(\.\d+)?$/.test(p.trim())) return null;
  const [e = '0', d = ''] = p.trim().split('.');
  const num = BigInt(`${e}${d}`);
  return num > 0n ? { num, den: 10n ** BigInt(d.length) } : null;
}
/** a × num ÷ den redondeado al peso (Math.round del ERP actual, sin pasar por float). */
function multiplicar(a: string, num: bigint, den: bigint): string {
  return String((BigInt(a) * num * 2n + den) / (2n * den));
}

/**
 * Registrar o editar un gasto del viático desembolsado (form_detalle_viatico.html.twig y
 * detalle_viatico.js): concepto, fecha, cuenta contable (si es de un grupo con base, la base y el
 * valor se calculan con la tarifa de la cuenta), centro de costos, responsable (tercero o usuario)
 * y «sin soporte». Al guardar un gasto nuevo, el panel sigue abierto para agregarle los soportes
 * (pdf, jpg o png). G o Ctrl+S guarda. Devuelve true si algo cambió.
 */
@Component({
  selector: 'erp-dialogo-gasto',
  imports: [
    Atajo,
    DocumentosFicha,
    FormsModule,
    InputMoneda,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatRadioModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'guardarAtajo($event)' },
  template: `
    <h2 mat-dialog-title>{{ titulo() }}</h2>
    <mat-dialog-content>
      @if (ocupado()) {
        <mat-progress-bar mode="indeterminate" />
      }
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      <mat-form-field class="ancho">
        <mat-label>Concepto</mat-label>
        <textarea
          matInput
          rows="2"
          maxlength="200"
          required
          erpAtajo="C"
          [(ngModel)]="concepto"
          placeholder="Describe el gasto"
        ></textarea>
        <mat-hint align="end">{{ concepto.length }}/200</mat-hint>
      </mat-form-field>
        <mat-form-field class="ancho">
          <mat-label>Cuenta contable</mat-label>
          <input
            matInput
            required
            erpAtajo="U"
            erpAtajoEtiqueta="Buscar la cuenta"
            [ngModel]="textoCuenta()"
            (ngModelChange)="buscar('cuenta', $event)"
            [matAutocomplete]="autoCuenta"
            placeholder="Código o nombre"
            autocomplete="off"
          />
          <mat-autocomplete
            #autoCuenta="matAutocomplete"
            (optionSelected)="elegirCuenta($event)"
          >
            @for (c of cuentas(); track c.codigo) {
              <mat-option [value]="c">{{ c.codigo }} · {{ c.nombre }}</mat-option>
            }
          </mat-autocomplete>
        </mat-form-field>
      <div class="rejilla">
        <mat-form-field>
          <mat-label>Fecha</mat-label>
          <input matInput type="date" required [max]="maximo" [(ngModel)]="fecha" />
        </mat-form-field>
        @if (conBase()) {
          <mat-form-field>
            <mat-label>Base</mat-label>
            <input
              matInput
              erpMoneda
              erpAtajo="B"
              [ngModel]="base()"
              (ngModelChange)="cambiarBase($event)"
            />
            <span matTextPrefix>$&nbsp;</span>
            <mat-hint>Tarifa {{ tarifaTexto() }}</mat-hint>
          </mat-form-field>
        }
        <mat-form-field>
          <mat-label>Valor</mat-label>
          <input
            matInput
            erpMoneda
            required
            erpAtajo="V"
            [ngModel]="valor()"
            (ngModelChange)="cambiarValor($event)"
          />
          <span matTextPrefix>$&nbsp;</span>
        </mat-form-field>
        @if (d.opciones.centros) {
          <mat-form-field>
            <mat-label>Centro de costos</mat-label>
            <input
              matInput
              required
              [ngModel]="textoCentro()"
              (ngModelChange)="buscar('centro', $event)"
              [matAutocomplete]="autoCentro"
              autocomplete="off"
            />
            <mat-autocomplete
              #autoCentro="matAutocomplete"
              (optionSelected)="elegirCentro($event)"
            >
              @for (c of centros(); track c.id) {
                <mat-option [value]="c">{{ c.nombre }}</mat-option>
              }
            </mat-autocomplete>
          </mat-form-field>
        }
      </div>
      <div class="responsable">
        <span class="etiqueta">Responsable</span>
        <mat-radio-group [ngModel]="tipo()" (ngModelChange)="cambiarTipo($event)">
          <mat-radio-button [value]="2">Tercero</mat-radio-button>
          <mat-radio-button [value]="1">Usuario</mat-radio-button>
        </mat-radio-group>
      </div>
      @if (tipo() === 2) {
        <mat-form-field class="ancho">
          <mat-label>Tercero</mat-label>
          <input
            matInput
            required
            erpAtajo="T"
            erpAtajoEtiqueta="Buscar el tercero"
            [ngModel]="textoTercero()"
            (ngModelChange)="buscar('tercero', $event)"
            [matAutocomplete]="autoTercero"
            placeholder="Nombre o NIT"
            autocomplete="off"
          />
          <mat-autocomplete
            #autoTercero="matAutocomplete"
            (optionSelected)="elegirTercero($event)"
          >
            @for (t of terceros(); track t.id) {
              <mat-option [value]="t">{{ t.nombre }}</mat-option>
            }
          </mat-autocomplete>
        </mat-form-field>
      } @else {
        <mat-form-field class="ancho">
          <mat-label>Usuario</mat-label>
          <mat-select required [ngModel]="idUsuario()" (ngModelChange)="idUsuario.set($event)">
            @for (u of usuarios(); track u.id) {
              <mat-option [value]="u.id">{{ u.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      <mat-checkbox [(ngModel)]="sinSoporte">Gasto sin soporte (no hay factura ni recibo)</mat-checkbox>

      @if (idGasto(); as idGasto) {
        @if (d.verSoportes) {
          <h3>Soportes</h3>
          <erp-documentos-ficha [base]="baseSoportes(idGasto)" />
        }
      } @else if (d.verSoportes) {
        <p class="ayuda">Guarde el gasto para agregarle los soportes.</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button (click)="cerrar()">Cerrar</button>
      <button mat-flat-button erpAtajo="G" [disabled]="ocupado()" (click)="guardar()">
        {{ idGasto() ? 'Guardar cambios' : 'Guardar gasto' }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .rejilla {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
      gap: 0 1rem;
    }
    .ancho {
      width: 100%;
    }
    .responsable {
      display: flex;
      align-items: center;
      gap: 1rem;
      margin: 0.25rem 0 0.5rem;
    }
    .etiqueta {
      color: var(--mat-sys-on-surface-variant);
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-error);
    }
    h3 {
      margin: 1rem 0 0.25rem;
    }
  `,
})
export class DialogoGasto implements OnInit {
  protected readonly d = inject<DatosDialogoGasto>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoGasto, boolean>);
  private readonly api = inject(ViaticosApi);
  private readonly aviso = inject(MatSnackBar);

  protected readonly maximo = hoy();
  protected readonly idGasto = signal<number | null>(this.d.idGasto ?? null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  private cambios = false;

  protected concepto = '';
  protected fecha = hoy();
  protected sinSoporte = false;
  protected readonly valor = signal('');
  protected readonly base = signal('');
  protected readonly cuenta = signal<CuentaGasto | null>(null);
  protected readonly textoCuenta = signal('');
  protected readonly cuentas = signal<CuentaGasto[]>([]);
  protected readonly idCentro = signal<number | null>(null);
  protected readonly textoCentro = signal('');
  protected readonly centros = signal<OpcionGasto[]>([]);
  protected readonly tipo = signal(2);
  protected readonly idTercero = signal<number | null>(null);
  protected readonly textoTercero = signal('');
  protected readonly terceros = signal<OpcionGasto[]>([]);
  protected readonly idUsuario = signal<number | null>(null);
  /** El usuario guardado aunque ya no esté en la lista (inactivo u otro sin «a nombre de otros»). */
  private readonly usuarioGuardado = signal<OpcionGasto | null>(null);
  protected readonly usuarios = computed(() => {
    const g = this.usuarioGuardado();
    const lista = this.d.opciones.usuarios;
    return g && !lista.some((u) => u.id === g.id) ? [g, ...lista] : lista;
  });

  protected readonly titulo = computed(() =>
    this.idGasto() ? `Editar gasto de ${this.d.ref}` : `Registrar gasto en ${this.d.ref}`,
  );
  protected readonly conBase = computed(() => {
    const c = this.cuenta();
    return !!c && this.d.opciones.gruposConBase.includes(c.grupo);
  });
  protected readonly tarifaTexto = computed(() => {
    const p = Number(this.cuenta()?.porcentaje ?? 0) * 100;
    return `${p.toLocaleString('es-CO', { maximumFractionDigits: 4 })} %`;
  });

  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion = 0;

  async ngOnInit(): Promise<void> {
    const id = this.idGasto();
    if (!id) {
      if (this.d.opciones.usuarios.length === 1) this.idUsuario.set(this.d.opciones.usuarios[0]!.id);
      return;
    }
    this.ocupado.set(true);
    try {
      const g = await this.api.gasto(this.d.idViatico, id);
      this.concepto = g.concepto;
      this.fecha = g.fecha;
      this.valor.set(g.valor);
      this.base.set(g.base === '0' ? '' : g.base);
      this.sinSoporte = g.sinSoporte;
      this.textoCuenta.set([g.cuenta, g.cuentaNombre].filter(Boolean).join(' · '));
      // El grupo y la tarifa vienen de la búsqueda por código (decide si lleva base).
      const c = (await this.api.cuentasGasto(g.cuenta)).find((x) => x.codigo === g.cuenta);
      this.cuenta.set(
        c ?? { codigo: g.cuenta, nombre: g.cuentaNombre ?? '', grupo: 0, porcentaje: '0' },
      );
      if (g.idCentroCostos) {
        this.idCentro.set(g.idCentroCostos);
        this.textoCentro.set(g.centroCostos ?? String(g.idCentroCostos));
      }
      this.tipo.set(g.tipoResponsable === 1 ? 1 : 2);
      if (g.tipoResponsable === 1) {
        this.idUsuario.set(g.idResponsable);
        this.usuarioGuardado.set({ id: g.idResponsable, nombre: g.responsable ?? '(actual)' });
      } else {
        this.idTercero.set(g.idResponsable);
        this.textoTercero.set(g.responsable ?? '');
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected buscar(tipo: 'cuenta' | 'centro' | 'tercero', texto: unknown): void {
    if (typeof texto !== 'string') return;
    if (tipo === 'cuenta') {
      this.textoCuenta.set(texto);
      this.cuenta.set(null);
    } else if (tipo === 'centro') {
      this.textoCentro.set(texto);
      this.idCentro.set(null);
    } else {
      this.textoTercero.set(texto);
      this.idTercero.set(null);
    }
    clearTimeout(this.espera);
    this.espera = setTimeout(() => void this.pedir(tipo, texto.trim()), 250);
  }

  private async pedir(tipo: 'cuenta' | 'centro' | 'tercero', texto: string): Promise<void> {
    const n = ++this.peticion;
    try {
      if (tipo === 'cuenta') {
        const r = await this.api.cuentasGasto(texto);
        if (n === this.peticion) this.cuentas.set(r);
      } else if (tipo === 'centro') {
        const r = await this.api.centrosGasto(texto);
        if (n === this.peticion) this.centros.set(r);
      } else if (texto.length >= 2) {
        const r = await this.api.tercerosGasto(texto);
        if (n === this.peticion) this.terceros.set(r);
      }
    } catch (e) {
      if (n === this.peticion) this.error.set(mensajeDeError(e));
    }
  }

  protected elegirCuenta(e: MatAutocompleteSelectedEvent): void {
    const c = e.option.value as CuentaGasto;
    this.cuenta.set(c);
    this.textoCuenta.set(`${c.codigo} · ${c.nombre}`);
    if (!this.conBase()) {
      this.base.set('');
      return;
    }
    if (!fraccion(c.porcentaje)) {
      this.error.set('La tarifa de la cuenta es 0 %. Cambia la tarifa de la cuenta.');
      return;
    }
    this.error.set(null);
    // Como el ERP actual: con base escrita se recalcula el valor; si no, la base desde el valor.
    if (enteros(this.base())) this.cambiarBase(this.base());
    else if (enteros(this.valor())) this.cambiarValor(this.valor());
  }

  protected elegirCentro(e: MatAutocompleteSelectedEvent): void {
    const c = e.option.value as OpcionGasto;
    this.idCentro.set(c.id);
    this.textoCentro.set(c.nombre);
  }

  protected elegirTercero(e: MatAutocompleteSelectedEvent): void {
    const t = e.option.value as OpcionGasto;
    this.idTercero.set(t.id);
    this.textoTercero.set(t.nombre);
  }

  protected cambiarTipo(t: number): void {
    this.tipo.set(t);
  }

  /** Base escrita: valor = base × tarifa (solo cuentas con base). */
  protected cambiarBase(v: string): void {
    this.base.set(v);
    const f = fraccion(this.cuenta()?.porcentaje ?? '');
    const b = enteros(v);
    if (this.conBase() && f && /^\d+$/.test(b)) this.valor.set(multiplicar(b, f.num, f.den));
  }

  /** Valor escrito: base = valor ÷ tarifa (solo cuentas con base). */
  protected cambiarValor(v: string): void {
    this.valor.set(v);
    const f = fraccion(this.cuenta()?.porcentaje ?? '');
    const x = enteros(v);
    if (this.conBase() && f && /^\d+$/.test(x)) this.base.set(multiplicar(x, f.den, f.num));
  }

  protected baseSoportes(idGasto: number): string {
    return this.api.baseSoportes(this.d.idViatico, idGasto);
  }

  protected guardarAtajo(e: Event): void {
    e.preventDefault();
    void this.guardar();
  }

  private faltante(): string | null {
    if (!this.concepto.trim()) return 'El concepto es obligatorio.';
    if (!this.fecha) return 'La fecha es obligatoria.';
    if (!this.cuenta()) return 'Elige la cuenta contable de la lista.';
    if (!enteros(this.valor())) return 'El valor es obligatorio.';
    if (this.d.opciones.centros && !this.idCentro()) return 'Elige el centro de costos de la lista.';
    if (this.tipo() === 2 && !this.idTercero()) return 'Elige un tercero válido.';
    if (this.tipo() === 1 && !this.idUsuario()) return 'Elige un usuario válido.';
    return null;
  }

  protected async guardar(): Promise<void> {
    const falta = this.faltante();
    if (falta) {
      this.error.set(falta);
      return;
    }
    const g: GastoEscrito = {
      concepto: this.concepto.trim(),
      fecha: this.fecha,
      valor: enteros(this.valor()),
      base: this.conBase() ? enteros(this.base()) || null : null,
      cuenta: this.cuenta()!.codigo,
      idCentroCostos: this.d.opciones.centros ? this.idCentro() : null,
      tipoResponsable: this.tipo(),
      idResponsable: this.tipo() === 2 ? this.idTercero() : this.idUsuario(),
      sinSoporte: this.sinSoporte,
    };
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const id = this.idGasto();
      if (id) {
        const r = await this.api.editarGasto(this.d.idViatico, id, g);
        this.aviso.open(r.mensaje, 'Cerrar', { duration: 4000 });
        this.ref.close(true);
        return;
      }
      const r = await this.api.crearGasto(this.d.idViatico, g);
      this.cambios = true;
      if (this.d.verSoportes) {
        // Sigue abierto para agregar los soportes del gasto recién guardado.
        this.idGasto.set(r.id);
        this.aviso.open('Gasto guardado. Ahora puede agregar sus soportes.', 'Cerrar', {
          duration: 5000,
        });
      } else {
        this.aviso.open(r.mensaje, 'Cerrar', { duration: 4000 });
        this.ref.close(true);
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected cerrar(): void {
    // Los soportes se suben al momento: al cerrar se recarga la ficha si se abrió un gasto.
    this.ref.close(this.cambios || this.idGasto() !== null);
  }
}

/** Soportes de un gasto, para quien los puede ver (agregar o quitar si el viático lo permite). */
@Component({
  selector: 'erp-dialogo-soportes-gasto',
  imports: [DocumentosFicha, MatButtonModule, MatDialogModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Soportes: {{ d.concepto }}</h2>
    <mat-dialog-content>
      <erp-documentos-ficha [base]="d.base" />
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cerrar</button>
    </mat-dialog-actions>
  `,
  styles: `
    mat-dialog-content {
      min-width: min(34rem, 80vw);
    }
  `,
})
export class DialogoSoportesGasto {
  protected readonly d = inject<{ base: string; concepto: string }>(MAT_DIALOG_DATA);
}
