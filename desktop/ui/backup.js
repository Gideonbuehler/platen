const $ = (id) => document.getElementById(id);
const count = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
let paused = false;

function words({ status, folders, signedIn }) {
  const { state, done, total, current, problem, lastFinished } = status;
  if (!signedIn) return ['Not signed in', 'Sign in to Platen in its main window, and backup starts by itself.'];
  if (folders.length === 0) return ['Nothing to back up yet', 'Add a folder to begin.'];
  switch (state) {
    case 'looking': return ['Looking for new photos…', ''];
    case 'uploading': return [`${done.toLocaleString()} of ${total.toLocaleString()} done`, current ? current.name : 'Checking what Platen already has…'];
    case 'waiting': return ['Waiting for the server', `${done.toLocaleString()} of ${total.toLocaleString()} done. The rest follows when it is back.`];
    case 'paused': return ['Paused', 'New photos wait until you resume.'];
    case 'stuck': return ['Backup has stopped', problem];
    default: return ['Everything is backed up', lastFinished ? `Last checked ${new Date(lastFinished).toLocaleTimeString([], { timeStyle: 'short' })}` : ''];
  }
}

/** Text only, never HTML: file names can hold anything. */
const item = (text) => Object.assign(document.createElement('li'), { textContent: text });

async function draw() {
  const state = await window.app.state();
  const { status, folders, signedIn, server, startup, canStartup } = state;
  paused = state.paused;
  const [title, detail] = words(state);
  $('state').textContent = title;
  $('detail').textContent = detail;
  const running = signedIn && (status.state === 'uploading' || status.state === 'waiting');
  $('bar').hidden = !running;
  $('bar').firstElementChild.style.width = `${status.total ? ((status.done + status.failedCount + (status.current?.progress ?? 0)) / status.total) * 100 : 0}%`;
  $('sign-in').hidden = signedIn;
  $('pause').hidden = !signedIn || folders.length === 0;
  $('pause').textContent = paused ? 'Resume' : 'Pause';
  $('look').hidden = !signedIn || !['idle', 'stuck'].includes(status.state) || folders.length === 0;

  $('failed').hidden = status.failedCount === 0;
  $('failed-title').textContent = `${count(status.failedCount, 'file', 'files')} could not be sent. They are tried again at the next check.`;
  $('failed-list').replaceChildren(...status.failed.map(({ path, error }) => item(`${path}: ${error}`)));

  $('none').hidden = folders.length > 0;
  $('folders').replaceChildren(
    ...folders.map((path) => {
      const row = document.createElement('li');
      row.className = 'row';
      const name = document.createElement('span');
      name.className = 'grow path';
      name.title = path;
      name.textContent = status.unreadable.includes(path) ? `${path} (not there right now)` : path;
      const remove = document.createElement('button');
      remove.className = 'link';
      remove.textContent = 'Stop backing up';
      remove.setAttribute('aria-label', `Stop backing up ${path}`);
      remove.onclick = () => window.app.removeFolder(path).then(draw);
      row.append(name, remove);
      return row;
    }),
  );
  $('startup-row').hidden = !canStartup;
  $('startup').checked = startup;
  $('server').textContent = server ?? 'No server yet';
  $('version').textContent = state.update ? `Version ${state.update} is ready` : `Version ${state.version}`;
  $('update').hidden = !state.update;
}

$('add').onclick = () => window.app.addFolder().then(draw);
$('pause').onclick = () => window.app.setPaused(!paused).then(draw);
$('look').onclick = () => window.app.lookNow().then(draw);
$('sign-in').onclick = () => window.app.openPlaten();
$('update').onclick = () => window.app.update();
$('change').onclick = () => window.app.changeServer();
$('startup').onchange = (event) => window.app.setStartup(event.target.checked).then(draw);
window.app.onChange(draw);
void draw();
