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
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  BancosApi,
  type DatosCuenta,
  type OpcionesCuenta,
  TIPOS_CUENTA,
  USOS_CUENTA,
} from './bancos-api';

const VACIA = (): DatosCuenta => ({
  ref: '',
  etiqueta: '',
  tipo: 1,
  moneda: 'COP',
  idPais: null,
  idDepartamento: null,
  conciliable: true,
  url: '',
  comentario: '',
  minimoPermitido: 0,
  minimoDeseado: 0,
  cuentaContable: '',
  idDiario: null,
  banco: '',
  numero: '',
  bic: '',
  iban: '',
  direccionBanco: '',
  titular: '',
  direccionTitular: '',
  codigoPostalTitular: '',
  ciudadTitular: '',
  idPaisTitular: null,
  uso: 3,
  medioPagoDian: null,
  idTerceroBanco: null,
  categorias: [],
  saldoInicial: '0',
  fechaSaldo: new Date().toLocaleDateString('sv-SE'),
});

/**
 * Crear o editar una cuenta bancaria o caja (la ficha de integros, custom/integros/bank/card.php, en
 * creación y edición): datos, contabilidad, banco y titular, uso de integros y etiquetas; al crear,
 * el saldo inicial y su fecha.
 */
@Component({
  selector: 'erp-formulario-cuenta',
  imports: [
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (op(); as o) {
      <form (ngSubmit)="guardar()" #f="ngForm">
        <h3>Cuenta</h3>
        <div class="fila">
          <mat-form-field class="corto">
            <mat-label>Referencia</mat-label>
            <input matInput name="ref" [(ngModel)]="d.ref" maxlength="12" required />
          </mat-form-field>
          <mat-form-field class="largo">
            <mat-label>Nombre de la cuenta</mat-label>
            <input matInput name="etiqueta" [(ngModel)]="d.etiqueta" maxlength="50" required />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Tipo</mat-label>
            <mat-select name="tipo" [(ngModel)]="d.tipo">
              @for (t of tipos; track t.valor) {
                <mat-option [value]="t.valor">{{ t.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Uso</mat-label>
            <mat-select name="uso" [(ngModel)]="d.uso">
              @for (u of usos; track u.valor) {
                <mat-option [value]="u.valor">{{ u.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-form-field class="corto">
            <mat-label>Moneda</mat-label>
            <mat-select name="moneda" [(ngModel)]="d.moneda">
              @for (m of o.monedas; track m.codigo) {
                <mat-option [value]="m.codigo">{{ m.codigo }} · {{ m.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>País</mat-label>
            <mat-select
              name="pais"
              [(ngModel)]="d.idPais"
              (ngModelChange)="cambiarPais($event)"
              required
            >
              @for (p of o.paises; track p.id) {
                <mat-option [value]="p.id">{{ p.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Departamento</mat-label>
            <mat-select name="departamento" [(ngModel)]="d.idDepartamento">
              <mat-option [value]="null">—</mat-option>
              @for (x of departamentos(); track x.id) {
                <mat-option [value]="x.id">{{ x.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-checkbox name="conciliable" [(ngModel)]="d.conciliable">Conciliable</mat-checkbox>
        </div>
        @if (!idCuenta()) {
          <div class="fila">
            <mat-form-field>
              <mat-label>Saldo inicial</mat-label>
              <input
                class="moneda"
                matInput
                name="saldo"
                [(ngModel)]="d.saldoInicial"
                inputmode="decimal"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Fecha del saldo inicial</mat-label>
              <input matInput type="date" name="fechaSaldo" [(ngModel)]="d.fechaSaldo" required />
            </mat-form-field>
          </div>
        }

        <h3>Contabilidad</h3>
        <div class="fila">
          <mat-form-field class="largo">
            <mat-label>Cuenta contable (PUC)</mat-label>
            <input
              matInput
              name="cuentaContable"
              [(ngModel)]="d.cuentaContable"
              [matAutocomplete]="puc"
              (ngModelChange)="buscarCuenta($event)"
            />
            <mat-autocomplete #puc="matAutocomplete">
              @for (c of cuentas(); track c.codigo) {
                <mat-option [value]="c.codigo">{{ c.codigo }} · {{ c.nombre }}</mat-option>
              }
            </mat-autocomplete>
            <mat-hint>Sin cuenta contable no puede recibir pagos con recibo de caja.</mat-hint>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Diario contable</mat-label>
            <mat-select name="diario" [(ngModel)]="d.idDiario">
              <mat-option [value]="null">—</mat-option>
              @for (x of o.diarios; track x.id) {
                <mat-option [value]="x.id">{{ x.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Medio de pago DIAN</mat-label>
            <mat-select name="medio" [(ngModel)]="d.medioPagoDian">
              <mat-option [value]="null">—</mat-option>
              @for (x of medios(); track x.valor) {
                <mat-option [value]="x.valor">{{ x.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        </div>

        @if (d.tipo !== 2) {
          <h3>Banco</h3>
          <div class="fila">
            <mat-form-field class="largo">
              <mat-label>Banco</mat-label>
              <input matInput name="banco" [(ngModel)]="d.banco" maxlength="60" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Número de cuenta</mat-label>
              <input matInput name="numero" [(ngModel)]="d.numero" maxlength="255" />
            </mat-form-field>
            <mat-form-field class="corto">
              <mat-label>BIC / SWIFT</mat-label>
              <input matInput name="bic" [(ngModel)]="d.bic" maxlength="11" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>IBAN</mat-label>
              <input matInput name="iban" [(ngModel)]="d.iban" maxlength="100" />
            </mat-form-field>
          </div>
          <mat-form-field class="ancho">
            <mat-label>Dirección del banco</mat-label>
            <input matInput name="direccionBanco" [(ngModel)]="d.direccionBanco" maxlength="255" />
          </mat-form-field>
          <div class="fila">
            <mat-form-field class="largo">
              <mat-label>Titular</mat-label>
              <input matInput name="titular" [(ngModel)]="d.titular" maxlength="60" />
            </mat-form-field>
            <mat-form-field class="largo">
              <mat-label>Dirección del titular</mat-label>
              <input
                matInput
                name="direccionTitular"
                [(ngModel)]="d.direccionTitular"
                maxlength="255"
              />
            </mat-form-field>
            <mat-form-field class="corto">
              <mat-label>Código postal</mat-label>
              <input matInput name="cp" [(ngModel)]="d.codigoPostalTitular" maxlength="25" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Ciudad del titular</mat-label>
              <input matInput name="ciudadTitular" [(ngModel)]="d.ciudadTitular" maxlength="50" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>País del titular</mat-label>
              <mat-select name="paisTitular" [(ngModel)]="d.idPaisTitular">
                <mat-option [value]="null">—</mat-option>
                @for (p of o.paises; track p.id) {
                  <mat-option [value]="p.id">{{ p.nombre }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </div>
        }

        <h3>Otros</h3>
        <div class="fila">
          <mat-form-field>
            <mat-label>Saldo mínimo permitido</mat-label>
            <input
              class="moneda"
              matInput
              type="number"
              name="minimoPermitido"
              [(ngModel)]="d.minimoPermitido"
              step="1"
            />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Saldo mínimo deseado</mat-label>
            <input
              class="moneda"
              matInput
              type="number"
              name="minimoDeseado"
              [(ngModel)]="d.minimoDeseado"
              step="1"
            />
          </mat-form-field>
          <mat-form-field class="largo">
            <mat-label>Sitio web</mat-label>
            <input matInput name="url" [(ngModel)]="d.url" maxlength="128" placeholder="https://" />
          </mat-form-field>
          <mat-form-field class="largo">
            <mat-label>Etiquetas</mat-label>
            <mat-select name="categorias" [(ngModel)]="d.categorias" multiple>
              @for (x of o.categorias; track x.id) {
                <mat-option [value]="x.id">{{ x.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        </div>
        <mat-form-field class="ancho">
          <mat-label>Comentario</mat-label>
          <textarea matInput name="comentario" [(ngModel)]="d.comentario" rows="3"></textarea>
        </mat-form-field>

        <div class="botones">
          <button mat-button type="button" (click)="cancelar.emit()">Cancelar</button>
          <button mat-flat-button type="submit" [disabled]="ocupado() || !f.valid">
            <mat-icon>save</mat-icon> {{ idCuenta() ? 'Guardar cambios' : 'Crear cuenta' }}
          </button>
        </div>
      </form>
    }
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    h3 {
      margin: 1rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 11rem;
    }
    .fila .corto {
      flex: 0 1 8rem;
      min-width: 7rem;
    }
    .fila .largo {
      flex: 2;
      min-width: 16rem;
    }
    .ancho {
      width: 100%;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
  `,
})
export class FormularioCuenta implements OnInit {
  private readonly api = inject(BancosApi);
  private readonly aviso = inject(MatSnackBar);
  /** null = cuenta nueva. */
  readonly idCuenta = input<number | null>(null);
  readonly guardada = output<number>();
  readonly cancelar = output<void>();

  protected readonly tipos = Object.entries(TIPOS_CUENTA).map(([v, t]) => ({
    valor: Number(v),
    texto: t,
  }));
  protected readonly usos = Object.entries(USOS_CUENTA).map(([v, t]) => ({
    valor: Number(v),
    texto: t,
  }));
  protected readonly op = signal<OpcionesCuenta | null>(null);
  protected readonly medios = computed(() =>
    Object.entries(this.op()?.mediosPagoDian ?? {}).map(([valor, texto]) => ({ valor, texto })),
  );
  protected readonly departamentos = signal<Array<{ id: number; nombre: string }>>([]);
  protected readonly cuentas = signal<Array<{ codigo: string; nombre: string }>>([]);
  protected d: DatosCuenta = VACIA();
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  private espera: ReturnType<typeof setTimeout> | null = null;

  async ngOnInit(): Promise<void> {
    this.cargando.set(true);
    try {
      const id = this.idCuenta();
      const [o, actual] = await Promise.all([
        this.api.opciones(),
        id ? this.api.formulario(id) : Promise.resolve(null),
      ]);
      if (actual) {
        const { estado: _e, ...datos } = actual;
        this.d = { ...VACIA(), ...datos };
        delete this.d.saldoInicial;
        delete this.d.fechaSaldo;
      } else {
        this.d.idPais = o.paises.find((p) => p.codigo === 'CO')?.id ?? null;
      }
      if (this.d.idPais) this.departamentos.set(await this.api.departamentos(this.d.idPais));
      this.op.set(o);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected async cambiarPais(id: number | null): Promise<void> {
    this.d.idDepartamento = null;
    this.departamentos.set(id ? await this.api.departamentos(id) : []);
  }

  protected buscarCuenta(q: string): void {
    if (this.espera) clearTimeout(this.espera);
    this.espera = setTimeout(async () => {
      this.cuentas.set(q.trim().length >= 2 ? await this.api.cuentasContables(q.trim()) : []);
    }, 300);
  }

  protected async guardar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const id = this.idCuenta();
      const r = id ? await this.api.editar(id, this.d) : await this.api.crear(this.d);
      this.aviso.open(id ? 'Cambios guardados.' : 'Cuenta creada.', 'Cerrar', { duration: 3000 });
      this.guardada.emit(r.id);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
