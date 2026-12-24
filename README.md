# Cosas prestadas

Web para apuntar qué has prestado, a quién y con foto. Entras con la contraseña del grupo,
eliges quién eres y ves lo que has prestado y lo que te han prestado.

**Web:** https://pablooca.github.io/cosas-prestadas/

## Cómo funciona

- `public/`: la web, sin paso de compilación. Cada push a `main` la publica en GitHub Pages.
- `supabase/migrations/`: tablas, permisos y almacén privado de fotos en Supabase.
- `scripts/set-password.mjs`: crea la cuenta del grupo o cambia su contraseña.

La clave de `public/config.js` es pública por diseño. Los datos los protegen las políticas
de Supabase: solo la cuenta del grupo puede leer o escribir. Dentro del grupo no hay
separación, cualquiera puede elegir a cualquier persona.

## Comandos

```sh
npm start                                 # http://localhost:3000, con los datos reales
npm run password                          # cambiar la contraseña del grupo
supabase db push --remote=<ref>           # aplicar migraciones nuevas
```

Los dos últimos necesitan la CLI de Supabase con la sesión iniciada (`supabase login`).
