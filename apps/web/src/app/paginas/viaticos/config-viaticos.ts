import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  GridModule,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  ConfigViaticosApi,
  type ConfiguracionViatico,
  type CuentaGasto,
  type PermisosViatico,
  ViaticosApi,
} from './viaticos-api';

/**
 * Gastos y viáticos · Configuración (custom/gastosviaticos/admin/setup.php y admin/permisos.php):
 * las tres cuentas contables con su estado, el tipo de nota de la legalización (solo si la
 * numeración de notas va por tipo), los días para la alerta de legalizar y la guía de permisos con
 * quién los tiene hoy. Solo administradores. Guardar (G o Ctrl+S) revisa todo antes y no deja nada
 * a medias.
 */
@Component({
  selector: 'erp-config-viaticos',
  imports: [
    Atajo,
    BarraGrilla,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    VistaGrilla,
  ],
  providers: [SortService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <header class="cabecera">
      <h1><mat-icon>tune</mat-icon> Configuración de Gastos y viáticos</h1>
      <div class="acciones-cabecera">
        <button
          mat-flat-button
          erpAtajo="G"
          [disabled]="ocupado() || !config()"
          (click)="guardar()"
        >
          <mat-icon>save</mat-icon> Guardar
        </button>
      </div>
    </header>

    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @if (config(); as c) {
      <div class="paneles">
        <section class="panel">
          <h2><mat-icon>account_balance</mat-icon> Cuentas contables</h2>
          @for (k of c.cuentas; track k.constante; let i = $index) {
            <div class="cuenta">
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>{{ k.titulo }}</mat-label>
                <input
                  matInput
                  [erpAtajo]="i === 0 ? 'C' : ''"
                  [name]="k.constante"
                  [matAutocomplete]="auto"
                  [ngModel]="textos()[k.constante]"
                  (ngModelChange)="escribir(k.constante, $event)"
                  placeholder="Código o nombre"
                />
                <mat-autocomplete
                  #auto="matAutocomplete"
                  [displayWith]="mostrar"
                  (optionSelected)="elegir(k.constante, $event.option.value)"
                >
                  @for (o of opciones()[k.constante] ?? []; track o.codigo) {
                    <mat-option [value]="o">{{ o.codigo }} · {{ o.nombre }}</mat-option>
                  }
                </mat-autocomplete>
                <mat-hint>{{ k.ayuda }}</mat-hint>
              </mat-form-field>
              <span class="estado" [class.mal]="!!k.error">
                <mat-icon>{{ k.error ? 'error' : 'check_circle' }}</mat-icon>
                {{ k.error || k.codigo + ' · ' + k.nombre }}
              </span>
            </div>
          }
        </section>

        <section class="panel">
          @if (c.porTipo) {
            <h2><mat-icon>description</mat-icon> Nota contable de la legalización</h2>
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>Tipo de nota contable</mat-label>
              <mat-select erpAtajo="T" name="tipoNota" [(ngModel)]="tipoNota">
                <mat-option [value]="null">Sin elegir</mat-option>
                @for (t of c.tipos; track t.id) {
                  <mat-option [value]="t.id">{{ t.etiqueta }}</mat-option>
                }
              </mat-select>
              <mat-hint>La legalización genera una nota contable con este tipo y su numeración.</mat-hint>
            </mat-form-field>
            <span class="estado" [class.mal]="!!c.errorTipo">
              <mat-icon>{{ c.errorTipo ? 'error' : 'check_circle' }}</mat-icon>
              {{ c.errorTipo || 'Configurado' }}
            </span>
          }
          <h2><mat-icon>notifications</mat-icon> Alertas</h2>
          <mat-form-field subscriptSizing="dynamic" class="corto">
            <mat-label>Días para legalizar</mat-label>
            <input
              matInput
              type="number"
              min="1"
              max="365"
              erpAtajo="D"
              name="dias"
              [(ngModel)]="diasAlerta"
            />
            <span matTextSuffix>&nbsp;días</span>
          </mat-form-field>
          <p class="ayuda">
            Un viático desembolsado se marca como pendiente cuando pasan más de estos días sin
            legalizarse.
          </p>
        </section>
      </div>
    }

    @if (permisos(); as p) {
      <h2 class="titulo-permisos"><mat-icon>admin_panel_settings</mat-icon> Permisos</h2>
      <p class="ayuda">
        El administrador puede hacer todo. A los demás se les dan estos permisos directamente o, mejor,
        por grupos (Usuarios → Grupos → el grupo → Permisos → Gastos y viáticos). Abajo, tres grupos de
        ejemplo.
      </p>
      <ejs-grid
        erpVistaGrilla="viaticos-permisos"
        #vistaPermisos="vistaGrilla"
        [dataSource]="p.permisos"
        locale="es"
        [allowSorting]="true"
        [allowResizing]="true"
        gridLines="Both"
        [enableHover]="true"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vistaPermisos"
            [filtrosActivos]="0"
            [exportable]="false"
            (recargar)="cargarPermisos()"
          />
        </ng-template>
        <e-columns>
          <e-column field="seccion" headerText="Sección" width="170" />
          <e-column field="titulo" headerText="Permiso" width="280" />
          <e-column field="explicacion" headerText="Qué permite" width="380" />
          <e-column field="gruposTexto" headerText="Grupos que lo tienen" width="240" />
          <e-column field="usuarios" headerText="Usuarios directos" width="130" textAlign="Right" />
        </e-columns>
      </ejs-grid>
      <div class="ejemplos">
        @for (x of p.ejemplos; track x.nombre) {
          <section class="panel">
            <h3>{{ x.nombre }}</h3>
            <p class="ayuda">{{ x.para }}</p>
            <ul>
              @for (q of x.permisos; track q) {
                <li>{{ q }}</li>
              }
            </ul>
          </section>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon,
    h2 mat-icon {
      color: var(--mat-sys-primary);
    }
    .acciones-cabecera {
      display: flex;
      gap: 0.5rem;
      margin-left: auto;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      color: var(--mat-sys-error);
    }
    .paneles,
    .ejemplos {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(26rem, 1fr));
      gap: 0.75rem;
      align-items: start;
    }
    .panel {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    h2 {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      font-size: 1.05rem;
    }
    h3 {
      margin: 0;
      font-size: 1rem;
    }
    .titulo-permisos {
      margin-top: 0.75rem;
    }
    .cuenta {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
    }
    .estado {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      font-size: 0.85rem;
      color: var(--mat-sys-primary);
    }
    .estado mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    .estado.mal {
      color: var(--mat-sys-error);
    }
    .corto {
      max-width: 12rem;
    }
    .ayuda {
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    ul {
      margin: 0;
      padding-left: 1.2rem;
      font-size: 0.9rem;
    }
  `,
})
export class ConfigViaticos implements OnInit {
  private readonly api = inject(ConfigViaticosApi);
  private readonly viaticos = inject(ViaticosApi);
  private readonly aviso = inject(MatSnackBar);

  protected readonly config = signal<ConfiguracionViatico | null>(null);
  protected readonly permisos = signal<
    (PermisosViatico & { permisos: Array<{ gruposTexto: string }> }) | null
  >(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  /** Texto de cada caja de cuenta y el código elegido. */
  protected readonly textos = signal<Record<string, string>>({});
  protected readonly opciones = signal<Record<string, CuentaGasto[]>>({});
  private codigos: Record<string, string> = {};
  protected tipoNota: number | null = null;
  protected diasAlerta = 15;
  private peticion = 0;

  async ngOnInit(): Promise<void> {
    await Promise.all([this.cargar(), this.cargarPermisos()]);
  }

  private async cargar(): Promise<void> {
    try {
      const c = await this.api.leer();
      this.config.set(c);
      this.codigos = Object.fromEntries(c.cuentas.map((k) => [k.constante, k.codigo]));
      this.textos.set(
        Object.fromEntries(
          c.cuentas.map((k) => [
            k.constante,
            k.codigo ? [k.codigo, k.nombre].filter(Boolean).join(' · ') : '',
          ]),
        ),
      );
      this.tipoNota = c.tipoNota;
      this.diasAlerta = c.diasAlerta;
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async cargarPermisos(): Promise<void> {
    try {
      const p = await this.api.permisos();
      this.permisos.set({
        ...p,
        permisos: p.permisos.map((x) => ({
          ...x,
          gruposTexto: x.grupos.join(', ') || '—',
        })),
      });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  /** Al escribir se busca en el plan de cuentas; borrar la caja quita la cuenta. */
  protected escribir(constante: string, valor: unknown): void {
    if (typeof valor !== 'string') return;
    this.textos.update((t) => ({ ...t, [constante]: valor }));
    // Se guarda lo escrito tal cual (código): el servidor lo revisa contra el plan de cuentas.
    this.codigos[constante] = valor.split('·')[0]?.trim() ?? '';
    const n = ++this.peticion;
    void this.viaticos
      .cuentasGasto(valor.trim())
      .then((r) => {
        if (n === this.peticion) this.opciones.update((o) => ({ ...o, [constante]: r }));
      })
      .catch(() => undefined);
  }

  protected readonly mostrar = (v: unknown): string =>
    typeof v === 'string' ? v : v ? `${(v as CuentaGasto).codigo} · ${(v as CuentaGasto).nombre}` : '';

  protected elegir(constante: string, c: CuentaGasto): void {
    this.codigos[constante] = c.codigo;
    this.textos.update((t) => ({ ...t, [constante]: `${c.codigo} · ${c.nombre}` }));
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    void this.guardar();
  }

  protected async guardar(): Promise<void> {
    if (this.ocupado() || !this.config()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.guardar({
        cuentas: { ...this.codigos },
        tipoNota: this.tipoNota,
        diasAlerta: Number(this.diasAlerta),
      });
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 4000 });
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
