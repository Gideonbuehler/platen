const $ = (id) => document.getElementById(id);
const lost = location.hash === '#lost';

window.app.state().then(({ server }) => {
  if (server) $('address').value = server;
  if (!lost) return;
  $('title').textContent = 'Can’t reach your server';
  $('lead').textContent = 'Folder backup carries on by itself when it is back. If its address has changed, enter the new one.';
  $('retry').hidden = false;
  setInterval(() => document.activeElement !== $('address') && window.app.retry(), 20_000);
});
$('retry').onclick = () => window.app.retry();
$('form').onsubmit = async (event) => {
  event.preventDefault();
  $('connect').disabled = true;
  $('error').textContent = '';
  $('error').textContent = (await window.app.connect($('address').value)) ?? '';
  $('connect').disabled = false;
};
