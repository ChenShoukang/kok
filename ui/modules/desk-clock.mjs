export function openClock() {
  if (document.querySelector('#desk-clock')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'desk-clock';
  dialog.setAttribute('aria-label', I18n.text('休息屏'));
  dialog.innerHTML = `
    <button type="button" aria-label="${I18n.text('关闭')}">${svg('close')}</button>
    <time></time><div class="clock-date"></div>`;
  const time = dialog.querySelector('time');
  const date = dialog.querySelector('.clock-date');
  const format = new Intl.DateTimeFormat(I18n.language === 'en' ? 'en-US' : 'zh-CN',
    { month: 'long', day: 'numeric', weekday: 'long' });
  let tick;
  function update() {
    const now = new Date();
    time.dateTime = time.textContent = now.toTimeString().slice(0, 5);
    date.textContent = format.format(now);
    tick = setTimeout(update, 60000 - now.getTime() % 60000);
  }
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.addEventListener('keydown', event => event.stopPropagation());
  dialog.addEventListener('close', () => {
    clearTimeout(tick);
    dialog.remove();
  }, {once:true});
  document.body.append(dialog);
  dialog.showModal();
  update();
}
