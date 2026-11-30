import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { PasswordModule } from 'primeng/password';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';

/** Inicio de sesión con el usuario y la clave de siempre (los de Dolibarr). */
@Component({
  selector: 'erp-login',
  imports: [ReactiveFormsModule, ButtonModule, InputTextModule, PasswordModule, MessageModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="fondo">
      <section class="tarjeta">
        <header>
          <span class="marca"><i class="pi pi-box"></i></span>
          <h1>Integros ERP</h1>
          <p>Ingrese con su usuario y clave.</p>
        </header>

        <form [formGroup]="formulario" (ngSubmit)="ingresar()" novalidate>
          <label for="usuario">Usuario</label>
          <input
            pInputText
            id="usuario"
            formControlName="usuario"
            autocomplete="username"
            autocapitalize="none"
            spellcheck="false"
            [attr.aria-invalid]="formulario.controls.usuario.invalid && enviado()"
          />

          <label for="clave">Clave</label>
          <p-password
            inputId="clave"
            formControlName="clave"
            [feedback]="false"
            [toggleMask]="true"
            autocomplete="current-password"
            styleClass="completo"
            inputStyleClass="completo"
          />

          @if (error()) {
            <p-message severity="error" styleClass="completo">{{ error() }}</p-message>
          }

          <p-button
            type="submit"
            label="Ingresar"
            icon="pi pi-sign-in"
            [loading]="enviando()"
            [disabled]="enviando()"
            styleClass="completo"
          />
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
      background: var(--p-surface-100);
    }
    .tarjeta {
      width: min(100%, 24rem);
      background: var(--p-surface-0);
      border: 1px solid var(--p-surface-200);
      border-radius: 1rem;
      padding: 2rem 1.75rem;
      box-shadow: 0 10px 30px rgb(0 0 0 / 6%);
    }
    header {
      text-align: center;
      margin-bottom: 1.5rem;
    }
    .marca {
      display: inline-grid;
      place-items: center;
      width: 3rem;
      height: 3rem;
      border-radius: 0.75rem;
      background: var(--p-primary-color);
      color: var(--p-primary-contrast-color);
      font-size: 1.4rem;
    }
    h1 {
      margin: 0.75rem 0 0.25rem;
      font-size: 1.4rem;
    }
    header p {
      margin: 0;
      color: var(--p-text-muted-color);
    }
    form {
      display: grid;
      gap: 0.5rem;
    }
    label {
      font-weight: 600;
      font-size: 0.9rem;
      margin-top: 0.5rem;
    }
    p-button {
      margin-top: 1rem;
    }
    :host ::ng-deep .completo {
      width: 100%;
    }
  `,
})
export class Login {
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);

  protected readonly formulario = inject(FormBuilder).nonNullable.group({
    usuario: ['', Validators.required],
    clave: ['', Validators.required],
  });
  protected readonly enviando = signal(false);
  protected readonly enviado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async ingresar(): Promise<void> {
    this.enviado.set(true);
    if (this.formulario.invalid) {
      this.error.set('Escriba el usuario y la clave.');
      return;
    }
    this.enviando.set(true);
    this.error.set(null);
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
