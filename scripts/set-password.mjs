// Crea la cuenta del grupo o cambia su contraseña. Lee la contraseña por la entrada estándar.
// Usa la sesión de la CLI de Supabase; la clave secreta no se guarda ni se muestra.
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { SUPABASE_URL, GROUP_EMAIL } from '../public/config.js';

const rl = createInterface({ input: process.stdin, output: process.stderr });
const password = (await rl.question('Nueva contraseña del grupo: ')).trim();
rl.close();
if (password.length < 10) {
  console.error('Usa al menos 10 caracteres: la web está abierta a internet.');
  process.exit(1);
}

const ref = new URL(SUPABASE_URL).hostname.split('.')[0];
const out = execFileSync('supabase',
  ['projects', 'api-keys', '--project-ref', ref, '--reveal', '-o', 'json'],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const parsed = JSON.parse(out);
const key = (Array.isArray(parsed) ? parsed : parsed.keys).find((k) => k.type === 'secret').api_key;

async function admin(method, path, body) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.msg ?? data.message ?? `Error ${res.status}`);
  return data;
}

const { users } = await admin('GET', 'users?per_page=1000');
const user = users.find((u) => u.email === GROUP_EMAIL);
const fields = { password, app_metadata: { prestamos: 'si' } };
if (user) await admin('PUT', `users/${user.id}`, fields);
else await admin('POST', 'users', { ...fields, email: GROUP_EMAIL, email_confirm: true });
console.log(user ? 'Contraseña cambiada.' : 'Cuenta del grupo creada.');
