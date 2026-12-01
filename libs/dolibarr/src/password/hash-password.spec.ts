import { hashPasswordDolibarr } from './hash-password.js';
import { verificarPasswordDolibarr } from './verificar-password.js';

/** Mismo vector de PHP que verificar-password.spec.ts: password_hash('Secreta#2026'). */
const BCRYPT_PHP = '$2y$10$UeT1cuPSfn23EyQYdUZYweCFhiLtskz02j4m7DaLtmCh89erDWizK';

describe('hashPasswordDolibarr', () => {
  it('genera la forma de PHP password_hash: $2y$, coste 10, 60 caracteres', async () => {
    const hash = await hashPasswordDolibarr('Secreta#2026');
    expect(hash).toMatch(/^\$2y\$10\$[./A-Za-z0-9]{53}$/);
    expect(hash).toHaveLength(BCRYPT_PHP.length);
  });

  it('lo acepta el verificador (probado con vectores del PHP real) y rechaza otra clave', async () => {
    const hash = await hashPasswordDolibarr('Clave Nueva ñ 2026');
    const cred = { passCrypted: hash, passPlano: null };
    await expect(verificarPasswordDolibarr('Clave Nueva ñ 2026', cred)).resolves.toBe(true);
    await expect(verificarPasswordDolibarr('clave nueva ñ 2026', cred)).resolves.toBe(false);
  });

  it('cada hash lleva su propia sal', async () => {
    expect(await hashPasswordDolibarr('igual')).not.toBe(await hashPasswordDolibarr('igual'));
  });
});
