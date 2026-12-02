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
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  ConfiguracionPosApi,
  type FormularioConfiguracionPos,
  type ParametroPos,
} from './configuracion-pos-api';
import { CajasPos } from './cajas-pos';
import { ComisionesMetodoPos } from './comisiones-metodo-pos';
import { DatafonoPos } from './datafono-pos';
import { DomiciliosPos } from './domicilios-pos';
import { TurnosPos } from './turnos-pos';
import { TarifasPasarelasPos } from './tarifas-pasarelas-pos';
import { WompiPos } from './wompi-pos';
import { BoldPos } from './bold-pos';
import { ActualizacionPos } from './actualizacion-pos';
import { CarruselPos } from './carrusel-pos';
import { ImagenesPos } from './imagenes-pos';

/**
 * Configuración del POS (solo administradores; reemplaza custom/integrospos/admin/pos.php y sus
 * interruptores): parámetros por grupo, un solo "Guardar" que envía únicamente lo que cambió. Al
 * guardar, las cajas reciben la configuración en tiempo real y el cambio queda en la auditoría.
 */
@Component({
  selector: 'erp-configuracion-pos',
  imports: [
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTabsModule,
    MatTooltipModule,
    ImagenesPos,
    DatafonoPos,
    ComisionesMetodoPos,
    CajasPos,
    DomiciliosPos,
    TurnosPos,
    TarifasPasarelasPos,
    WompiPos,
    BoldPos,
    ActualizacionPos,
    CarruselPos,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>point_of_sale</mat-icon> Configuración del POS</h1>
      <span class="espacio"></span>
      @if (pestana() === 0 && cambiados().length > 0) {
        <span class="sin-guardar"
          ><mat-icon>edit</mat-icon> {{ cambiados().length }} cambio(s) sin guardar</span
        >
        <button mat-button (click)="descartar()" [disabled]="ocupado()">Descartar</button>
      }
      @if (pestana() === 0) {
        <button
          mat-flat-button
          (click)="guardar()"
          [disabled]="ocupado() || cambiados().length === 0"
        >
          <mat-icon>save</mat-icon> Guardar
        </button>
      }
    </header>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    <mat-tab-group
      mat-stretch-tabs="false"
      animationDuration="150ms"
      [selectedIndex]="pestana()"
      (selectedIndexChange)="pestana.set($event)"
    >
      <mat-tab label="Parámetros">
        @if (datos(); as d) {
          <div class="grupos">
            @for (g of d.grupos; track g) {
              <section class="tarjeta">
                <h2>{{ g }}</h2>
                @for (p of delGrupo(g); track p.clave) {
                  @if (visible(p)) {
                    <div class="parametro" [class.cambiado]="cambio(p)">
                      @switch (p.tipo) {
                        @case ('sino') {
                          <mat-slide-toggle
                            [checked]="v()[p.clave] === '1'"
                            (change)="poner(p.clave, $event.checked ? '1' : '0')"
                            >{{ p.etiqueta }}</mat-slide-toggle
                          >
                        }
                        @case ('textoLargo') {
                          <mat-form-field class="ancho">
                            <mat-label>{{ p.etiqueta }}</mat-label>
                            <textarea
                              matInput
                              rows="3"
                              maxlength="2000"
                              [ngModel]="v()[p.clave]"
                              (ngModelChange)="poner(p.clave, $event)"
                            ></textarea>
                          </mat-form-field>
                        }
                        @case ('entero') {
                          <mat-form-field class="ancho">
                            <mat-label>{{ p.etiqueta }}</mat-label>
                            <input
                              matInput
                              inputmode="numeric"
                              class="numero"
                              [ngModel]="v()[p.clave]"
                              (ngModelChange)="poner(p.clave, $event)"
                            />
                          </mat-form-field>
                        }
                        @case ('texto') {
                          <mat-form-field class="ancho">
                            <mat-label>{{ p.etiqueta }}</mat-label>
                            <input
                              matInput
                              maxlength="255"
                              [ngModel]="v()[p.clave]"
                              (ngModelChange)="poner(p.clave, $event)"
                            />
                          </mat-form-field>
                        }
                        @case ('clave') {
                          <mat-form-field class="ancho">
                            <mat-label>{{ p.etiqueta }}</mat-label>
                            <input
                              matInput
                              type="password"
                              autocomplete="new-password"
                              [placeholder]="
                                d.receptor.configurada
                                  ? 'Guardada: escriba otra para cambiarla'
                                  : ''
                              "
                              [ngModel]="v()[p.clave]"
                              (ngModelChange)="poner(p.clave, $event)"
                            />
                          </mat-form-field>
                          <p class="receptor" [class.mal]="!d.receptor.login">
                            <mat-icon>{{ d.receptor.login ? 'cell_tower' : 'warning' }}</mat-icon>
                            @if (d.receptor.login) {
                              Recibe los eventos: <strong>{{ d.receptor.nombre }}</strong> ({{
                                d.receptor.login
                              }})
                            } @else if (d.receptor.configurada) {
                              La API key guardada no es de un usuario activo: las cajas no reciben
                              avisos.
                            } @else {
                              Sin usuario receptor: las cajas no reciben avisos en tiempo real.
                            }
                          </p>
                        }
                        @case ('cliente') {
                          <mat-form-field class="ancho">
                            <mat-label>{{ p.etiqueta }}</mat-label>
                            <input
                              matInput
                              [matAutocomplete]="ac"
                              [ngModel]="nombreCliente()"
                              (ngModelChange)="buscarCliente($event)"
                              placeholder="Nombre o documento"
                            />
                            <mat-autocomplete
                              #ac="matAutocomplete"
                              (optionSelected)="elegirCliente($event.option.value)"
                            >
                              @for (c of clientes(); track c.id) {
                                <mat-option [value]="c">{{ c.nombre }}</mat-option>
                              }
                            </mat-autocomplete>
                          </mat-form-field>
                        }
                        @default {
                          <mat-form-field class="ancho">
                            <mat-label>{{ p.etiqueta }}</mat-label>
                            <mat-select
                              [value]="v()[p.clave]"
                              (selectionChange)="poner(p.clave, $event.value)"
                            >
                              <mat-option value="">(ninguno)</mat-option>
                              @for (o of opcionesDe(p); track o.valor) {
                                <mat-option [value]="o.valor">{{ o.texto }}</mat-option>
                              }
                            </mat-select>
                          </mat-form-field>
                        }
                      }
                      @if (p.ayuda) {
                        <p class="ayuda">{{ p.ayuda }}</p>
                      }
                    </div>
                  }
                }
              </section>
            }
          </div>
        }
      </mat-tab>
      <mat-tab label="Imágenes">
        <ng-template matTabContent><erp-imagenes-pos /></ng-template>
      </mat-tab>
      <mat-tab label="Carrusel">
        <ng-template matTabContent><erp-carrusel-pos /></ng-template>
      </mat-tab>
      <mat-tab label="Datáfono">
        <ng-template matTabContent><erp-datafono-pos /></ng-template>
      </mat-tab>
      <mat-tab label="Comisión por método">
        <ng-template matTabContent><erp-comisiones-metodo-pos /></ng-template>
      </mat-tab>
      <mat-tab label="Comisiones Wompi / Bold">
        <ng-template matTabContent><erp-tarifas-pasarelas-pos /></ng-template>
      </mat-tab>
      <mat-tab label="Wompi / NEQUI">
        <ng-template matTabContent><erp-wompi-pos /></ng-template>
      </mat-tab>
      <mat-tab label="Bold">
        <ng-template matTabContent><erp-bold-pos /></ng-template>
      </mat-tab>
      <mat-tab label="Actualización del POS">
        <ng-template matTabContent><erp-actualizacion-pos /></ng-template>
      </mat-tab>
      <mat-tab label="Cajas">
        <ng-template matTabContent><erp-cajas-pos /></ng-template>
      </mat-tab>
      <mat-tab label="Domicilios">
        <ng-template matTabContent><erp-domicilios-pos /></ng-template>
      </mat-tab>
      <mat-tab label="Turnos">
        <ng-template matTabContent><erp-turnos-pos /></ng-template>
      </mat-tab>
    </mat-tab-group>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .cabecera {
      position: sticky;
      top: 0;
      z-index: 2;
      display: flex;
      align-items: center;
      gap: 1rem;
      padding: 0.5rem 0;
      background: var(--mat-sys-surface);
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .espacio {
      flex: 1;
    }
    .sin-guardar {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-tertiary-container);
      background: var(--mat-sys-tertiary-container);
      padding: 0.25rem 0.6rem;
    }
    .sin-guardar mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .grupos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(22rem, 1fr));
      gap: 0.75rem;
      align-items: start;
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h2 {
      margin: 0 0 0.75rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-primary);
    }
    .parametro {
      padding: 0.35rem 0.5rem;
      margin: 0 -0.5rem 0.25rem;
      border-left: 3px solid transparent;
    }
    .parametro.cambiado {
      border-left-color: var(--mat-sys-tertiary);
      background: color-mix(in srgb, var(--mat-sys-tertiary) 6%, transparent);
    }
    .ancho {
      width: 100%;
    }
    .numero {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .ayuda {
      margin: 0.1rem 0 0.4rem;
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .receptor {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: -0.5rem 0 0.4rem;
      font-size: 0.85rem;
    }
    .receptor mat-icon {
      color: var(--mat-sys-primary);
    }
    .receptor.mal,
    .receptor.mal mat-icon {
      color: var(--mat-sys-error);
    }
  `,
})
export class ConfiguracionPosPagina implements OnInit {
  private readonly api = inject(ConfiguracionPosApi);
  private readonly aviso = inject(MatSnackBar);
  protected readonly pestana = signal(0);
  protected readonly datos = signal<FormularioConfiguracionPos | null>(null);
  /** Valores del formulario por clave. */
  protected readonly v = signal<Record<string, string>>({});
  private original: Record<string, string> = {};
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly clientes = signal<Array<{ id: number; nombre: string }>>([]);
  protected readonly nombreCliente = signal('');
  private nombreClienteOriginal = '';
  private espera: ReturnType<typeof setTimeout> | null = null;

  protected readonly cambiados = computed(() =>
    Object.keys(this.v()).filter((k) => this.v()[k] !== this.original[k]),
  );

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  private async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const d = await this.api.formulario();
      this.original = Object.fromEntries(d.parametros.map((p) => [p.clave, p.valor]));
      this.v.set({ ...this.original });
      this.nombreClienteOriginal = d.cliente?.nombre ?? '';
      this.nombreCliente.set(this.nombreClienteOriginal);
      this.datos.set(d);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected delGrupo(g: string): ParametroPos[] {
    return (this.datos()?.parametros ?? []).filter((p) => p.grupo === g);
  }

  /** Los de fidelización solo con la fidelización encendida (como pos.php). */
  protected visible(p: ParametroPos): boolean {
    return !p.conFidelizacion || this.v()['FIDELIZACION'] === '1';
  }

  protected cambio(p: ParametroPos): boolean {
    return this.v()[p.clave] !== this.original[p.clave];
  }

  /** Tipo de factura predeterminado: solo los tipos encendidos en el formulario. */
  protected opcionesDe(p: ParametroPos) {
    const o = p.opciones ?? [];
    return p.tipo === 'tipoFactura'
      ? o.filter((x) => !x.constante || this.v()[x.constante] === '1')
      : o;
  }

  protected poner(clave: string, valor: string): void {
    this.v.update((v) => ({ ...v, [clave]: valor ?? '' }));
  }

  protected buscarCliente(texto: string | { id: number; nombre: string }): void {
    if (typeof texto !== 'string') return;
    this.nombreCliente.set(texto);
    if (texto.trim() === '') this.poner('CLIENTE_PREDETERMINADO', '');
    if (this.espera) clearTimeout(this.espera);
    this.espera = setTimeout(async () => {
      this.clientes.set(texto.trim().length >= 2 ? await this.api.clientes(texto.trim()) : []);
    }, 300);
  }

  protected elegirCliente(c: { id: number; nombre: string }): void {
    this.nombreCliente.set(c.nombre);
    this.poner('CLIENTE_PREDETERMINADO', String(c.id));
  }

  protected descartar(): void {
    this.v.set({ ...this.original });
    this.nombreCliente.set(this.nombreClienteOriginal);
  }

  protected async guardar(): Promise<void> {
    const valores: Record<string, string> = {};
    for (const k of this.cambiados()) valores[k] = this.v()[k] ?? '';
    // Fidelización apagada: sus parámetros no se guardan (como pos.php).
    if (this.v()['FIDELIZACION'] !== '1') {
      for (const p of this.datos()?.parametros ?? []) {
        if (p.conFidelizacion) delete valores[p.clave];
      }
    }
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.guardar(valores);
      this.aviso.open(
        [
          r.cambios > 0
            ? 'Configuración guardada. Las cajas la reciben en tiempo real.'
            : 'No había cambios para guardar.',
          ...r.avisos,
        ].join(' '),
        'Cerrar',
        { duration: 6000 },
      );
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
