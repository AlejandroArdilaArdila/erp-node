import { registerLocaleData } from '@angular/common';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import localeEsCo from '@angular/common/locales/es-CO';
import {
  type ApplicationConfig,
  inject,
  LOCALE_ID,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { MAT_FORM_FIELD_DEFAULT_OPTIONS } from '@angular/material/form-field';
import { MatIconRegistry } from '@angular/material/icon';
import { MAT_DIALOG_DEFAULT_OPTIONS, MatDialogConfig } from '@angular/material/dialog';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { routes } from './app.routes';
import { apiInterceptor } from './nucleo/api.interceptor';
import { PANEL_DIALOGO, PreferenciasPanel } from './nucleo/panel-lateral';

registerLocaleData(localeEsCo);

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withFetch(), withInterceptors([apiInterceptor])),
    { provide: LOCALE_ID, useValue: 'es-CO' },
    // Íconos de Material Symbols (alojados en el propio sitio: la CSP no permite fuentes externas).
    provideAppInitializer(() => {
      inject(MatIconRegistry).setDefaultFontSetClass('material-symbols-outlined');
    }),
    { provide: MAT_FORM_FIELD_DEFAULT_OPTIONS, useValue: { appearance: 'outline' } },
    // Nada de ventanas modales centradas: todo diálogo se muestra como panel lateral (styles.scss,
    // .erp-dialogo-panel), al lado elegido en el panel de fichas.
    {
      provide: MAT_DIALOG_DEFAULT_OPTIONS,
      useValue: {
        ...new MatDialogConfig(),
        panelClass: PANEL_DIALOGO,
        backdropClass: 'erp-dialogo-fondo',
        enterAnimationDuration: '0ms',
        exitAnimationDuration: '0ms',
        maxWidth: '100vw',
      } satisfies MatDialogConfig,
    },
    provideAppInitializer(() => {
      // El lado del panel (preferencia del usuario) también ubica los diálogos.
      inject(PreferenciasPanel);
    }),
  ],
};
