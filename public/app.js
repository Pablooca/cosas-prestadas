import { SUPABASE_URL, SUPABASE_KEY, GROUP_EMAIL } from './config.js';

const $ = (id) => document.getElementById(id);
const PHOTO_SIDE = 1400;

let me = null;       // persona elegida
let photo = null;    // foto del formulario, como Blob JPEG
let photoJob = 0;    // descarta fotos que terminan de cargar tarde
let peopleJob = 0;    // descarta listas de personas que terminan de cargar tarde
let renderJob = 0;   // descarta pantallas que terminan de cargar tarde

/* Datos */
const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const LOAN = `id, item, notes, photoPath:photo_path, lentAt:lent_at, returnedAt:returned_at,
  ownerId:owner_id, owner:people!owner_id(name), borrower:people!borrower_id(name)`;

function explain(error) {
  const known = {
    invalid_credentials: 'Esa no es la contraseña.',
    over_request_rate_limit: 'Demasiados intentos. Espera unos minutos.',
    23505: 'Ya hay alguien con ese nombre. Búscalo en la lista.',
    PGRST116: 'Esa persona no existe.',
  };
  if (error.message?.includes('loans_not_self')) return 'No puedes prestarte algo a ti.';
  if (known[error.code]) return known[error.code];
  console.error(error);
  if (/fetch|network|load failed/i.test(error.message)) {
    return 'No hay conexión con la base de datos. Comprueba tu internet y reinténtalo.';
  }
  return 'La base de datos ha dado un error. Reinténtalo en un momento.';
}

async function run(request) {
  const { data, error } = await request;
  if (error) throw new Error(explain(error));
  return data;
}

const getPeople = () => run(db.from('people')
  .select('id, name, lent:loans!owner_id(count), borrowed:loans!borrower_id(count)')
  .is('lent.returned_at', null)
  .is('borrowed.returned_at', null)
  .order('name'));

// Las fotos son privadas: se ven con enlaces temporales. Se reutilizan mientras valen
// para que el navegador no vuelva a descargar cada foto.
const LINK_HOURS = 12;
const photoLinks = new Map();
async function signPhotos(loans) {
  const now = Date.now();
  const missing = loans.map((l) => l.photoPath)
    .filter((path) => path && !(photoLinks.get(path)?.until > now));
  if (missing.length) {
    const signed = await run(db.storage.from('fotos').createSignedUrls(missing, LINK_HOURS * 3600));
    const until = now + (LINK_HOURS - 1) * 3600 * 1000;
    for (const s of signed) photoLinks.set(s.path, { url: s.signedUrl, until });
  }
  for (const loan of loans) loan.photoUrl = photoLinks.get(loan.photoPath)?.url;
}

async function getHome(id) {
  const [person, loans] = await Promise.all([
    run(db.from('people').select('id, name').eq('id', id).single()),
    run(db.from('loans').select(LOAN).or(`owner_id.eq.${id},borrower_id.eq.${id}`)
      .order('lent_at', { ascending: false }).order('id', { ascending: false })),
  ]);
  await signPhotos(loans);
  return {
    person,
    lent: loans.filter((l) => l.ownerId === person.id),
    borrowed: loans.filter((l) => l.ownerId !== person.id),
  };
}

async function addLoan({ item, borrowerName, lentAt, notes }) {
  let path = null;
  if (photo) {
    path = `${crypto.randomUUID()}.jpg`;
    await run(db.storage.from('fotos').upload(path, photo, { contentType: 'image/jpeg' }));
  }
  try {
    await run(db.rpc('add_loan', {
      owner_id: me.id, borrower_name: borrowerName, item, notes, lent_at: lentAt, photo_path: path,
    }));
  } catch (err) {
    if (path) await db.storage.from('fotos').remove([path]);
    throw err;
  }
}

