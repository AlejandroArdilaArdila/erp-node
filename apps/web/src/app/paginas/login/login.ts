import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, Router } from '@angular/router';
import { AparienciaService, URL_LOGO_CUADRADO } from '../../nucleo/apariencia/apariencia.service';
import { CLAVE_MENSAJE_CIERRE } from '../../nucleo/aviso-horario';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';

/** Inicio de sesión con el usuario y la clave de siempre (los de Dolibarr). */
function leerMensajeCierre(): string | null {
  const estado = (globalThis.history?.state ?? null) as Record<string, unknown> | null;
  const m = estado?.[CLAVE_MENSAJE_CIERRE];
  return typeof m === 'string' && m.length <= 300 ? m : null;
}

@Component({
  selector: 'erp-login',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="fondo">
      <section class="tarjeta">
        <header>
          @if (logo()) {
            <img [src]="logoUrl" alt="" class="logo" />
          } @else {
            <span class="marca"><mat-icon>inventory_2</mat-icon></span>
          }
          <h1>Integros ERP</h1>
          <p>Ingrese con su usuario y clave.</p>
        </header>

        <form [formGroup]="formulario" (ngSubmit)="ingresar()" novalidate>
          <mat-form-field appearance="outline">
            <mat-label>Usuario</mat-label>
            <input
              matInput
              formControlName="usuario"
              autocomplete="username"
              autocapitalize="none"
              spellcheck="false"
            />
            <mat-icon matPrefix>person</mat-icon>
          </mat-form-field>

          <mat-form-field appearance="outline">
            <mat-label>Clave</mat-label>
            <input
              matInput
              [type]="verClave() ? 'text' : 'password'"
              formControlName="clave"
              autocomplete="current-password"
            />
            <mat-icon matPrefix>lock</mat-icon>
            <button
              mat-icon-button
              matSuffix
              type="button"
              [attr.aria-label]="verClave() ? 'Ocultar clave' : 'Mostrar clave'"
              (click)="verClave.set(!verClave())"
            >
              <mat-icon>{{ verClave() ? 'visibility_off' : 'visibility' }}</mat-icon>
            </button>
          </mat-form-field>

          @if (cierre(); as c) {
            <p class="cierre" role="status"><mat-icon>schedule</mat-icon> {{ c }}</p>
          }
          @if (error()) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ error() }}</p>
          }

          <button mat-flat-button type="submit" [disabled]="enviando()">
            @if (enviando()) {
              <mat-progress-spinner mode="indeterminate" diameter="18" />
            } @else {
              Ingresar
            }
          </button>
        </form>
      </section>
    </main>
  `,
  styles: `
    .fondo {
      min-height: 100dvh;
      display: grid;
      place-items: center;
      padding: 1rem;
    }
    .tarjeta {
      width: min(100%, 24rem);
      background: var(--mat-sys-surface);
      border-radius: 0;
      padding: 2rem 1.75rem;
      box-shadow: var(--mat-sys-level2);
    }
    header {
      text-align: center;
      margin-bottom: 1.5rem;
    }
    .logo {
      height: 4rem;
      width: auto;
      object-fit: contain;
    }
    .marca {
      display: inline-grid;
      place-items: center;
      width: 3rem;
      height: 3rem;
      border-radius: 0;
      background: var(--mat-sys-primary);
      color: var(--mat-sys-on-primary);
    }
    h1 {
      margin: 0.75rem 0 0.25rem;
      font: var(--mat-sys-headline-small);
    }
    header p {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    form {
      display: grid;
      gap: 0.25rem;
    }
    .cierre {
      display: flex;
      align-items: flex-start;
      gap: 0.4rem;
      margin: 0;
      padding: 0.6rem 0.8rem;
      border-left: 4px solid #f57f17;
      background: #fff8e1;
      color: #4e3500;
      font-size: 0.9rem;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      margin: 0 0 0.75rem;
      padding: 0.6rem 0.75rem;
      border-radius: 0;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    button[type='submit'] {
      height: 2.75rem;
    }
  `,
})
export class Login {
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly apariencia = inject(AparienciaService);
  protected readonly logo = computed(() => this.apariencia.guardada()?.hayLogoCuadrado ?? false);
  protected readonly logoUrl = `${URL_LOGO_CUADRADO}?tamano=pequeno`;
  private readonly ruta = inject(ActivatedRoute);

  protected readonly formulario = inject(FormBuilder).nonNullable.group({
    usuario: ['', Validators.required],
    clave: ['', Validators.required],
  });
  protected readonly enviando = signal(false);
  protected readonly verClave = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Por qué se cerró la sesión (fin del horario de acceso), si se llegó por eso. */
  protected readonly cierre = signal<string | null>(leerMensajeCierre());

  protected async ingresar(): Promise<void> {
    if (this.formulario.invalid) {
      this.formulario.markAllAsTouched();
      this.error.set('Escriba el usuario y la clave.');
      return;
    }
    this.enviando.set(true);
    this.error.set(null);
    this.cierre.set(null);
    try {
      const { usuario, clave } = this.formulario.getRawValue();
      await this.sesion.iniciar(usuario.trim(), clave);
      // Solo rutas internas: nunca redirigir a otro sitio con ?volver=.
      const volver = this.ruta.snapshot.queryParamMap.get('volver') ?? '/';
      await this.router.navigateByUrl(
        volver.startsWith('/') && !volver.startsWith('//') ? volver : '/',
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
      this.formulario.controls.clave.reset();
    } finally {
      this.enviando.set(false);
    }
  }
}
