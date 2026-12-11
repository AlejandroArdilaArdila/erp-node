import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../../nucleo/atajos/atajo';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { AYUDA_220 } from './certificado220-ayuda';
import { type DatosCertificado220, NominaCertificado220Api } from './certificado220/certificado220-api';

const INGRESOS: Array<[number, string]> = [
  [36, 'Pagos por salarios'],
  [37, 'Pagos con bonos electrónicos o de papel de servicio, cheques, tarjetas, vales, etc.'],
  [38, 'Exceso de los pagos por alimentación mayores a 41 UVT (art. 387-1 E.T.)'],
  [39, 'Pagos por honorarios'],
  [40, 'Pagos por servicios'],
  [41, 'Pagos por comisiones'],
  [42, 'Pagos por prestaciones sociales'],
  [43, 'Pagos por viáticos'],
  [44, 'Pagos por gastos de representación'],
  [45, 'Compensaciones por el trabajo asociado cooperativo'],
  [46, 'Otros pagos'],
  [47, 'Auxilio de cesantía e intereses efectivamente pagados al empleado'],
  [48, 'Auxilio de cesantía reconocido a trabajadores del régimen tradicional del CST'],
  [49, 'Auxilio de cesantía consignado al fondo de cesantías'],
  [50, 'Pensiones de jubilación, vejez o invalidez'],
  [51, 'Apoyos económicos educativos financiados con recursos públicos'],
  [52, 'Total de ingresos brutos (sume casillas 36 a 51)'],
];
const APORTES: Array<[number, string]> = [
  [53, 'Aportes obligatorios por salud a cargo del trabajador'],
  [54, 'Aportes obligatorios a pensiones y solidaridad pensional a cargo del trabajador'],
  [55, 'Cotizaciones voluntarias al régimen de ahorro individual (RAIS)'],
  [56, 'Aportes voluntarios a fondos de pensiones'],
  [57, 'Aportes a cuentas AFC'],
  [58, 'Aportes a cuentas AVC'],
  [59, 'Ingreso laboral promedio de los últimos seis meses (num. 4 art. 206 E.T.)'],
  [60, 'Retención en la fuente por rentas de trabajo y de pensiones'],
  [75, 'Total retenciones del año gravable (60 + 74)'],
];
/** Se calculan: no se digitan. */
const TOTALES = new Set([52, 75]);

/** Al múltiplo de mil más cercano (instructivo DIAN); el servidor lo vuelve a hacer. */
const aMiles = (v: string) => String(Math.round((Number(v) || 0) / 1000) * 1000);
const fecha = (f: string) => (f ? f.slice(0, 10).split('-').reverse().join('/') : '');

/**
 * Certificado de ingresos y retenciones, Formulario 220 (la pestaña de custom/nomina/js/perfil.js,
 * initCertificado220): el año, los datos del retenedor y del empleado, las casillas que calcula el
 * servidor (editables antes de generar el PDF, redondeadas a miles) y el PDF.
 */
