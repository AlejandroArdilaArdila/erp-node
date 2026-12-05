import { describe, expect, it } from 'vitest';
import { verificarHashDolibarr } from './verificar-password.js';

// Vectores generados con PHP 8.4 (password_hash cost 4, md5, sha1(md5)).
const VECTORES = [
  {
    clave: '123456',
    bcrypt: '$2y$04$/jHukwdkI/WFsXBbcG7BSOPB1cw3RaGxDW6PlRfJJVo9qTohZNyvK',
    md5: 'e10adc3949ba59abbe56e057f20f883e',
    sha1md5: '10470c3b4b1fed12c3baac014be15fac67c6e815',
  },
  {
    clave: 'ñandú',
    bcrypt: '$2y$04$LgmKB5s9cB5NZjpRG8mxQ.1D3pDqdHOqwkDJVPPxtZdeoj4j8xZ7a',
    md5: '97e5094e8302a2129151f075165779e2',
    sha1md5: 'e4717b02a8bf4371f9af4bae25a63492b3bd15fe',
  },
];

describe('verificarHashDolibarr (dol_verifyHash)', () => {
  it.each(VECTORES)('bcrypt, md5 y sha1(md5) de "$clave"', async (v) => {
    for (const hash of [v.bcrypt, v.md5, v.sha1md5]) {
      await expect(verificarHashDolibarr(v.clave, hash)).resolves.toBe(true);
      await expect(verificarHashDolibarr('otra', hash)).resolves.toBe(false);
    }
  });

  it('hash vacío, de otro largo, en mayúsculas o argon2 → false', async () => {
    await expect(verificarHashDolibarr('', '')).resolves.toBe(false);
    await expect(verificarHashDolibarr('123456', 'abc')).resolves.toBe(false);
    await expect(verificarHashDolibarr('123456', 'E10ADC3949BA59ABBE56E057F20F883E')).resolves.toBe(
      false,
    );
    await expect(verificarHashDolibarr('123456', '$argon2id$v=19$m=65536')).resolves.toBe(false);
  });
});
