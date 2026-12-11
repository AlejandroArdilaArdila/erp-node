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
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { esSinTablas, fechaCorta } from './dotacion';
import { type AplicaDotacion, type FichaDotacion, NominaDotacionApi, type PazYSalvoDotacion } from './dotacion/dotacion-api';

const APLICA: { id: AplicaDotacion; label: string }[] = [
  { id: 'AUTO', label: 'Automático (según salario, antigüedad y contrato)' },
  { id: 'SI', label: 'Sí, por decisión de la empresa' },
  { id: 'NO', label: 'No, por decisión de la empresa' },
];

const ORIGEN_FORMA: Record<string, string> = {
  empleado: 'el empleado',
  grupo: 'el grupo',
  general: 'la configuración general',
};

/** Lo que se edita en la ficha (0: según su cargo; '': según el grupo o la configuración). */
interface Formulario {
  aplica: AplicaDotacion;
  motivo: string;
  fk_grupo: number;
  forma: string;
  medidas: Record<string, string>;
}

/**
 * Dotación del empleado (API de Yeison, web/nomina/dotacion/empleado): si tiene derecho a la
 * próxima fecha límite y por qué (tipo de contrato, salario hasta el tope y antigüedad), decisión
 * manual con motivo, grupo (por su cargo o elegido), forma de entrega y tallas que pide su grupo.
 * Permiso nomina.liquidador.write (el de la pestaña). Con nomina.dotacion.read se ve además lo que
 * ha recibido (lo del paz y salvo). Mientras Dolibarr no cree las tablas, el servidor responde 503
 * y se muestra su mensaje.
 *
 * Atajo: G guardar.
 */
