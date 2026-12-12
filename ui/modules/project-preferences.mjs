const t = value => I18n.text(value);

export function personalDeliveryPreference() {
  const preference = state.settings.projectDeliveryPreference;
  return typeof preference === 'string' ? preference.trim() : '';
}

export function addDeliveryPreferenceSetting(anchor, available) {
  if (!anchor || !available() || !Kok.enabled('workspace') || $('[data-delivery-preference]')) return;
  anchor.insertAdjacentHTML('beforebegin', `<div class="setting-row smart-settings-row" data-delivery-preference>
    <div>${t('个人交付偏好')}<small>${t('项目可以继承常用的措辞、版式和交付格式。')}</small></div>
    <button class="button secondary" type="button">${t(personalDeliveryPreference() ? '编辑偏好' : '设置偏好')}</button>
  </div>`);
  $('[data-delivery-preference] button').onclick = () => editDeliveryPreference(available);
}

function editDeliveryPreference(available) {
  if (!available() || !Kok.enabled('workspace')) return;
  const current = personalDeliveryPreference();
  showSmall(`<h2>${t('个人交付偏好')}</h2><form class="sheet-link-form" data-delivery-preference-form>
    <label>${t('常用约定')}<textarea name="preference" rows="4" maxlength="1000" aria-describedby="delivery-preference-hint">${esc(current)}</textarea></label>
    <p id="delivery-preference-hint" class="dialog-description">${t('新项目任务会参考这项偏好。填写了项目约定时，项目约定优先。')}</p>
    <p role="alert" class="project-report-error"></p>
    <div class="document-form-actions">
      <button type="button" class="text-button" data-preference-back>${t('返回')}</button>
      ${current ? `<button type="button" class="text-button" data-preference-clear>${t('清除偏好')}</button>` : ''}
      <button type="submit" class="button primary">${t('保存')}</button>
    </div></form>`);
  I18n.localize($('#small-dialog'));
  const form = $('[data-delivery-preference-form]');
  const buttons = [...form.querySelectorAll('button')];
  const input = form.elements.preference;
  const message = form.querySelector('[role=alert]');
  input.focus();
  const save = async value => {
    if (!available() || !Kok.enabled('workspace') || input.disabled) return;
    input.disabled = true;
    buttons.forEach(button => { button.disabled = true; });
    try {
      await setting({ projectDeliveryPreference: value.trim() });
      if (form.isConnected) await settings();
      toast(t('个人交付偏好已更新。'));
    } catch (error) {
      message.textContent = t(error.message);
      input.disabled = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  };
  form.onsubmit = event => { event.preventDefault(); void save(input.value); };
  form.querySelector('[data-preference-back]').onclick = () => settings().catch(fail);
  const clear = form.querySelector('[data-preference-clear]');
  if (clear) clear.onclick = () => save('');
}