async function deleteLoan(loan) {
  await run(db.from('loans').delete().eq('id', loan.id));
  if (loan.photoPath) await db.storage.from('fotos').remove([loan.photoPath]);
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/* Fechas: siempre días locales en formato AAAA-MM-DD */
function today() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const longDate = new Intl.DateTimeFormat('es', { dateStyle: 'long', timeZone: 'UTC' });
const showDate = (day) => longDate.format(new Date(`${day}T00:00:00Z`));

/* Pantallas: "#" elige persona, "#/3" muestra los préstamos de la persona 3 */
function show(id) {
  for (const screen of document.querySelectorAll('main')) screen.hidden = screen.id !== id;
}

async function render() {
  const job = ++renderJob;
  const id = location.hash.match(/^#\/(\d+)$/)?.[1];
  try {
    const { data: { session } } = await db.auth.getSession();
    if (job !== renderJob) return;
    if (!session) return show('login');
    const data = await (id ? getHome(id) : getPeople());
    if (job !== renderJob) return;
    if (id) renderHome(data);
    else renderWho(data);
  } catch (err) {
    if (job !== renderJob) return;
    $('failure-text').textContent = err.message;
    show('failure');
  }
}

function renderWho(people) {
  me = null;
  $('person-form').reset();
  $('person-form').querySelector('.error').textContent = '';
  document.title = 'Cosas prestadas';
  $('people').replaceChildren(...people.map((p) => {
    const parts = [];
    const [lent, borrowed] = [p.lent[0].count, p.borrowed[0].count];
    if (lent) parts.push(`ha prestado ${lent}`);
    if (borrowed) parts.push(`tiene ${borrowed} de otros`);
    return el('li', {}, el('a', { href: `#/${p.id}` },
      el('strong', { textContent: p.name }),
      el('span', { textContent: parts.join(', ') })));
  }));
  show('who');
}

function renderHome({ person, lent, borrowed }) {
  me = person;
  document.title = `${person.name} · Cosas prestadas`;
  $('me').textContent = person.name;
  $('home-error').textContent = '';
  renderLoans('lent', lent, 'No tienes nada prestado ahora mismo.');
  renderLoans('borrowed', borrowed, 'No tienes nada de otras personas.');
  show('home');
}

function renderLoans(side, loans, emptyText) {
  const box = $(side);
  const wasOpen = box.querySelector('details')?.open ?? false;
  const active = loans.filter((l) => !l.returnedAt);
  const returned = loans.filter((l) => l.returnedAt);
  const grid = (list) => el('div', { className: 'grid' }, ...list.map((l) => loanCard(l, side)));

  $(`${side}-count`).textContent = active.length || '';
  box.replaceChildren(active.length
    ? grid(active)
    : el('p', { className: 'empty', textContent: emptyText }));
  if (returned.length) {
    box.append(el('details', { open: wasOpen },
      el('summary', { textContent: `Ya devuelto (${returned.length})` }), grid(returned)));
  }
}

function loanCard(loan, side) {
  const picture = el('div', { className: 'picture' }, loan.photoUrl
    ? el('img', { src: loan.photoUrl, alt: `Foto de ${loan.item}`, loading: 'lazy' })
    : 'Sin foto');
  const info = el('div', { className: 'info' },
    el('h3', { textContent: loan.item }),
    el('p', { textContent: side === 'lent' ? `A ${loan.borrower.name}` : `De ${loan.owner.name}` }),
    el('p', {
      className: 'when',
      textContent: loan.returnedAt
        ? `Devuelto el ${showDate(loan.returnedAt)}`
        : `Desde el ${showDate(loan.lentAt)}`,
    }));
  if (loan.notes) info.append(el('p', { className: 'notes', textContent: loan.notes }));

  // Quien lo prestó es quien confirma la devolución.
  if (side === 'lent') {
    info.append(el('div', { className: 'buttons' },
      el('button', {
        textContent: loan.returnedAt ? 'No está devuelto' : 'Me lo ha devuelto',
        onclick: (e) => act(e.target, () => run(db.from('loans')
          .update({ returned_at: loan.returnedAt ? null : today() }).eq('id', loan.id))),
      }),
      el('button', {
        className: 'delete',
        textContent: 'Borrar',
        onclick: (e) => {
          if (confirm(`¿Borrar «${loan.item}»? No se puede deshacer.`)) act(e.target, () => deleteLoan(loan));
        },
      })));
  }
  return el('article', { className: 'loan' }, picture, info);
}

async function act(button, action) {
  button.disabled = true;
  try {
    await action();
    await render();
  } catch (err) {
    $('home-error').textContent = err.message;
    button.disabled = false;
  }
}

/* Contraseña del grupo */
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const error = form.querySelector('.error');
  const button = form.querySelector('button');
  error.textContent = '';
  button.disabled = true;
  try {
    await run(db.auth.signInWithPassword({ email: GROUP_EMAIL, password: form.elements.password.value }));
    form.reset();
    await render();
  } catch (err) {
    error.textContent = err.message;
  } finally {
    button.disabled = false;
  }
});
$('logout').addEventListener('click', async () => {
  await db.auth.signOut({ scope: 'local' });
  render();
});
$('retry').addEventListener('click', render);