@Component({
  selector: 'erp-certificado220-perfil',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Atajo,
    FormsModule,
    InputMoneda,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (noAplica(); as msg) {
      <p class="ayuda"><mat-icon>info</mat-icon> {{ msg }}</p>
    }
    @if (datos(); as d) {
      <div class="barra">
        <mat-form-field class="anio">
          <mat-label>Año gravable</mat-label>
          <mat-select
            erpAtajo="A"
            [ngModel]="d.anio"
            (ngModelChange)="cargar($event)"
            [disabled]="cargando()"
          >
            @for (a of anios(); track a) {
              <mat-option [value]="a">{{ a }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field class="numero">
          <mat-label>4. Número de formulario</mat-label>
          <input matInput erpAtajo="N" placeholder="Opcional" [(ngModel)]="numero" />
        </mat-form-field>
        <button
          mat-stroked-button
          type="button"
          erpAtajo="R"
          matTooltip="Volver a calcular desde la nómina (se pierden los cambios)"
          [disabled]="cargando()"
          (click)="cargar(d.anio)"
        >
          <mat-icon>sync</mat-icon> Recalcular
        </button>
        <button
          mat-flat-button
          type="button"
          erpAtajo="P"
          [disabled]="cargando() || generando()"
          (click)="pdf()"
        >
          <mat-icon>picture_as_pdf</mat-icon> Generar PDF
        </button>
      </div>

      <section class="tarjeta encabezado">
        <div>
          <span class="etq">Retenedor</span>
          <b>{{ d.retenedor.razon_social }}</b>
          <span>NIT {{ d.retenedor.nit }}-{{ d.retenedor.dv }}</span>
        </div>
        <div>
          <span class="etq">Empleado</span>
          <b>{{ nombre() }}</b>
          <span>({{ d.trabajador.tipo_documento }}) {{ d.trabajador.documento }}</span>
        </div>
        <div>
          <span class="etq">Período</span>
          <b>{{ fecha(d.periodo.desde) }} a {{ fecha(d.periodo.hasta) }}</b>
          <span>
            {{ d.periodo.lugar }} ({{ d.periodo.cod_dpto }}-{{ d.periodo.cod_ciudad }})
          </span>
        </div>
      </section>
      @if (d.tiene_liquidacion_contrato) {
        <p class="ayuda">
          <mat-icon>info</mat-icon> Incluye la liquidación de contrato pagada en el año.
        </p>
      }
      <p class="ayuda">
        <mat-icon>info</mat-icon> Los valores van al múltiplo de mil más cercano. Las casillas que la
        nómina no registra salen en 0: se pueden digitar antes de generar el PDF. Pase el cursor por
        el número de cada casilla para ver de dónde sale.
      </p>

      <div class="columnas">
        @for (grupo of grupos; track grupo.titulo) {
          <section class="tarjeta">
            <h3>{{ grupo.titulo }}</h3>
            @for (f of grupo.filas; track f[0]) {
              <div class="fila" [class.total]="esTotal(f[0])">
                <span
                  class="casilla"
                  [matTooltip]="ayuda(f[0])"
                  matTooltipClass="ayuda-220"
                  matTooltipPosition="right"
                  >{{ f[0] }}</span
                >
                <span class="concepto">{{ f[1] }}</span>
                <input
                  class="valor"
                  erpMoneda
                  [attr.name]="'c' + f[0]"
                  [attr.aria-label]="'Casilla ' + f[0]"
                  [readonly]="esTotal(f[0])"
                  [tabIndex]="esTotal(f[0]) ? -1 : 0"
                  [ngModel]="casillas()[f[0]] ?? '0'"
                  (ngModelChange)="cambiar(f[0], $event)"
                  (focus)="seleccionar($event)"
                  (blur)="redondear(f[0])"
                />
              </div>
            }
          </section>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .barra {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
      align-items: center;
      margin-bottom: 0.5rem;
    }
    .anio {
      width: 11rem;
    }
    .numero {
      width: 17rem;
    }
    .barra mat-form-field {
      margin-bottom: -1.25rem;
    }
    .tarjeta {
      border: 1px solid var(--mat-sys-outline-variant);
      padding: 0.75rem 1rem;
      margin-bottom: 0.75rem;
    }
    .encabezado {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
      gap: 0.75rem;
    }
    .encabezado div {
      display: flex;
      flex-direction: column;
    }
    .etq {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .columnas {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(30rem, 1fr));
      gap: 0.75rem;
    }
    h3 {
      margin: 0 0 0.5rem;
    }
    .fila {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.2rem 0;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .fila.total {
      font-weight: 600;
    }
    .casilla {
      min-width: 2.25rem;
      text-align: center;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container);
      cursor: help;
    }
    .concepto {
      flex: 1;
      font-size: 0.875rem;
    }
    .valor {
      width: 10rem;
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline-variant);
      font: inherit;
      background: var(--mat-sys-surface);
      color: inherit;
    }
    .valor[readonly] {
      background: var(--mat-sys-surface-container);
    }
    .ayuda {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
      margin: 0.25rem 0 0.75rem;
    }
    ::ng-deep .ayuda-220 .mdc-tooltip__surface {
      max-width: 36rem !important;
      max-height: none !important;
      overflow: visible !important;
      white-space: pre-line;
      text-align: left;
    }
  `,
})
export class Certificado220Perfil implements OnInit {
  readonly idUsuario = input.required<number>();

  private readonly api = inject(NominaCertificado220Api);
  private readonly aviso = inject(MatSnackBar);

  protected readonly fecha = fecha;
  protected readonly grupos = [
    { titulo: 'Ingresos', filas: INGRESOS },
    { titulo: 'Aportes y retenciones', filas: APORTES },
  ];
  protected readonly cargando = signal(false);
  protected readonly generando = signal(false);
  protected readonly datos = signal<DatosCertificado220 | null>(null);
  protected readonly anios = signal<number[]>([]);
  protected readonly noAplica = signal<string | null>(null);
  /** Casillas en texto decimal ("1234000"), como las entrega erpMoneda. */
  protected readonly casillas = signal<Record<number, string>>({});
  protected numero = '';

  protected readonly nombre = computed(() => {
    const t = this.datos()?.trabajador;
    if (!t) return '';
    return [t.primer_nombre, t.otros_nombres, t.primer_apellido, t.segundo_apellido]
      .filter(Boolean)
      .join(' ');
  });

  ngOnInit(): void {
    void this.cargar();
  }

  protected esTotal(n: number): boolean {
    return TOTALES.has(n);
  }

  protected ayuda(n: number): string {
    const a = AYUDA_220[String(n)];
    return a ? `Instructivo DIAN\n${a.dian}\n\nEn el sistema\n${a.sistema}` : '';
  }

  protected async cargar(anio?: number): Promise<void> {
    this.cargando.set(true);
    try {
      const r = await this.api.certificado220(this.idUsuario(), anio);
      if (r.status === 0) {
        this.noAplica.set(r.msg);
        this.datos.set(null);
        return;
      }
      this.noAplica.set(null);
      this.anios.set(r.anios);
      this.datos.set(r.datos);
      this.casillas.set(
        Object.fromEntries(Object.entries(r.datos.casillas).map(([k, v]) => [k, String(v)])),
      );
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar');
    } finally {
      this.cargando.set(false);
    }
  }

  /** Al entrar a una casilla se selecciona el valor, para escribir encima. */
  protected seleccionar(e: FocusEvent): void {
    if (e.target instanceof HTMLInputElement) e.target.select();
  }

  protected cambiar(n: number, valor: string): void {
    this.casillas.update((c) => ({ ...c, [n]: valor }));
  }

  /** Al salir de una casilla: a miles y totales de nuevo (como recalcularTotales de perfil.js). */
  protected redondear(n: number): void {
    if (TOTALES.has(n)) return;
    this.casillas.update((c) => {
      const r: Record<number, string> = { ...c, [n]: aMiles(c[n] ?? '0') };
      let total = 0;
      for (let i = 36; i <= 51; i++) total += Number(r[i] ?? 0);
      r[52] = String(total);
      r[75] = String(Number(r[60] ?? 0) + Number(r[74] ?? 0));
      return r;
    });
  }

  protected async pdf(): Promise<void> {
    const d = this.datos();
    if (!d) return;
    this.generando.set(true);
    try {
      const casillas = Object.fromEntries(
        Object.entries(this.casillas()).map(([k, v]) => [k, v === '' ? '0' : v]),
      );
      await this.api.descargarCertificado220(this.idUsuario(), {
        anio: d.anio,
        numeroFormulario: this.numero.trim(),
        casillas,
      });
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar');
    } finally {
      this.generando.set(false);
    }
  }
}
