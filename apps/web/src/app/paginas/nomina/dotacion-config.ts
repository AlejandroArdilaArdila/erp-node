import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { esSinTablas, fechaCorta, mesDiaATexto, textoAMesDia } from './dotacion';
import { DotacionElementos } from './dotacion-elementos';
import { DotacionEmisores } from './dotacion-emisores';
import { DotacionGrupos } from './dotacion-grupos';
import { type CanalAvisoDotacion, type ConfigDotacionWeb, type EmisorDotacion, NominaDotacionApi, type RespuestaConfigDotacion } from './dotacion/dotacion-api';

type Vista = 'general' | 'emisores' | 'elementos' | 'grupos';

/** Lo que se edita en la pestaña General. */
interface General {
  activa: boolean;
  forma: string;
  emisor: number | null;
  acta: number | null;
  tope: string;
  meses: number;
  fechas: { texto: string }[];
  contratos: Record<number, boolean>;
  avisoEmpleado: CanalAvisoDotacion;
  avisoEntregadores: CanalAvisoDotacion;
  entregadores: number[];
  dias: number;
  inventario: boolean;
  bodega: number | null;
  causa: string;
}

const general = (c: ConfigDotacionWeb): General => ({
  activa: !!c.activa,
  forma: c.forma,
  emisor: c.emisor_predeterminado,
  acta: c.acta_tipo,
  tope: c.tope_smmlv,
  meses: c.meses_minimos,
  fechas: (c.fechas.length ? c.fechas : ['']).map((f) => ({ texto: mesDiaATexto(f) })),
  contratos: Object.fromEntries(c.contratos.map((x) => [x.id, x.aplica])),
  avisoEmpleado: c.avisos.aviso_empleado,
  avisoEntregadores: c.avisos.aviso_entregadores,
  entregadores: [...c.avisos.entregadores],
  dias: c.avisos.dias_recordatorio,
  inventario: !!c.inventario.activo,
  bodega: c.inventario.fk_entrepot,
  causa: c.inventario.causa,
});

/**
 * Configuración de la dotación (API de Yeison, web/nomina/dotacion; reemplaza
 * custom/nomina/admin/dotacion.php): General (activar, forma, quién tiene derecho, fechas límite,
 * avisos e inventario), Emisores de vales y tarjetas, Elementos y Grupos por cargo. Solo
 * administradores (el servidor responde 403 a los demás). Mientras Dolibarr no cree las tablas
 * llx_nomina_dotacion_*, el servidor responde 503 y se muestra su mensaje.
 *
 * Atajo: G guardar la configuración general.
 */
