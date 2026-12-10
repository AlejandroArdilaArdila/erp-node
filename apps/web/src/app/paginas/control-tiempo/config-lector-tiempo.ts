import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type ComandoLector,
  ConfigLectorApi,
  type ConfiguracionLector,
  type ConexionLector,
  type EncolarLector,
  LectorApi,
  type MensajesLector,
  type ReglasLector,
} from './tiempo-api';

/** Espera de la respuesta del agente: 40 consultas cada 2 s, como el ERP actual. */
const INTENTOS_ESPERA = 40;
const PAUSA_ESPERA_MS = 2000;

type Espera = { estado: 'pendiente' | 'completado' | 'error'; texto: string } | null;

/**
 * Control de tiempo · Configuración del lector (custom/integrostime/admin/dispositivo.php): la
 * conexión que usa el agente local, las reglas de marcación, los mensajes que muestra el lector y
 * el diagnóstico. Las pruebas y los mensajes se encolan; el agente los lleva al equipo.
 */
@Component({
  selector: 'erp-config-lector-tiempo',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>settings_remote</mat-icon> Configuración del lector</h1>
      @if (config(); as c) {
        <p class="nota">
          <mat-icon>{{ c.soportaHuella ? 'fingerprint' : 'face' }}</mat-icon>
          {{
            c.soportaHuella
              ? 'El equipo acepta huella y rostro.'
              : 'El equipo no tiene sensor de huella (lo detectó "Probar comunicación").'
          }}
        </p>
      }
    </header>

    @if (error(); as e) {
      <p class="error">{{ e }}</p>
    }

    @if (config(); as c) {
      <div class="paneles">
        <section class="panel">
          <h2><mat-icon>lan</mat-icon> Conexión</h2>
          <p class="ayuda">La usa el agente local para llegar al lector dentro de la red del local.</p>
          <div class="campos">
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>IP o host del lector</mat-label>
              <input matInput erpAtajo="I" [(ngModel)]="conexion.host" placeholder="192.168.1.100" maxlength="253" />
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic" class="corto">
              <mat-label>Puerto</mat-label>
              <input matInput type="number" min="1" max="65535" [(ngModel)]="conexion.puerto" />
            </mat-form-field>
            <mat-slide-toggle [(ngModel)]="conexion.https">Usar HTTPS</mat-slide-toggle>
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>Usuario administrador del lector</mat-label>
              <input matInput erpAtajo="U" [(ngModel)]="conexion.usuario" maxlength="64" autocomplete="off" />
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>Clave</mat-label>
              <input
                matInput
                erpAtajo="C"
                type="password"
                [(ngModel)]="clave"
                maxlength="128"
                autocomplete="new-password"
                [placeholder]="c.conexion.tieneClave ? '••••••••' : ''"
              />
              <mat-hint>{{ c.conexion.tieneClave ? 'En blanco conserva la clave guardada.' : 'Sin clave guardada.' }}</mat-hint>
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic" class="corto">
              <mat-label>Biblioteca de rostro (FDID)</mat-label>
              <input matInput type="number" min="1" [(ngModel)]="conexion.fdidRostro" />
              <mat-hint>Normalmente 1.</mat-hint>
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic" class="ancho">
              <mat-label>Método de verificación</mat-label>
              <mat-select erpAtajo="M" [(ngModel)]="conexion.modoVerificacion">
                @for (m of c.modos; track m.valor) {
                  <mat-option [value]="m.valor">{{ m.etiqueta }}</mat-option>
                }
              </mat-select>
              <mat-hint>Cómo se autentica cada empleado en el lector.</mat-hint>
            </mat-form-field>
          </div>
          <div class="botones">
            <button mat-flat-button erpAtajo="G" [disabled]="ocupado()" (click)="guardarConexion()">
              <mat-icon>save</mat-icon> Guardar conexión
            </button>
          </div>
        </section>

        <section class="panel">
          <h2><mat-icon>monitor_heart</mat-icon> Diagnóstico</h2>
          <p class="ayuda">
            Se encola una prueba para el agente local; el resultado aparece apenas la ejecuta (unos
            segundos si está corriendo).
          </p>
          <div class="botones">
            <button mat-stroked-button erpAtajo="T" [disabled]="ocupado()" (click)="probar('test_ping')">
              <mat-icon>network_ping</mat-icon> Probar red (ping)
            </button>
            <button mat-stroked-button erpAtajo="K" [disabled]="ocupado()" (click)="probar('test_conexion')">
              <mat-icon>cable</mat-icon> Probar comunicación (ISAPI)
            </button>
          </div>
          @if (espera(); as e) {
            <p class="espera" [class]="e.estado">
              <mat-icon>{{
                e.estado === 'pendiente' ? 'hourglass_top' : e.estado === 'completado' ? 'check_circle' : 'error'
              }}</mat-icon>
              <span>{{ e.texto }}</span>
            </p>
          }
        </section>

        <section class="panel">
          <h2><mat-icon>rule</mat-icon> Reglas de marcación</h2>
          <div class="interruptores">
            <mat-slide-toggle [(ngModel)]="reglas.guardarImagen">
              Guardar la foto que toma el lector en cada marcación
            </mat-slide-toggle>
            <mat-form-field subscriptSizing="dynamic" class="corto">
              <mat-label>Minutos entre marcaciones</mat-label>
              <input matInput erpAtajo="N" type="number" min="0" max="1440" [(ngModel)]="reglas.minutosIntervalo" />
              <mat-hint>0 = sin restricción.</mat-hint>
            </mat-form-field>
            <mat-slide-toggle [(ngModel)]="reglas.registrarHorasExtra">
              Registrar horas extra adicionales (en Mi jornada)
            </mat-slide-toggle>
            <mat-slide-toggle [(ngModel)]="reglas.emailExito">
              Enviar correo al marcar (felicitación o alerta de puntualidad)
            </mat-slide-toggle>
            <mat-slide-toggle [(ngModel)]="reglas.emailFallo">
              Enviar correo cuando la marcación es rechazada
            </mat-slide-toggle>
          </div>
          <div class="botones">
            <button mat-flat-button erpAtajo="A" [disabled]="ocupado()" (click)="guardarReglas()">
              <mat-icon>save</mat-icon> Guardar reglas
            </button>
          </div>
        </section>

        <section class="panel">
          <h2><mat-icon>chat</mat-icon> Mensajes del lector</h2>
          <p class="ayuda">
            Textos cortos (hasta 16 caracteres) que el lector muestra según su propio reconocimiento,
            antes de que el ERP valide la secuencia.
          </p>
          <div class="interruptores">
            <mat-slide-toggle [(ngModel)]="mensajes.activos">Mostrar mensajes propios</mat-slide-toggle>
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>Autenticación exitosa</mat-label>
              <input matInput erpAtajo="E" [(ngModel)]="mensajes.exito" maxlength="16" placeholder="Bienvenido" />
              <mat-hint align="end">{{ mensajes.exito.length }}/16</mat-hint>
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>Autenticación fallida</mat-label>
              <input matInput [(ngModel)]="mensajes.fallo" maxlength="16" placeholder="Rechazado" />
              <mat-hint align="end">{{ mensajes.fallo.length }}/16</mat-hint>
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>Desconocido</mat-label>
              <input matInput [(ngModel)]="mensajes.desconocido" maxlength="16" placeholder="No autorizado" />
              <mat-hint align="end">{{ mensajes.desconocido.length }}/16</mat-hint>
            </mat-form-field>
          </div>
          <div class="botones">
            <button mat-flat-button erpAtajo="J" [disabled]="ocupado()" (click)="guardarMensajes()">
              <mat-icon>send</mat-icon> Guardar y aplicar
            </button>
          </div>
        </section>

        <section class="panel peligro">
          <h2><mat-icon>person_off</mat-icon> Eliminar empleados</h2>
          <p class="ayuda">
            Desvincula y borra del lector (huella, rostro y PIN) a todos los empleados vinculados,
            salvo los que son administradores del equipo. No se puede deshacer.
          </p>
          <p class="cifra">
            <strong>{{ c.empleadosNoAdmin }}</strong>
            {{ c.empleadosNoAdmin === 1 ? 'empleado se eliminaría' : 'empleados se eliminarían' }}
          </p>
          <div class="botones">
            <button
              mat-flat-button
              class="boton-peligro"
              erpAtajo="X"
              [disabled]="ocupado() || c.empleadosNoAdmin === 0"
              (click)="eliminarEmpleados()"
            >
              <mat-icon>delete_forever</mat-icon> Eliminar empleados
            </button>
          </div>
        </section>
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
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .nota {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0 0 0 auto;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      color: var(--mat-sys-error);
    }
    .paneles {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(24rem, 1fr));
      gap: 0.75rem;
      align-items: start;
    }
    .panel {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .panel.peligro {
      border-color: var(--mat-sys-error);
    }
    h2 {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      font-size: 1.05rem;
    }
    h2 mat-icon {
      color: var(--mat-sys-primary);
    }
    .peligro h2 mat-icon {
      color: var(--mat-sys-error);
    }
    .ayuda {
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .campos {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
    .campos mat-form-field {
      flex: 1 1 14rem;
    }
    .campos mat-form-field.corto {
      flex: 0 1 10rem;
    }
    .campos mat-form-field.ancho {
      flex: 1 1 100%;
    }
    .interruptores {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
    }
    .interruptores mat-form-field {
      max-width: 20rem;
    }
    .botones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      justify-content: flex-end;
    }
    .cifra {
      margin: 0;
    }
    .cifra strong {
      font-size: 1.3rem;
      font-variant-numeric: tabular-nums;
    }
    .boton-peligro {
      background: var(--mat-sys-error);
      color: var(--mat-sys-on-error);
    }
    .boton-peligro:disabled {
      opacity: 0.4;
    }
    .espera {
      display: flex;
      align-items: flex-start;
      gap: 0.4rem;
      margin: 0;
      font-size: 0.9rem;
      word-break: break-word;
    }
    .espera.completado mat-icon {
      color: var(--mat-sys-primary);
    }
    .espera.error {
      color: var(--mat-sys-error);
    }
  `,
})
export class ConfigLectorTiempo {
  private readonly api = inject(ConfigLectorApi);
  private readonly lector = inject(LectorApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private activo = true;

  readonly config = signal<ConfiguracionLector | null>(null);
  readonly error = signal<string | null>(null);
  readonly ocupado = signal(false);
  readonly espera = signal<Espera>(null);

  conexion: Omit<ConexionLector, 'tieneClave'> = {
    host: '',
    puerto: 80,
    https: false,
    usuario: 'admin',
    fdidRostro: 1,
    modoVerificacion: 'faceOrFpOrCardOrPw',
  };
  clave = '';
  reglas: ReglasLector = {
    guardarImagen: true,
    minutosIntervalo: 0,
    registrarHorasExtra: false,
    emailExito: false,
    emailFallo: false,
  };
  mensajes: MensajesLector = { activos: false, exito: '', fallo: '', desconocido: '' };

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.activo = false));
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    try {
      const c = await this.api.configuracion();
      const { tieneClave: _, ...conexion } = c.conexion;
      this.conexion = conexion;
      this.reglas = { ...c.reglas };
      this.mensajes = { ...c.mensajes };
      this.clave = '';
      this.error.set(null);
      this.config.set(c);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private mostrar(texto: string): void {
    this.aviso.open(texto, 'Cerrar', { duration: 6000 });
  }

  /** Guarda y recarga (las acciones que solo cambian constantes). */
  private async guardar(accion: () => Promise<{ mensaje: string }>): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    try {
      this.mostrar((await accion()).mensaje);
      await this.cargar();
    } catch (e) {
      this.mostrar(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  guardarConexion(): Promise<void> {
    return this.guardar(() =>
      this.api.guardarConexion({
        ...this.conexion,
        puerto: Number(this.conexion.puerto),
        fdidRostro: Number(this.conexion.fdidRostro),
        clave: this.clave,
      }),
    );
  }

  guardarReglas(): Promise<void> {
    return this.guardar(() =>
      this.api.guardarReglas({
        ...this.reglas,
        minutosIntervalo: Number(this.reglas.minutosIntervalo),
      }),
    );
  }

  guardarMensajes(): Promise<void> {
    return this.encolar(() => this.api.guardarMensajes(this.mensajes), true);
  }

  probar(tipo: 'test_ping' | 'test_conexion'): Promise<void> {
    return this.encolar(() => this.api.probar(tipo), tipo === 'test_conexion');
  }

  async eliminarEmpleados(): Promise<void> {
    const total = this.config()?.empleadosNoAdmin ?? 0;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar empleados del lector',
      mensaje: `${total} ${total === 1 ? 'empleado se eliminará' : 'empleados se eliminarán'} del lector con su huella, su rostro y su PIN, y no podrán marcar ahí hasta volver a vincularlos. Los administradores del equipo se conservan. No se puede deshacer.`,
      aceptar: 'Eliminar',
      icono: 'person_off',
      peligro: true,
    });
    if (!ok) return;
    await this.guardar(() => this.api.eliminarEmpleados());
  }

  /** Encola un comando, espera al agente y, si se pide, recarga la configuración al terminar. */
  private async encolar(accion: () => Promise<EncolarLector>, recargar: boolean): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    try {
      const r = await accion();
      if (recargar) await this.cargar();
      await this.esperar(r.idComando, r.mensaje);
      if (recargar) await this.cargar();
    } catch (e) {
      this.mostrar(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** sondearComando del ERP actual: consulta cada 2 s hasta que el agente responda. */
  private async esperar(idComando: number, mensaje: string): Promise<void> {
    this.espera.set({ estado: 'pendiente', texto: `${mensaje} Esperando al agente local…` });
    for (let i = 0; i < INTENTOS_ESPERA && this.activo; i++) {
      await new Promise((r) => setTimeout(r, PAUSA_ESPERA_MS));
      let c: ComandoLector;
      try {
        c = await this.lector.comando(idComando);
      } catch (e) {
        this.espera.set({ estado: 'error', texto: mensajeDeError(e) });
        return;
      }
      if (c.estado === 'completado') {
        this.espera.set({
          estado: 'completado',
          texto: c.resultado ? `Completado: ${c.resultado}` : 'Operación completada correctamente.',
        });
        return;
      }
      if (c.estado === 'error') {
        this.espera.set({ estado: 'error', texto: c.resultado ?? 'Ocurrió un error desconocido.' });
        return;
      }
    }
    this.espera.set({
      estado: 'error',
      texto: `Sin respuesta del agente local (¿está corriendo?). El comando #${idComando} sigue en la cola.`,
    });
  }
}
