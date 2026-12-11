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
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { confirmar } from '../../../nucleo/confirmacion';
import { InputMoneda } from '../../../nucleo/moneda/input-moneda';
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { CampoBuscar, type OpcionBusqueda } from '../comun/campo-buscar';
import { Certificado220Perfil } from '../certificado220/certificado220-perfil';
import { DotacionPerfil } from '../dotacion/dotacion-perfil';
import { JornadaPerfil } from '../jornada/jornada-perfil';
import { FamiliaPerfil } from '../familia/familia-perfil';
import { LibranzasPerfil } from './libranzas-perfil';
import { PERMISO_APROBAR_VACACIONES } from '../libro-vacaciones/libro-vacaciones-api';
import { LibroVacacionesEmpleado } from '../libro-vacaciones/libro-vacaciones-empleado';
import { LiquidacionesPerfil } from './liquidaciones-perfil';
import { NominaPerfilApi, type OpcionLista, type PerfilNomina } from './perfil-api';
import { NominaJornadaApi } from '../jornada/jornada-api';
import { NominaConfiguracionApi } from '../configuracion/configuracion-api';

type Tipo = 'dinero' | 'si-no' | 'fecha' | 'entero' | 'lista';
type Listas = keyof Pick<
  PerfilNomina,
  | 'metodos_retencion'
  | 'tipos_contrato'
  | 'semana_habil'
  | 'dias_semana'
  | 'tipos_arl'
  | 'riesgos_arl'
  | 'tipos_eps'
  | 'tipos_caja'
  | 'tipos_afp'
  | 'tipos_cesantias'
  | 'roles_nomina'
  | 'centros_costos'
>;

interface Campo {
  /** Campo de PUT campos/:campo (lista cerrada del servidor, campos-perfil.ts). */
  campo: string;
  /** Columna en `options` (options_<columna>). */
  columna: string;
  etiqueta: string;
  tipo: Tipo;
  lista?: Listas;
}

const c = (
  campo: string,
  etiqueta: string,
  tipo: Tipo,
  lista?: Listas,
  columna = campo,
): Campo => ({
  campo,
  columna,
  etiqueta,
  tipo,
  lista,
});

const SECCIONES: Array<{ titulo: string; campos: Campo[] }> = [
  {
    titulo: 'Contrato',
    campos: [
      c('fechaingreso', 'Fecha de ingreso', 'fecha'),
      c('tipo_contrato', 'Tipo de contrato', 'lista', 'tipos_contrato'),
      c('dias_parcial', 'Días trabajados mensualmente', 'entero'),
      c('rol_nomina', 'Rol', 'lista', 'roles_nomina'),
      c('fk_centro_costo', 'Centro de costo', 'lista', 'centros_costos'),
      c('semana_habil', 'Semana hábil', 'lista', 'semana_habil'),
      c('dia_descanso', 'Día de descanso', 'lista', 'dias_semana'),
      c('es_rotativo', '¿Rotativo?', 'si-no'),
      c('notlivefar', '¿Vive a menos de 1 km?', 'si-no'),
    ],
  },
  {
    titulo: 'Seguridad social',
    campos: [
      c('eps', 'EPS', 'lista', 'tipos_eps'),
      c('afp', 'AFP (pensión)', 'lista', 'tipos_afp'),
      c('arl', 'ARL', 'lista', 'tipos_arl'),
      c('riesgo_arl', 'Riesgo ARL', 'lista', 'riesgos_arl'),
      c('caja', 'Caja de compensación', 'lista', 'tipos_caja'),
      c('cesantias', 'Fondo de cesantías', 'lista', 'tipos_cesantias'),
      c('pensionado', '¿Pensionado?', 'si-no'),
      c('pensionado_descuenta_salud', 'Descontar salud (pensionado)', 'si-no'),
    ],
  },
  {
    titulo: 'Retención en la fuente',
    campos: [
      c('withholdingaply', '¿Aplica retención?', 'si-no'),
      c('withholdingmethod', 'Método de retención', 'lista', 'metodos_retencion'),
    ],
  },
];

/**
 * Perfil de nómina del empleado: pestaña "Perfil de Nómina" de la ficha del usuario (reemplaza
 * custom/nomina/admin/perfil_nomina.php). Cada dato se guarda al cambiarlo, como en Dolibarr.
 * Sub-pestañas: Configuración de nómina, Vacaciones (libro de vacaciones), Libranzas y deducciones, Jornada horaria, Familia,
 * Dotación, Liquidaciones y Certificado 220 (ingresos y retenciones). Cambiar la semana hábil limpia
 * la jornada si tiene franjas o perfil (como perfil.js), para no dejar franjas en días no hábiles.
 */