@Component({
  selector: 'erp-dotacion-perfil',
  imports: [
    Atajo,
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (sinTablas(); as m) {
      <p class="aviso" role="status">
        <mat-icon>system_update</mat-icon> {{ m }} Pide al administrador que actualice el módulo
        de Nómina.
      </p>
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (ficha(); as d) {
      @if (!d.activa) {
        <p class="aviso">
          <mat-icon>info</mat-icon> La dotación está desactivada en la configuración de nómina
          (Nómina › Configuración de dotación).
        </p>
      } @else {
        <div class="cabecera">
          <span
            >Próxima entrega: <strong>{{ fecha(d.fecha_limite) }}</strong></span
          >
          <span class="insignia" [class.si]="d.empleado.aplica">{{
            d.empleado.aplica ? 'Tiene derecho' : 'No tiene derecho'
          }}</span>
          @if (d.empleado.aplica_manual !== 'AUTO') {
            <span class="tenue"
              >(decisión manual{{ d.empleado.motivo ? ': ' + d.empleado.motivo : '' }})</span
            >
          }
        </div>
        @if (formulario(); as f) {
          <div class="columnas">
            <div class="columna">
              <section class="tarjeta">
                <h3>¿Por qué?</h3>
                @for (c of d.empleado.criterios; track c.clave) {
                  <div class="criterio">
                    <mat-icon [class.ok]="c.ok" [class.no]="!c.ok">{{
                      c.ok ? 'check_circle' : 'cancel'
                    }}</mat-icon>
                    <div>
                      <strong>{{ c.texto }}</strong>
                      <div class="tenue">{{ c.detalle }}</div>
                    </div>
                  </div>
                }
              </section>
              <section class="tarjeta">
                <h3>Excepción</h3>
                <mat-form-field>
                  <mat-label>¿Tiene derecho?</mat-label>
                  <mat-select name="aplica" [(ngModel)]="f.aplica">
                    @for (o of aplica; track o.id) {
                      <mat-option [value]="o.id">{{ o.label }}</mat-option>
                    }
                  </mat-select>
                </mat-form-field>
                @if (f.aplica !== 'AUTO') {
                  <mat-form-field>
                    <mat-label>Motivo de la decisión</mat-label>
                    <textarea
                      matInput
                      name="motivo"
                      rows="2"
                      maxlength="255"
                      [(ngModel)]="f.motivo"
                    ></textarea>
                    <mat-hint>Al menos 5 caracteres.</mat-hint>
                  </mat-form-field>
                }
              </section>
            </div>
            <div class="columna">
              <section class="tarjeta">
                <h3>Grupo y forma de entrega</h3>
                <mat-form-field>
                  <mat-label>Grupo</mat-label>
                  <mat-select name="grupo" [(ngModel)]="f.fk_grupo">
                    <mat-option [value]="0">Según su cargo</mat-option>
                    @for (g of d.grupos; track g.id) {
                      <mat-option [value]="g.id">{{ g.label }}</mat-option>
                    }
                  </mat-select>
                  @if (f.fk_grupo !== (d.empleado.fk_grupo_manual ?? 0)) {
                    <mat-hint>Guarde para ver los elementos y tallas del grupo elegido.</mat-hint>
                  }
                </mat-form-field>
                @if (d.origen_grupo === 'cargo' && d.grupo) {
                  <p class="tenue">
                    Grupo por su cargo: {{ d.empleado.cargo }} → {{ d.grupo.label }}
                  </p>
                } @else if (!d.grupo) {
                  <p class="alerta">
                    <mat-icon>warning</mat-icon>
                    @if (d.empleado.cargo) {
                      Su cargo ({{ d.empleado.cargo }}) no tiene grupo de dotación. Asígnelo en
                      Configuración de dotación › Grupos por cargo o elija un grupo aquí.
                    } @else {
                      No tiene cargo registrado. Elija un grupo aquí o registre su cargo.
                    }
                  </p>
                }
                <mat-form-field>
                  <mat-label>Forma de entrega</mat-label>
                  <mat-select name="forma" [(ngModel)]="f.forma">
                    <mat-option value="">Según el grupo o la configuración</mat-option>
                    @for (o of d.formas; track o.id) {
                      <mat-option [value]="o.id">{{ o.label }}</mat-option>
                    }
                  </mat-select>
                  <mat-hint
                    >Se entrega por: {{ d.forma_label }} (definida por
                    {{ origenForma(d.origen_forma) }})</mat-hint
                  >
                </mat-form-field>
                <h4>Elementos del grupo</h4>
                @if (d.grupo?.elementos?.length) {
                  <ul>
                    @for (x of d.grupo!.elementos; track x.fk_elemento) {
                      <li>{{ x.cantidad }} × {{ x.label }}</li>
                    }
                  </ul>
                } @else {
                  <p class="tenue">Sin elementos.</p>
                }
              </section>
              <section class="tarjeta">
                <h3>Tallas</h3>
                @for (m of d.medidas; track m.tipo) {
                  <mat-form-field>
                    <mat-label>{{ m.label }}</mat-label>
                    <input
                      matInput
                      [name]="'medida-' + m.tipo"
                      maxlength="20"
                      [(ngModel)]="f.medidas[m.tipo]"
                      [matAutocomplete]="sugerencias"
                    />
                    <mat-autocomplete #sugerencias="matAutocomplete">
                      @for (s of d.sugerencias_medida[m.tipo] ?? []; track s) {
                        <mat-option [value]="s">{{ s }}</mat-option>
                      }
                    </mat-autocomplete>
                    @if (m.requerida && !f.medidas[m.tipo]) {
                      <mat-hint class="falta"
                        >Falta la talla · Para: {{ m.elementos.join(', ') }}</mat-hint
                      >
                    } @else if (m.elementos.length) {
                      <mat-hint>Para: {{ m.elementos.join(', ') }}</mat-hint>
                    }
                  </mat-form-field>
                } @empty {
                  <p class="tenue">Su grupo no pide tallas (o no tiene grupo).</p>
                }
              </section>
            </div>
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
        }
      }
    }

    @if (veEntregas() && ficha()?.activa) {
      <section class="tarjeta entregas">
        <h3>Entregas recibidas (paz y salvo)</h3>
        @if (errorPaz(); as e) {
          <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
        }
        @if (paz(); as p) {
          <p>
            <strong>{{ p.vars['[DOTACION_ESTADO]'] }}</strong> · {{ p.vars['[DOTACION_RESUMEN]'] }}
          </p>
          @if (filasPaz().length) {
            <table>
              <thead>
                <tr>
                  <th>Periodo</th>
                  <th>Forma</th>
                  <th>Fecha</th>
                  <th>Estado</th>
                  <th>Detalle</th>
                </tr>
              </thead>
              <tbody>
                @for (r of filasPaz(); track $index) {
                  <tr>
                    <td>{{ r['[DT_PERIODO]'] }}</td>
                    <td>{{ r['[DT_FORMA]'] }}</td>
                    <td>{{ r['[DT_FECHA]'] }}</td>
                    <td>{{ r['[DT_ESTADO]'] }}</td>
                    <td>{{ r['[DT_DETALLE]'] }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.5rem 0;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
      font-size: 1.05rem;
    }
    .insignia {
      padding: 0.2rem 0.9rem;
      border-radius: 1rem;
      font-weight: 600;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .insignia.si {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
      margin: 0;
    }
    .columnas {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr));
      gap: 1rem;
      align-items: start;
    }
    .columna {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 0.5rem;
    }
    .tarjeta h3,
    .tarjeta h4 {
      margin: 0;
    }
    .tarjeta h4 {
      font-size: 0.9rem;
    }
    .tarjeta ul {
      margin: 0;
    }
    .criterio {
      display: flex;
      gap: 0.5rem;
    }
    .criterio mat-icon.ok {
      color: var(--erp-exito);
    }
    .criterio mat-icon.no {
      color: var(--mat-sys-error);
    }
    .aviso,
    .alerta,
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
    }
    .aviso {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .alerta {
      color: #9a5b00;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .falta {
      color: #9a5b00;
      font-weight: 600;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
    }
    table {
      border-collapse: collapse;
      width: 100%;
    }
    th,
    td {
      text-align: left;
      padding: 0.3rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
  `,
})
export class DotacionPerfil implements OnInit {
  private readonly api = inject(NominaDotacionApi);
  private readonly snack = inject(MatSnackBar);
  private readonly sesion = inject(SesionService);

  readonly idUsuario = input.required<number>();

  protected readonly aplica = APLICA;
  protected readonly ficha = signal<FichaDotacion | null>(null);
  protected readonly formulario = signal<Formulario | null>(null);
  protected readonly paz = signal<PazYSalvoDotacion | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly sinTablas = signal<string | null>(null);
  protected readonly errorGuardar = signal<string | null>(null);
  protected readonly errorPaz = signal<string | null>(null);
  /** Lo recibido (paz y salvo) pide permiso de ver las entregas de dotación. */
  protected readonly veEntregas = computed(() => this.sesion.tiene('nomina.dotacion.read'));
  protected readonly filasPaz = computed(() => this.paz()?.listas[0]?.filas ?? []);
  protected readonly fecha = fechaCorta;

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    this.sinTablas.set(null);
    try {
      this.mostrar(await this.api.fichaDotacion(this.idUsuario()));
    } catch (e) {
      if (esSinTablas(e)) this.sinTablas.set(mensajeDeError(e));
      else this.error.set(mensajeDeError(e));
      this.ocupado.set(false);
      return;
    }
    if (this.veEntregas() && this.ficha()?.activa) await this.cargarPaz();
    this.ocupado.set(false);
  }

  private async cargarPaz(): Promise<void> {
    this.errorPaz.set(null);
    try {
      this.paz.set(await this.api.pazYSalvoDotacion(this.idUsuario()));
    } catch (e) {
      this.errorPaz.set(mensajeDeError(e));
    }
  }

  private mostrar(d: FichaDotacion): void {
    this.ficha.set(d);
    this.formulario.set({
      aplica: d.empleado.aplica_manual,
      motivo: d.empleado.motivo ?? '',
      fk_grupo: d.empleado.fk_grupo_manual ?? 0,
      forma: d.empleado.forma_manual ?? '',
      medidas: Object.fromEntries(d.medidas.map((m) => [m.tipo, m.valor])),
    });
  }

  protected origenForma(o: string): string {
    return ORIGEN_FORMA[o] ?? ORIGEN_FORMA['general'];
  }

  protected async guardar(f: Formulario): Promise<void> {
    if (f.aplica !== 'AUTO' && f.motivo.trim().length < 5) {
      this.errorGuardar.set('Escriba el motivo de la decisión manual (al menos 5 caracteres).');
      return;
    }
    this.ocupado.set(true);
    this.errorGuardar.set(null);
    try {
      const r = await this.api.guardarFichaDotacion({
        fk_user: this.idUsuario(),
        fk_grupo: f.fk_grupo || null,
        forma_entrega: f.forma || null,
        aplica: f.aplica,
        motivo: f.aplica === 'AUTO' ? '' : f.motivo.trim(),
        medidas: Object.fromEntries(
          Object.entries(f.medidas).map(([k, v]) => [k, (v ?? '').trim()]),
        ),
      });
      this.mostrar(r);
      this.snack.open('Dotación guardada', 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.errorGuardar.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