/* Alta de persona */
$('person-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const error = form.querySelector('.error');
  error.textContent = '';
  try {
    const person = await run(db.from('people')
      .insert({ name: form.elements.name.value.trim() }).select('id').single());
    form.reset();
    location.hash = `#/${person.id}`;
  } catch (err) {
    error.textContent = err.message;
  }
});

/* Alta de préstamo */
const dialog = $('loan-dialog');
const loanForm = $('loan-form');
const loanError = loanForm.querySelector('.error');

function setPhoto(blob) {
  const preview = $('preview');
  if (preview.src) URL.revokeObjectURL(preview.src);
  photo = blob;
  preview.hidden = !blob;
  if (blob) preview.src = URL.createObjectURL(blob);
  else preview.removeAttribute('src');
  $('photo-hint').textContent = 'Añadir foto';
}

// Reduce la foto antes de enviarla: las del móvil pesan varios megas.
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, PHOTO_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = el('canvas', {
    width: Math.max(1, Math.round(bitmap.width * scale)),
    height: Math.max(1, Math.round(bitmap.height * scale)),
  });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // el JPEG no tiene transparencia
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.82));
  if (!blob) throw new Error('No se pudo convertir la foto');
  return blob;
}

$('photo').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const job = ++photoJob;
  loanError.textContent = '';
  setPhoto(null);
  $('photo-hint').textContent = 'Preparando foto…';
  $('save').disabled = true;
  try {
    const result = await shrink(file);
    if (job === photoJob) setPhoto(result);
  } catch {
    if (job !== photoJob) return;
    setPhoto(null);
    e.target.value = '';
    loanError.textContent = 'El navegador no puede abrir esa imagen. Prueba con un JPG o PNG.';
  } finally {
    if (job === photoJob) $('save').disabled = false;
  }
});

$('add').addEventListener('click', async () => {
  photoJob++;
  loanForm.reset();
  loanError.textContent = '';
  $('save').disabled = false;
  setPhoto(null);
  loanForm.elements.lentAt.value = today();
  const select = loanForm.elements.borrowerName;
  const placeholder = (text) => select.replaceChildren(el('option', { value: '', textContent: text }));
  const job = ++peopleJob;
  placeholder('Cargando…');
  select.disabled = true;
  dialog.showModal();
  try {
    const others = (await getPeople()).filter((p) => p.id !== me?.id);
    if (job !== peopleJob) return;
    placeholder(others.length ? 'Elige a una persona' : 'Todavía no hay nadie más');
    select.append(...others.map((p) => el('option', { value: p.name, textContent: p.name })));
    select.disabled = false;
  } catch (err) {
    if (job !== peopleJob) return;
    placeholder('No se ha podido cargar la lista');
    loanError.textContent = err.message;
  }
});
$('cancel').addEventListener('click', () => dialog.close());

loanForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loanError.textContent = '';
  $('save').disabled = true;
  try {
    await addLoan(Object.fromEntries(new FormData(loanForm)));
    dialog.close();
    await render();
  } catch (err) {
    loanError.textContent = err.message;
  } finally {
    $('save').disabled = false;
  }
});

window.addEventListener('hashchange', () => {
  if (dialog.open) dialog.close();
  render();
});
render();