@Component({
  selector: 'erp-perfil-nomina-usuario',
  imports: [
    CampoBuscar,
    FormsModule,
    InputMoneda,
    Certificado220Perfil,
    DotacionPerfil,
    FamiliaPerfil,
    JornadaPerfil,
    LibranzasPerfil,
    LibroVacacionesEmpleado,
    LiquidacionesPerfil,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTabsModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (perfil(); as p) {
      <mat-tab-group
        animationDuration="0ms"
        mat-stretch-tabs="false"
        [selectedIndex]="subpestana()"
        (selectedIndexChange)="subpestana.set($event)"
      >
        <mat-tab label="Configuración de nómina">
          <p class="ayuda">Cada dato se guarda al cambiarlo.</p>
          <section class="tarjeta">
            <h3>Salario y pago</h3>
            <div class="campos">
              <mat-form-field>
                <mat-label>Salario</mat-label>
                <input
                  matInput
                  erpMoneda
                  name="salary"
                  [ngModel]="p.salary"
                  (ngModelChange)="salario = $event"
                  (change)="guardar('salary', salario)"
                />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Banco predeterminado</mat-label>
                <mat-select
                  name="banco"
                  [ngModel]="p.rib_default || null"
                  (ngModelChange)="guardar('selectfk_bank', $event === null ? '' : '' + $event)"
                >
                  @for (b of p.bancos; track b.id) {
                    <mat-option [value]="b.id">{{ b.label }} · {{ b.number }}</mat-option>
                  }
                </mat-select>
                @if (p.bancos.length === 0) {
                  <mat-hint>Sin cuentas: créelas en la pestaña RRHH y Banco.</mat-hint>
                }
              </mat-form-field>
              <erp-campo-buscar
                etiqueta="Tercero relacionado"
                [buscar]="buscarTercero"
                [texto]="p.tercero_asignado?.label ?? ''"
                (elegir)="guardar('fk_soc', $event ? $event.valor : '')"
              />
            </div>
          </section>
          @for (s of secciones; track s.titulo) {
            <section class="tarjeta">
              <h3>{{ s.titulo }}</h3>
              <div class="campos">
                @for (f of s.campos; track f.campo) {
                  @switch (f.tipo) {
                    @case ('si-no') {
                      <mat-slide-toggle
                        [checked]="opcion(f) === '1'"
                        (change)="guardar(f.campo, $event.checked ? '1' : '0')"
                        >{{ f.etiqueta }}</mat-slide-toggle
                      >
                    }
                    @case ('lista') {
                      <mat-form-field>
                        <mat-label>{{ f.etiqueta }}</mat-label>
                        <mat-select
                          [ngModel]="opcion(f) ?? ''"
                          (ngModelChange)="guardar(f.campo, $event)"
                        >
                          <mat-option value="">Sin definir</mat-option>
                          @for (o of lista(f); track o.id) {
                            <mat-option [value]="o.id">{{ o.label }}</mat-option>
                          }
                        </mat-select>
                      </mat-form-field>
                    }
                    @case ('fecha') {
                      <mat-form-field>
                        <mat-label>{{ f.etiqueta }}</mat-label>
                        <input
                          matInput
                          type="date"
                          [value]="opcion(f) ?? ''"
                          (change)="guardar(f.campo, $any($event.target).value)"
                        />
                      </mat-form-field>
                    }
                    @default {
                      <mat-form-field>
                        <mat-label>{{ f.etiqueta }}</mat-label>
                        <input
                          matInput
                          inputmode="numeric"
                          [value]="opcion(f) ?? ''"
                          (change)="guardar(f.campo, $any($event.target).value)"
                        />
                      </mat-form-field>
                    }
                  }
                }
              </div>
            </section>
          }
          <section class="tarjeta">
            <h3>Servicios e ICA</h3>
            <div class="campos">
              <mat-form-field>
                <mat-label>Concepto de retención (honorarios / servicios)</mat-label>
                <mat-select
                  [ngModel]="p.options['options_contrato_concepto'] ?? ''"
                  (ngModelChange)="guardar('contrato_concepto', $event)"
                >
                  <mat-option value="">Sin concepto</mat-option>
                  @for (s of p.servicios_list; track s.id) {
                    <mat-option [value]="s.id">{{ s.label }} ({{ s.value }} % gravable)</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              <mat-form-field>
                <mat-label>Tarifa de ICA</mat-label>
                <mat-select
                  [ngModel]="p.options['options_ica_percent'] ?? ''"
                  (ngModelChange)="guardar('ica_percent', $event)"
                >
                  <mat-option value="">Sin ICA</mat-option>
                  @for (ciudad of p.ica_list; track ciudad.ciudad) {
                    @for (a of ciudad.actividades; track a.nombre) {
                      <mat-optgroup [label]="ciudad.ciudad + ' · ' + a.nombre">
                        @for (o of a.opciones; track o.id) {
                          <mat-option [value]="o.id">{{ o.label }}</mat-option>
                        }
                      </mat-optgroup>
                    }
                  }
                </mat-select>
              </mat-form-field>
            </div>
          </section>
        </mat-tab>
        @if (veVacaciones()) {
          <mat-tab label="Vacaciones">
            <ng-template matTabContent>
              <erp-libro-vacaciones-empleado
                [idUsuario]="idUsuario()"
                [puedeAprobar]="puedeAprobar()"
              />
            </ng-template>
          </mat-tab>
        }
        <mat-tab label="Libranzas y deducciones">
          <ng-template matTabContent>
            <section class="tarjeta">
              <h3>Libranzas</h3>
              <mat-slide-toggle
                [checked]="p.options['options_libranza'] === '1'"
                (change)="guardar('libranza', $event.checked ? '1' : '0')"
                >¿Tiene libranzas?</mat-slide-toggle
              >
              <erp-libranzas-perfil
                [idUsuario]="idUsuario()"
                [libranzas]="p.libranzas_list"
                [buscarTercero]="buscarTercero"
                (cambiadas)="libranzas($event)"
              />
            </section>
            <section class="tarjeta">
              <h3>Deducciones de la retención en la fuente</h3>
              <div class="campos">
                @for (d of deducciones; track d.concepto) {
                  <mat-form-field>
                    <mat-label>{{ d.etiqueta }}</mat-label>
                    <input
                      matInput
                      erpMoneda
                      [name]="d.concepto"
                      [ngModel]="p.options['options_' + d.concepto] ?? ''"
                      (ngModelChange)="deduccion[d.concepto] = $event"
                      (change)="guardarDeduccion(d.concepto)"
                    />
                  </mat-form-field>
                }
              </div>
              <p class="ayuda">
                Los soportes (archivos) de las deducciones siguen en el ERP actual.
              </p>
            </section>
          </ng-template>
        </mat-tab>
        <mat-tab label="Jornada horaria">
          <ng-template matTabContent>
            <erp-jornada-perfil [idUsuario]="idUsuario()" />
          </ng-template>
        </mat-tab>
        <mat-tab label="Familia">
          <ng-template matTabContent>
            <erp-familia-perfil [idUsuario]="idUsuario()" />
          </ng-template>
        </mat-tab>
        <mat-tab label="Dotación">
          <ng-template matTabContent>
            <erp-dotacion-perfil [idUsuario]="idUsuario()" />
          </ng-template>
        </mat-tab>
        <mat-tab label="Liquidaciones">
          <ng-template matTabContent>
            <erp-liquidaciones-perfil [idUsuario]="idUsuario()" />
          </ng-template>
        </mat-tab>
        <mat-tab label="Certificado 220">
          <ng-template matTabContent>
            <erp-certificado220-perfil [idUsuario]="idUsuario()" />
          </ng-template>
        </mat-tab>
      </mat-tab-group>
    }
  `,
  styles: `
    :host {
      display: block;
      padding-top: 0.5rem;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      margin-bottom: 1rem;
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
      grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
      gap: 0 1rem;
      align-items: center;
    }
    .campos mat-slide-toggle {
      margin-bottom: 1.25rem;
    }
    .ayuda {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
  `,
})
export class PerfilNominaUsuario implements OnInit {
  private readonly api = inject(NominaPerfilApi);
  private readonly apiJornada = inject(NominaJornadaApi);
  private readonly apiConfiguracion = inject(NominaConfiguracionApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  readonly idUsuario = input.required<number>();
  /** 'vacaciones' abre la pestaña Vacaciones (enlace del Libro de vacaciones). */
  readonly pestanaInicial = input<string | undefined>(undefined);
  private readonly sesion = inject(SesionService);

  /** Libro de vacaciones: la ve el propio empleado o quien puede aprobar (ERP clásico 93bcadc). */
  protected readonly puedeAprobar = computed(() => this.sesion.tiene(PERMISO_APROBAR_VACACIONES));
  protected readonly veVacaciones = computed(
    () => this.puedeAprobar() || this.idUsuario() === this.sesion.usuario()?.id,
  );
  /** Vacaciones va justo después de Configuración de nómina (índice 1). */
  protected readonly subpestana = signal(0);

  protected readonly secciones = SECCIONES;
  protected readonly deducciones = [
    { concepto: 'dependents', etiqueta: 'Dependientes (personas a cargo)' },
    { concepto: 'housingInterest', etiqueta: 'Intereses de vivienda' },
    { concepto: 'prepaidHealth', etiqueta: 'Medicina prepagada' },
  ];
  protected readonly perfil = signal<PerfilNomina | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected salario = '';
  protected deduccion: Record<string, string> = {};
  private readonly listas = computed(() => this.perfil());

  protected readonly buscarTercero = async (q: string): Promise<OpcionBusqueda[]> =>
    (await this.apiConfiguracion.terceros(q)).map((t) => ({ valor: String(t.id), texto: t.label }));

  async ngOnInit(): Promise<void> {
    if (this.pestanaInicial() === 'vacaciones' && this.veVacaciones()) this.subpestana.set(1);
    await this.cargar();
  }

  private async cargar(): Promise<void> {
    this.ocupado.set(true);
    try {
      const p = await this.api.perfil(this.idUsuario());
      this.salario = p.salary;
      this.perfil.set(p);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected opcion(f: Campo): string | null {
    return this.perfil()?.options[`options_${f.columna}`] ?? null;
  }

  protected lista(f: Campo): OpcionLista[] {
    const p = this.listas();
    return p && f.lista ? p[f.lista] : [];
  }

  protected libranzas(l: PerfilNomina['libranzas_list']): void {
    const p = this.perfil();
    if (p) this.perfil.set({ ...p, libranzas_list: l });
  }

  /**
   * Antes de cambiar la semana hábil: si la jornada tiene franjas o perfil, confirmar que se limpia
   * (perfil.js hace lo mismo). Devuelve si hay que limpiarla, o null si se canceló.
   */
  private async limpiarJornadaAlCambiarSemana(): Promise<boolean | null> {
    const j = await this.apiJornada.jornada(this.idUsuario());
    if (!j.jornada || (!j.jornada.fk_iac_profile && j.segments.length === 0)) return false;
    const si = await confirmar(this.dialogo, {
      titulo: '¿Cambiar la semana hábil?',
      mensaje:
        'El empleado tiene jornada horaria. Al cambiar la semana hábil se quitan sus franjas y el perfil de horario, para que no queden días que ya no trabaja.',
      aceptar: 'Cambiar y limpiar',
      peligro: true,
    });
    return si ? true : null;
  }

  /** Guarda un dato y vuelve a leer el perfil (el servidor puede normalizarlo). */
  protected async guardar(campo: string, valor: string | null): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      let limpiar = false;
      const antes = this.perfil()?.options['options_semana_habil'] ?? '';
      if (campo === 'semana_habil' && String(valor ?? '') !== String(antes)) {
        const r = await this.limpiarJornadaAlCambiarSemana();
        if (r === null) {
          // Cancelado: el selector vuelve al valor guardado (el ngModel no cambió: se fuerza en
          // dos pasos para que lo repinte)
          const p = this.perfil();
          if (p) {
            this.perfil.set({ ...p, options: { ...p.options, options_semana_habil: '\u0000' } });
            setTimeout(() => this.perfil.set(p));
          }
          return;
        }
        limpiar = r;
      }
      const r = await this.api.guardarCampo(this.idUsuario(), campo, valor);
      if (limpiar) await this.apiJornada.reiniciarJornada(this.idUsuario());
      this.aviso.open(limpiar ? `${r.msg} Jornada horaria limpia.` : r.msg, 'Cerrar', {
        duration: 3000,
      });
      const p = await this.api.perfil(this.idUsuario());
      this.salario = p.salary;
      this.perfil.set(p);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardarDeduccion(concepto: string): Promise<void> {
    const valor = this.deduccion[concepto];
    if (valor === undefined) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.guardarDeduccion(this.idUsuario(), concepto, valor);
      this.aviso.open(r.msg, 'Cerrar', { duration: 3000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