@Component({
  selector: 'erp-dotacion-config',
  imports: [
    Atajo,
    DotacionElementos,
    DotacionEmisores,
    DotacionGrupos,
    FormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (sinTablas(); as m) {
      <p class="aviso" role="status">
        <mat-icon>system_update</mat-icon> {{ m }} Actualice el módulo de Nómina en el ERP clásico
        (Configuración › Módulos) para crear las tablas de dotación.
      </p>
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (datos(); as d) {
      <mat-button-toggle-group
        [value]="vista()"
        (change)="vista.set($event.value)"
        aria-label="Configuración de dotación"
      >
        <mat-button-toggle value="general">General</mat-button-toggle>
        <mat-button-toggle value="emisores">Emisores</mat-button-toggle>
        <mat-button-toggle value="elementos">Elementos</mat-button-toggle>
        <mat-button-toggle value="grupos">Grupos por cargo</mat-button-toggle>
      </mat-button-toggle-group>
      <div class="vista">
        @switch (vista()) {
          @case ('emisores') {
            <erp-dotacion-emisores [catalogos]="d.catalogos" (cambio)="alCambiarEmisores($event)" />
          }
          @case ('elementos') {
            <erp-dotacion-elementos
              [catalogos]="d.catalogos"
              [conInventario]="!!d.config.inventario.modulo"
            />
          }
          @case ('grupos') {
            <erp-dotacion-grupos [catalogos]="d.catalogos" />
          }
          @default {
            @if (formulario(); as f) {
              <div class="general">
                <p class="ayuda">
                  La dotación es un derecho de quienes ganan hasta 2 salarios mínimos y llevan 3
                  meses de servicio: se entrega tres veces al año (calzado y vestido de labor) y
                  <strong>nunca en dinero</strong>. Las tarjetas y los vales solo sirven si no se
                  pueden cambiar por efectivo.
                </p>
                <div class="tarjetas">
                  <section class="tarjeta">
                    <h3>Activación y forma de entrega</h3>
                    <mat-slide-toggle name="activa" [(ngModel)]="f.activa"
                      >Activar dotación</mat-slide-toggle
                    >
                    <mat-form-field>
                      <mat-label>Forma de entrega predeterminada</mat-label>
                      <mat-select name="forma" [(ngModel)]="f.forma">
                        @for (o of d.catalogos.formas; track o.id) {
                          <mat-option [value]="o.id">{{ o.label }}</mat-option>
                        }
                      </mat-select>
                    </mat-form-field>
                    <mat-form-field>
                      <mat-label>Emisor predeterminado</mat-label>
                      <mat-select
                        name="emisor"
                        [(ngModel)]="f.emisor"
                        [disabled]="f.forma === 'FISICA'"
                      >
                        <mat-option [value]="null">Sin emisor predeterminado</mat-option>
                        @for (e of emisores(); track e.rowid) {
                          <mat-option [value]="e.rowid">{{ e.label }}</mat-option>
                        }
                      </mat-select>
                      <mat-hint>Solo aplica cuando la entrega es con vale o tarjeta.</mat-hint>
                    </mat-form-field>
                    <mat-form-field>
                      <mat-label>Formato del acta de entrega</mat-label>
                      <mat-select name="acta" [(ngModel)]="f.acta">
                        <mat-option [value]="null">El que trae el sistema</mat-option>
                        @for (a of d.config.actas; track a.id) {
                          <mat-option [value]="a.id">{{ a.label }}</mat-option>
                        }
                      </mat-select>
                      <mat-hint>Se diseña en el ERP clásico (Nómina › Documentos).</mat-hint>
                    </mat-form-field>
                  </section>
                  <section class="tarjeta">
                    <h3>Quién tiene derecho</h3>
                    <div class="fila">
                      <mat-form-field>
                        <mat-label>Tope en salarios mínimos</mat-label>
                        <input
                          matInput
                          type="number"
                          name="tope"
                          min="0.5"
                          max="20"
                          step="0.5"
                          [(ngModel)]="f.tope"
                        />
                      </mat-form-field>
                      <mat-form-field>
                        <mat-label>Meses mínimos de antigüedad</mat-label>
                        <input
                          matInput
                          type="number"
                          name="meses"
                          min="0"
                          max="24"
                          [(ngModel)]="f.meses"
                        />
                      </mat-form-field>
                    </div>
                    <span class="etiqueta">Tipos de contrato con derecho</span>
                    <div class="contratos">
                      @for (c of d.config.contratos; track c.id) {
                        <mat-checkbox [name]="'contrato-' + c.id" [(ngModel)]="f.contratos[c.id]">{{
                          c.label
                        }}</mat-checkbox>
                      }
                    </div>
                    <span class="pista"
                      >Prestación de servicios, honorarios y aprendizaje no tienen derecho por
                      defecto.</span
                    >
                  </section>
                  <section class="tarjeta">
                    <h3>Fechas límite de entrega</h3>
                    <div class="fechas">
                      @for (x of f.fechas; track $index) {
                        <mat-form-field class="fecha">
                          <mat-label>Día/mes</mat-label>
                          <input
                            matInput
                            [name]="'fecha-' + $index"
                            placeholder="30/04"
                            maxlength="5"
                            [(ngModel)]="x.texto"
                          />
                          <button
                            matSuffix
                            mat-icon-button
                            type="button"
                            matTooltip="Quitar fecha"
                            aria-label="Quitar fecha"
                            [disabled]="f.fechas.length <= 1"
                            (click)="f.fechas.splice($index, 1)"
                          >
                            <mat-icon>close</mat-icon>
                          </button>
                        </mat-form-field>
                      }
                    </div>
                    <div>
                      <button
                        mat-stroked-button
                        type="button"
                        (click)="f.fechas.push({ texto: '' })"
                      >
                        <mat-icon>add</mat-icon> Agregar fecha
                      </button>
                    </div>
                    <span class="pista"
                      >Se repiten cada año. Próxima fecha límite:
                      <strong>{{ fecha(d.proxima_fecha) }}</strong></span
                    >
                  </section>
                  <section class="tarjeta">
                    <h3>Avisos</h3>
                    <mat-form-field>
                      <mat-label>Al empleado cuando se registra su entrega</mat-label>
                      <mat-select name="avisoEmpleado" [(ngModel)]="f.avisoEmpleado">
                        @for (o of d.config.canales_aviso; track o.id) {
                          <mat-option [value]="o.id">{{ o.label }}</mat-option>
                        }
                      </mat-select>
                      <mat-hint>Le llega cuánto se cargó en la tarjeta o qué recibió.</mat-hint>
                    </mat-form-field>
                    <mat-form-field>
                      <mat-label>A quienes entregan la dotación</mat-label>
                      <mat-select name="avisoEntregadores" [(ngModel)]="f.avisoEntregadores">
                        @for (o of d.config.canales_aviso; track o.id) {
                          <mat-option [value]="o.id">{{ o.label }}</mat-option>
                        }
                      </mat-select>
                      <mat-hint
                        >Al abrir un periodo, antes de la fecha límite y si vence con
                        pendientes.</mat-hint
                      >
                    </mat-form-field>
                    <mat-form-field>
                      <mat-label>Quiénes entregan</mat-label>
                      <mat-select name="entregadores" multiple [(ngModel)]="f.entregadores">
                        @for (u of d.config.usuarios; track u.id) {
                          <mat-option [value]="u.id">{{ u.label }}</mat-option>
                        }
                      </mat-select>
                      <mat-hint
                        >Sin elegir a nadie, se avisa a quienes tienen el permiso de registrar
                        entregas.</mat-hint
                      >
                    </mat-form-field>
                    <mat-form-field>
                      <mat-label>Recordar días antes de la fecha límite</mat-label>
                      <input
                        matInput
                        type="number"
                        name="dias"
                        min="0"
                        max="90"
                        [(ngModel)]="f.dias"
                      />
                      <mat-hint
                        >0 = no recordar. Los envía la tarea programada del ERP.</mat-hint
                      >
                    </mat-form-field>
                  </section>
                  <section class="tarjeta">
                    <h3>Inventario</h3>
                    @if (!d.config.inventario.modulo) {
                      <span class="pista"
                        >El módulo de inventario no está activo en esta empresa.</span
                      >
                    }
                    <mat-slide-toggle
                      name="inventario"
                      [(ngModel)]="f.inventario"
                      [disabled]="!d.config.inventario.modulo"
                      >Descontar del inventario la dotación física</mat-slide-toggle
                    >
                    <mat-form-field>
                      <mat-label>Bodega de donde sale</mat-label>
                      <mat-select name="bodega" [(ngModel)]="f.bodega" [disabled]="!f.inventario">
                        <mat-option [value]="null">Sin bodega</mat-option>
                        @for (b of d.config.inventario.bodegas; track b.id) {
                          <mat-option [value]="b.id">{{ b.label }}</mat-option>
                        }
                      </mat-select>
                      <mat-hint
                        >Se propone en cada entrega; quien entrega puede elegir otra.</mat-hint
                      >
                    </mat-form-field>
                    @if (d.config.inventario.causas.length) {
                      <mat-form-field>
                        <mat-label>Causa del movimiento</mat-label>
                        <mat-select name="causa" [(ngModel)]="f.causa" [disabled]="!f.inventario">
                          <mat-option value="">Sin causa</mat-option>
                          @for (c of d.config.inventario.causas; track c.id) {
                            <mat-option [value]="c.id">{{ c.label }}</mat-option>
                          }
                        </mat-select>
                        <mat-hint>Su cuenta es la del gasto de dotación.</mat-hint>
                      </mat-form-field>
                    }
                    <span class="pista"
                      >Cada elemento se liga a su producto por talla en Elementos. Las devoluciones
                      vuelven a la bodega.</span
                    >
                  </section>
                </div>
                @if (errorGuardar(); as e) {
                  <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
                }
                <div class="acciones">
                  <button
                    mat-flat-button
                    type="button"
                    erpAtajo="G"
                    [disabled]="ocupado()"
                    (click)="guardar(f)"
                  >
                    <mat-icon>save</mat-icon> Guardar
                  </button>
                </div>
              </div>
            }
          }
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 0.5rem;
      height: 100%;
      min-height: 0;
    }
    .vista {
      flex: 1;
      min-height: 0;
      align-self: stretch;
      display: flex;
      flex-direction: column;
    }
    .vista > * {
      flex: 1;
      min-height: 0;
    }
    .general {
      overflow: auto;
    }
    .ayuda {
      margin: 0 0 0.75rem;
      padding: 0.6rem 0.9rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0.5rem;
    }
    .tarjetas {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr));
      gap: 1rem;
      align-items: start;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0.5rem;
    }
    .tarjeta h3 {
      margin: 0;
    }
    .fila {
      display: flex;
      gap: 1rem;
    }
    .fila mat-form-field {
      flex: 1;
    }
    .etiqueta {
      font-weight: 600;
      font-size: 0.85rem;
    }
    .pista {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.8rem;
    }
    .contratos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    }
    .fechas {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .fecha {
      width: 10rem;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
      margin-top: 0.75rem;
    }
    .aviso,
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      padding: 0.75rem 1rem;
    }
    .aviso {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
  `,
})
export class DotacionConfig implements OnInit {
  private readonly api = inject(NominaDotacionApi);
  private readonly snack = inject(MatSnackBar);

  protected readonly vista = signal<Vista>('general');
  protected readonly datos = signal<RespuestaConfigDotacion | null>(null);
  protected readonly emisores = signal<EmisorDotacion[]>([]);
  protected readonly formulario = signal<General | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly sinTablas = signal<string | null>(null);
  protected readonly errorGuardar = signal<string | null>(null);
  protected readonly fecha = fechaCorta;

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    this.sinTablas.set(null);
    try {
      const [d, emisores] = await Promise.all([
        this.api.configDotacion(),
        this.api.emisoresDotacion(),
      ]);
      this.datos.set(d);
      this.emisores.set(emisores);
      this.formulario.set(general(d.config));
    } catch (e) {
      if (esSinTablas(e)) this.sinTablas.set(mensajeDeError(e));
      else this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Si se eliminó el emisor predeterminado, el servidor lo quitó de la configuración. */
  protected alCambiarEmisores(lista: EmisorDotacion[]): void {
    this.emisores.set(lista);
    const f = this.formulario();
    if (f && f.emisor !== null && !lista.some((e) => e.rowid === f.emisor)) f.emisor = null;
  }

  protected async guardar(f: General): Promise<void> {
    const fechas: string[] = [];
    for (const x of f.fechas) {
      if (x.texto.trim() === '') continue;
      const md = textoAMesDia(x.texto);
      if (!md) {
        this.errorGuardar.set(`La fecha límite '${x.texto}' no es válida: escríbala como día/mes.`);
        return;
      }
      if (!fechas.includes(md)) fechas.push(md);
    }
    if (!fechas.length) {
      this.errorGuardar.set('Debe haber al menos una fecha límite de entrega.');
      return;
    }
    const d = this.datos();
    if (!d) return;
    this.ocupado.set(true);
    this.errorGuardar.set(null);
    try {
      const r = await this.api.guardarConfigDotacion({
        activa: f.activa ? 1 : 0,
        forma: f.forma,
        emisor_predeterminado: f.forma === 'FISICA' ? null : f.emisor,
        acta_tipo: f.acta,
        tope_smmlv: String(f.tope),
        meses_minimos: f.meses,
        fechas,
        contratos: d.config.contratos.filter((c) => f.contratos[c.id]).map((c) => c.id),
        avisos: {
          aviso_empleado: f.avisoEmpleado,
          aviso_entregadores: f.avisoEntregadores,
          entregadores: f.entregadores,
          dias_recordatorio: f.dias,
        },
        inventario: {
          activo: f.inventario ? 1 : 0,
          fk_entrepot: f.bodega ?? 0,
          causa: f.causa,
        },
      });
      this.datos.set({ ...d, config: r.config, proxima_fecha: r.proxima_fecha });
      this.formulario.set(general(r.config));
      this.snack.open('Configuración guardada', 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.errorGuardar.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
