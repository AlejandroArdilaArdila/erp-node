import { describe, expect, it } from 'vitest';
import { columnaProtegida, datoProtegidoEn, tablaProtegida } from './datos-protegidos.js';

describe('datos protegidos del Generador de informes', () => {
  it('protege las tablas de credenciales y configuración, con o sin prefijo', () => {
    expect(tablaProtegida('llx_const', 'llx_')).toBe(true);
    expect(tablaProtegida('llx_oauth_token', 'llx_')).toBe(true);
    expect(tablaProtegida('personal_access_tokens', 'llx_')).toBe(true);
    expect(tablaProtegida('llx_facturacione_config_invoice', 'llx_')).toBe(true);
    expect(tablaProtegida('LLX_CONST', 'llx_')).toBe(true);
    expect(tablaProtegida('llx_facture', 'llx_')).toBe(false);
    expect(tablaProtegida('llx_user', 'llx_')).toBe(false);
  });

  it('protege las columnas de contraseñas, claves y tokens en cualquier tabla', () => {
    for (const c of ['pass', 'pass_crypted', 'API_KEY', 'token', 'pin_admin', 'llave_privada']) {
      expect(columnaProtegida(c)).toBe(true);
    }
    for (const c of ['login', 'firstname', 'total_ttc', 'passport', 'tokens_in']) {
      expect(columnaProtegida(c)).toBe(false);
    }
  });

  it('encuentra el dato protegido que nombra un SQL', () => {
    expect(datoProtegidoEn('SELECT login, pass_crypted FROM llx_user', 'llx_')).toBe(
      'pass_crypted',
    );
    expect(datoProtegidoEn('SELECT `u`.`api_key` AS k FROM llx_user u', 'llx_')).toBe('api_key');
    expect(datoProtegidoEn('SELECT value FROM llx_const WHERE name = "X"', 'llx_')).toBe(
      'llx_const',
    );
    expect(datoProtegidoEn('SELECT * FROM llx_facturacione_config_pos', 'llx_')).toBe(
      'llx_facturacione_config_pos',
    );
  });

  it('no confunde palabras que solo contienen un nombre protegido', () => {
    expect(
      datoProtegidoEn(
        "SELECT f.ref, f.total_ttc, 'Leído' AS estado, s.nom AS constructora FROM llx_facture f JOIN llx_societe s ON s.rowid = f.fk_soc WHERE f.note_public LIKE '%passport%'",
        'llx_',
      ),
    ).toBeNull();
    expect(
      datoProtegidoEn('SELECT tokens_in, tokens_out FROM llx_asistente_ia_mensaje', 'llx_'),
    ).toBeNull();
  });
});
