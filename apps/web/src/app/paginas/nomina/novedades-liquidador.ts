import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { Atajo } from '../../nucleo/atajos/atajo';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { type CampoManual, CAMPOS_DEDUCCION, CAMPOS_DEVENGO, CATALOGOS_RETENCION, type CatalogosRetencion, type CategoriaHoras, CATEGORIAS_HORAS, type FilaLiquidador, type ManualEmpleado, NominaLiquidadorApi } from './liquidador/liquidador-api';

const pesos = (v: unknown) =>
  '$ ' + Number(v ?? 0).toLocaleString('es-CO', { maximumFractionDigits: 2 });

/**
 * Lo que nómina digita de un empleado en el liquidador (los diálogos de horas extra, devengos
 * extras, auxilios, anticipos, viáticos, libranzas, sanciones, deducciones y retención de
 * nomina2.js, en un solo panel). Al aplicar, el liquidador recalcula en el servidor.
 *
 * Atajos: J ajuste de días, Y aplicar (también Ctrl+S).
 */
@Component({
  selector: 'erp-novedades-liquidador',
  imports: [
    Atajo,
    FormsModule,
    InputMoneda,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSlideToggleModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoAplicar($event)' },
  template: `
    <section class="resumen">
      <div><span>Salario</span><strong>{{ pesos(f().fila['salary']) }}</strong></div>
      <div><span>Días a pagar</span><strong>{{ f().fila['diasTrabajados'] }}</strong></div>
      <div><span>Total devengado</span><strong>{{ pesos(f().fila['totalDevengado']) }}</strong></div>
      <div><span>Deducciones</span><strong>{{ pesos(f().fila['totalDeducciones']) }}</strong></div>
      <div class="neto"><span>Neto a pagar</span><strong>{{ pesos(f().fila['pagoNeto']) }}</strong></div>
    </section>

    <section class="tarjeta">
      <h3>Días</h3>
      <div class="campos">
        <mat-form-field>
          <mat-label>Días a descontar a mano</mat-label>
          <input
            matInput
            type="number"
            min="0"
            erpAtajo="J"
            name="ajuste"
            [(ngModel)]="ajusteDias"
          />
          <mat-hint>Además de las novedades registradas.</mat-hint>
        </mat-form-field>
        @if (ajusteDias && ajusteDias > 0) {
          <mat-form-field>
            <mat-label>Motivo</mat-label>
            <input matInput name="motivo" maxlength="255" [(ngModel)]="ajusteMotivo" />
          </mat-form-field>
        }
        <mat-slide-toggle name="excluir" [(ngModel)]="excluido"
          >Excluir de esta liquidación</mat-slide-toggle
        >
      </div>
    </section>

    <section class="tarjeta">
      <h3>Horas extra y recargos (horas)</h3>
      <div class="campos">
        @for (c of categorias; track c[0]) {
          <mat-form-field>
            <mat-label>{{ c[1] }}</mat-label>
            <input
              matInput
              type="number"
              min="0"
              step="0.5"
              [name]="c[0]"
              [(ngModel)]="horas[c[0]]"
            />
            @if (f().fila[c[0] + 'Total'] && f().fila[c[0] + 'Total'] !== '0') {
              <mat-hint>{{ pesos(f().fila[c[0] + 'Total']) }}</mat-hint>
            }
          </mat-form-field>
        }
      </div>
    </section>

    <section class="tarjeta">
      <h3>Devengos</h3>
      <div class="campos">
        @for (c of devengos; track c[0]) {
          <mat-form-field>
            <mat-label>{{ c[1] }}</mat-label>
            <input matInput erpMoneda [name]="c[0]" [(ngModel)]="valores[c[0]]" />
          </mat-form-field>
        }
      </div>
    </section>

    <section class="tarjeta">
      <h3>Deducciones</h3>
      <div class="campos">
        @for (c of deducciones; track c[0]) {
          <mat-form-field>
            <mat-label>{{ c[1] }}</mat-label>
            <input matInput erpMoneda [name]="c[0]" [(ngModel)]="valores[c[0]]" />
          </mat-form-field>
        }
      </div>
      @if (libranza(); as l) {
        <p class="ayuda">
          Libranzas del período: {{ pesos(l) }} (las activas del empleado; se abonan al guardar).
        </p>
      }
      <mat-slide-toggle name="retencion" [(ngModel)]="conRetencion"
        >Calcular retención en la fuente</mat-slide-toggle
      >
      @if (f().retencion; as camino) {
        <p class="ayuda">
          Retención: {{ pesos(f().fila['retencion']) }} ({{ textoCamino(camino) }}).
        </p>
      }
      @if (conRetencion && f().catalogosRetencion; as tipo) {
        @if (resumenRetencion(); as r) {
          <div class="resumen-ret">
            @for (x of r; track x[0]) {
              <div>
                <span>{{ x[0] }}</span><strong>{{ pesos(x[1]) }}</strong>
              </div>
            }
          </div>
        }
        <p class="ayuda">
          Valores del asistente ({{ tipo === 'semestral' ? 'semestrales' : 'del mes' }}): se suman a
          los que calcula la nómina. Aplique para recalcular.
        </p>
        @for (c of catalogosVisibles(); track c.clave) {
          <h4>{{ c.titulo }}</h4>
          <div class="campos">
            @for (item of c.items; track item.rowid) {
              <mat-form-field>
                <mat-label>{{ item.label }}</mat-label>
                <input
                  matInput
                  erpMoneda
                  [name]="c.clave + item.rowid"
                  [ngModel]="valorCatalogo(c.clave, item.rowid)"
                  (ngModelChange)="ponerCatalogo(c.clave, item.rowid, $event)"
                />
              </mat-form-field>
            } @empty {
              <p class="ayuda">Sin conceptos en el catálogo.</p>
            }
          </div>
        }
      }
    </section>

    <div class="acciones">
      <span class="ayuda">Ctrl+S aplica y recalcula.</span>
      <button mat-flat-button type="button" erpAtajo="Y" (click)="aplicarCambios()">
        <mat-icon>calculate</mat-icon> Aplicar y recalcular
      </button>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    .resumen {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
      gap: 0.5rem;
    }
    .resumen div {
      display: flex;
      flex-direction: column;
      padding: 0.4rem 0.6rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .resumen span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen strong {
      text-align: right;
    }
    .resumen .neto strong {
      color: var(--mat-sys-primary);
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      margin: 0 0 0.75rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .campos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
      gap: 0 0.75rem;
      align-items: center;
    }
    .campos mat-slide-toggle {
      margin-bottom: 1.25rem;
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    h4 {
      margin: 0.75rem 0 0.5rem;
      font-size: 0.8rem;
      font-weight: 600;
    }
    .resumen-ret {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
      gap: 0.5rem;
      margin: 0.5rem 0;
    }
    .resumen-ret div {
      display: flex;
      flex-direction: column;
      padding: 0.3rem 0.5rem;
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .resumen-ret span {
      font-size: 0.72rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen-ret strong {
      text-align: right;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 1rem;
    }
  `,
})
export class NovedadesLiquidador implements OnInit {
  private readonly api = inject(NominaLiquidadorApi);
  readonly f = input.required<FilaLiquidador>();
  readonly manual = input<ManualEmpleado | undefined>(undefined);
  readonly aplicar = output<ManualEmpleado>();

  protected readonly categorias = CATEGORIAS_HORAS;
  protected readonly devengos = CAMPOS_DEVENGO;
  protected readonly deducciones = CAMPOS_DEDUCCION;
  protected readonly pesos = pesos;

  protected ajusteDias: number | null = null;
  protected ajusteMotivo = '';
  protected excluido = false;
  protected conRetencion = false;
  protected horas: Partial<Record<CategoriaHoras, number | null>> = {};
  protected valores: Partial<Record<CampoManual, string>> = {};
  protected catalogos: CatalogosRetencion = {};
  protected readonly catalogosVisibles = signal<
    Array<{ clave: keyof CatalogosRetencion; titulo: string; items: Array<{ rowid: string; label: string }> }>
  >([]);

  constructor() {
    // Los catálogos del asistente (mensuales o semestrales) según el procedimiento del empleado.
    effect(() => {
      const tipo = this.f().catalogosRetencion;
      if (!tipo) {
        this.catalogosVisibles.set([]);
        return;
      }
      void Promise.all(
        CATALOGOS_RETENCION.map(async ([clave, ruta, titulo]) => ({
          clave,
          titulo,
          items: (await this.api.catalogoRetencion(ruta, tipo === 'semestral').catch(() => [])).map(
            (x) => ({ rowid: String(x.rowid), label: x.label }),
          ),
        })),
      ).then((l) => this.catalogosVisibles.set(l));
    });
  }

  protected valorCatalogo(clave: keyof CatalogosRetencion, id: string): string {
    return this.catalogos[clave]?.[id] ?? '';
  }

  protected ponerCatalogo(clave: keyof CatalogosRetencion, id: string, valor: string): void {
    this.catalogos = { ...this.catalogos, [clave]: { ...(this.catalogos[clave] ?? {}), [id]: valor } };
  }

  /** Lo que calculó el asistente (procedimiento 1 en retencionJson; 2 en retfntconfiguration). */
  protected resumenRetencion(): Array<[string, unknown]> | null {
    const fila = this.f().fila;
    const d = (fila['retfntconfiguration'] ?? fila['retencionJson']) as Record<string, unknown> | undefined;
    if (!d || (d['salaryNonConstitutiveIncomeApplied'] === undefined)) return null;
    const ingresos = d['salaryOnWithHoldingApplied'] ?? d['totalOnWithHoldingApplied'];
    return [
      ['Ingresos laborales', ingresos],
      ['Después de no constitutivos', d['salaryNonConstitutiveIncomeApplied']],
      ['Después de rentas exentas', d['salaryExemptIncome']],
      ['Base de retención', d['withholdingbase'] ?? d['withholdingbaseDivided']],
    ];
  }

  ngOnInit(): void {
    const m = this.manual() ?? {};
    this.ajusteDias = m.ajusteDias ?? null;
    this.ajusteMotivo = m.ajusteMotivo ?? '';
    this.excluido = m.excluido ?? false;
    this.conRetencion = Boolean(m.retencion);
    this.catalogos = { ...(m.retencion?.catalogos ?? {}) };
    this.horas = { ...(m.horas ?? {}) };
    this.valores = { ...(m.valores ?? {}) };
  }

  /** La suma de las libranzas activas que trae la fila (0 o ninguna: no se muestra). */
  protected libranza(): number | null {
    const l = this.f().fila['libranza'] as { suma?: unknown } | null | undefined;
    const suma = Number(l?.suma ?? 0);
    return suma > 0 ? suma : null;
  }

  protected textoCamino(c: string): string {
    return (
      {
        honorarios: 'honorarios',
        'semestral-directo': 'procedimiento 2, porcentaje guardado',
        'procedimiento-1': 'procedimiento 1',
        'procedimiento-2': 'procedimiento 2 recalculado',
        'no-aplica': 'no aplica en este período',
        'sin-metodo': 'el empleado no tiene método de retención',
      }[c] ?? c
    );
  }

  /** Solo los valores digitados (sin vacíos). */
  private catalogosLimpios(): CatalogosRetencion {
    return Object.fromEntries(
      Object.entries(this.catalogos).map(([k, v]) => [
        k,
        Object.fromEntries(Object.entries(v ?? {}).filter(([, x]) => x !== '' && x !== null)),
      ]),
    ) as CatalogosRetencion;
  }

  protected atajoAplicar(e: Event): void {
    e.preventDefault();
    this.aplicarCambios();
  }

  protected aplicarCambios(): void {
    const horas = Object.fromEntries(
      Object.entries(this.horas).filter(([, v]) => v !== null && v !== undefined && Number(v) > 0),
    ) as ManualEmpleado['horas'];
    const valores = Object.fromEntries(
      Object.entries(this.valores).filter(([, v]) => v !== null && v !== undefined && v !== ''),
    ) as ManualEmpleado['valores'];
    this.aplicar.emit({
      // Lo que vino de la liquidación guardada (salario, detalle de horas y de ocasionales).
      ...this.manual(),
      excluido: this.excluido || undefined,
      ajusteMotivo: this.ajusteMotivo.trim() || undefined,
      ajusteDias: this.ajusteDias && this.ajusteDias > 0 ? this.ajusteDias : undefined,
      horas,
      valores,
      retencion: this.conRetencion ? { catalogos: this.catalogosLimpios() } : undefined,
    });
  }
}
