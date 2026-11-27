const t = (zh, en) => I18n.language === 'en' ? en : zh;
const formats = ['JPG', 'JPEG', 'PNG', 'WEBP'];
const defaultSize = () => ({ width: 1280, height: 720, format: 'jpeg', fit: 'cover' });

export function canProcessImages(ids) {
  return Boolean(window.kokImageProjects && Kok.enabled('photo') && Kok.enabled('editing') && !state.isPrivate
    && ids?.length && ids.every(id => { const item = byId(id); return item?.kind === 'photo' && formats.includes(item.ext); }));
}

function numberInput(label, name, value, min, max, step = '1') {
  return `<label>${label}<input type="number" name="${name}" value="${Number(value)}" min="${min}" max="${max}" step="${step}" required></label>`;
}

function sizeFields(output, index) {
  const caption = output.caption || { text: '', x: 8, y: 12, size: 7, color: '#ffffff' };
  const option = (key, label, current) => `<option value="${key}" ${current === key ? 'selected' : ''}>${label}</option>`;
  return `<fieldset class="image-size-row" data-image-size="${index}">
    <legend>${t('尺寸', 'Size')} ${index + 1}</legend>
    <div class="image-field-grid">
      ${numberInput(t('宽度（px）', 'Width (px)'), 'width' + index, output.width, 64, 4096)}
      ${numberInput(t('高度（px）', 'Height (px)'), 'height' + index, output.height, 64, 4096)}
      <label>${t('格式', 'Format')}<select name="format${index}">${['jpeg', 'png', 'webp'].map(key => option(key, key.toUpperCase(), output.format)).join('')}</select></label>
      <label>${t('尺寸适配', 'Sizing')}<select name="fit${index}">${option('cover', t('居中裁切', 'Center crop'), output.fit)}${option('contain', t('完整保留', 'Fit image'), output.fit)}</select></label>
    </div>
    <details ${output.caption?.text ? 'open' : ''}><summary>${t('海报标题', 'Poster title')}</summary>
      <label>${t('标题文字', 'Title text')}<input maxlength="140" name="caption${index}" value="${esc(caption.text)}"></label>
      <div class="image-field-grid">
        ${numberInput(t('横向位置（%）', 'Horizontal (%)'), 'titleX' + index, caption.x, 0, 95, 'any')}
        ${numberInput(t('纵向位置（%）', 'Vertical (%)'), 'titleY' + index, caption.y, 0, 95, 'any')}
        ${numberInput(t('字号（%）', 'Text size (%)'), 'titleSize' + index, caption.size, 2, 20, 'any')}
        <label>${t('颜色', 'Color')}<input type="color" name="titleColor${index}" value="${esc(caption.color)}"></label>
      </div>
    </details>
    ${index ? `<button type="button" class="text-button" data-image-remove="${index}">${t('移除此尺寸', 'Remove size')}</button>` : ''}
  </fieldset>`;
}

export async function openImageProjects(ids, { project = null, output = 1 } = {}) {
  if (!canProcessImages(ids)) return;
  if (ids.length > 12) throw Error(t('请选择 1 至 12 张图片。', 'Select 1–12 images.'));
  const initial = ids.map(id => ({ id, name: byId(id).name }));
  let sources = project?.sources || initial, projectId = project?.id || '', busy = false, dirty = !projectId;
  const projects = await native('imageProjects');
  showSmall(`<form class="image-project-form" data-image-project-form>
    <h2>${t('图片批处理', 'Batch images')}</h2>
    <div class="image-project-body">
      <section class="image-project-parameters">
        <label>${t('打开已保存的工程', 'Open a saved project')}<select name="saved"></select></label>
        <label>${t('工程名称', 'Project name')}<input name="name" required maxlength="80"></label>
        <div class="image-field-grid">
          <label>${t('旋转', 'Rotation')}<select name="rotation">${[0, 90, 180, 270].map(value => `<option value="${value}">${value}°</option>`).join('')}</select></label>
          ${numberInput(t('亮度（%）', 'Brightness (%)'), 'brightness', 100, 25, 200)}
          ${numberInput(t('饱和度（%）', 'Saturation (%)'), 'saturation', 100, 0, 200)}
        </div>
        <details><summary>${t('裁剪区域（旋转后）', 'Crop area after rotation')}</summary><div class="image-field-grid">
          ${numberInput(t('左侧（%）', 'Left (%)'), 'left', 0, 0, 99)}
          ${numberInput(t('顶部（%）', 'Top (%)'), 'top', 0, 0, 99)}
          ${numberInput(t('宽度（%）', 'Width (%)'), 'cropWidth', 100, 1, 100)}
          ${numberInput(t('高度（%）', 'Height (%)'), 'cropHeight', 100, 1, 100)}
        </div></details>
        <div data-image-sizes></div>
        <button type="button" class="text-button" data-image-add>${t('添加输出尺寸', 'Add output size')}</button>
      </section>
      <section class="image-project-preview">
        <div class="image-field-grid">
          <label>${t('预览图片', 'Preview image')}<select name="source"></select></label>
          <label>${t('预览尺寸', 'Preview size')}<select name="size"></select></label>
        </div>
        <div class="image-preview-canvas"><img alt="${t('导出图片预览', 'Export preview')}" data-image-preview hidden></div>
        <p role="status" data-image-status></p>
        <div class="document-form-actions">
          <button type="submit" class="button secondary" data-image-run="imagePreview">${t('预览', 'Preview')}</button>
          <button type="submit" class="button secondary" data-image-run="imageProjectSave">${t('保存工程', 'Save project')}</button>
          <button type="submit" class="button secondary" data-image-run="size">${t('导出所选尺寸', 'Export selected size')}</button>
          <button type="submit" class="button primary" data-image-run="imageExport">${t('批量导出', 'Export batch')}</button>
        </div>
        ${isSmartMode() && Kok.enabled('agent') ? `<button type="button" class="text-button" data-image-agent disabled>${t('让 Agent 改标题', 'Edit title with Agent')}</button>` : ''}
      </section>
    </div>
  </form>`);
  const dialog = $('#small-dialog'), form = dialog.querySelector('[data-image-project-form]');
  dialog.classList.add('image-project-dialog');
  dialog.addEventListener('close', () => dialog.classList.remove('image-project-dialog'), { once: true });
  const elements = form.elements, picture = form.querySelector('[data-image-preview]'), status = form.querySelector('[data-image-status]');
  const sizes = form.querySelector('[data-image-sizes]');
  const agentButton = form.querySelector('[data-image-agent]');
  const write = (element, value) => { element.value = String(value); };
  function syncAgent() {
    if (!agentButton) return;
    agentButton.disabled = busy || dirty || !projectId;
    agentButton.title = dirty || !projectId ? t('先保存工程', 'Save the project first') : '';
  }

  function chooseProjects() {
    elements.saved.innerHTML = `<option value="">${t('本次选中的图片', 'Current selection')}</option>`
      + projects.map(project => `<option value="${esc(project.id)}">${esc(project.name)} · ${esc(new Date(project.created).toLocaleString())}</option>`).join('');
    elements.saved.value = projectId;
  }

  function editSizes(outputs) {
    sizes.innerHTML = outputs.map(sizeFields).join('');
    form.querySelector('[data-image-add]').disabled = outputs.length === 3;
    elements.size.innerHTML = outputs.map((output, index) => `<option value="${index}">${Number(output.width)} × ${Number(output.height)}</option>`).join('');
  }

  function applyRecipe(recipe) {
    write(elements.name, recipe.name);
    for (const key of ['rotation', 'brightness', 'saturation']) write(elements[key], recipe[key]);
    const crop = recipe.crop || { left: 0, top: 0, width: 100, height: 100 };
    write(elements.left, crop.left); write(elements.top, crop.top);
    write(elements.cropWidth, crop.width); write(elements.cropHeight, crop.height);
    elements.source.innerHTML = sources.map(source => `<option value="${esc(source.id)}">${esc(source.name)}</option>`).join('');
    editSizes(recipe.outputs);
    picture.hidden = true;
    status.textContent = '';
  }

  function draft() {
    const data = new FormData(form);
    const n = name => Number(data.get(name));
    const outputs = Array.from(sizes.children, (_, index) => ({ width: n('width' + index), height: n('height' + index),
      format: data.get('format' + index), fit: data.get('fit' + index), caption: { text: data.get('caption' + index),
        x: n('titleX' + index), y: n('titleY' + index), size: n('titleSize' + index), color: data.get('titleColor' + index) } }));
    return { name: data.get('name'), rotation: n('rotation'), brightness: n('brightness'), saturation: n('saturation'),
      crop: { left: n('left'), top: n('top'), width: n('cropWidth'), height: n('cropHeight') }, outputs };
  }

  const defaultRecipe = () => ({ name: initial.length === 1 ? initial[0].name.slice(0, 80) : t('图片批处理', 'Batch images'),
    rotation: 0, brightness: 100, saturation: 100, outputs: [defaultSize()] });
  chooseProjects();
  applyRecipe(project?.recipe || defaultRecipe());
  if (project) elements.size.value = String(Math.min(Math.max(0, output - 1), project.recipe.outputs.length - 1));
  syncAgent();
  elements.saved.onchange = async () => {
    if (busy) return;
    const selected = elements.saved.value;
    try {
      const project = selected ? await native('imageProjectRead', { id: selected }) : null;
      if (selected !== elements.saved.value) return;
      projectId = project?.id || '';
      sources = project?.sources || initial;
      applyRecipe(project?.recipe || defaultRecipe());
      dirty = !projectId;
      syncAgent();
    } catch (error) {
      if (selected !== elements.saved.value) return;
      elements.saved.value = projectId;
      status.textContent = I18n.text(error.message);
    }
  };
  form.addEventListener('input', event => {
    picture.hidden = true;
    if (event.target !== elements.saved && event.target.closest('.image-project-parameters')) {
      dirty = true;
      syncAgent();
    }
    const row = event.target.closest('[data-image-size]');
    if (row) {
      const index = Number(row.dataset.imageSize);
      elements.size.options[index].textContent = elements['width' + index].value + ' × ' + elements['height' + index].value;
    }
  });
  form.addEventListener('click', event => {
    if (busy) return;
    const button = event.target.closest('[data-image-add],[data-image-remove]');
    if (!button) return;
    const outputs = draft().outputs;
    if (button.hasAttribute('data-image-add')) outputs.push(defaultSize());
    else outputs.splice(Number(button.dataset.imageRemove), 1);
    editSizes(outputs);
    picture.hidden = true;
    dirty = true;
    syncAgent();
  });
  if (agentButton) agentButton.onclick = async () => {
    try {
      const { AgentUi } = await import('./agent-runtime.mjs');
      if (!AgentUi.available()) throw Error(t('请在设置中配置 Agent。', 'Configure Agent in settings.'));
      if (AgentUi.state.job) throw Error(t('请先结束当前 Agent 任务。', 'Finish the current Agent task first.'));
      const output = Number(elements.size.value) + 1;
      const dimensions = elements.size.selectedOptions[0].textContent;
      const prompt = t(`请修改尺寸 ${output}（${dimensions} px）的海报标题。`,
        `Edit the poster title for size ${output} (${dimensions} px).`);
      await closeSmall();
      AgentUi.open({ ids: sources.map(source => source.id), prompt, replaceContext: true,
        imageProject: { id: projectId, name: elements.name.value } });
    } catch (error) { fail(error); }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const operation = event.submitter?.dataset.imageRun || 'imagePreview';
    const index = Number(elements.size.value);
    const args = { ids: operation === 'imagePreview' ? [elements.source.value] : sources.map(source => source.id),
      projectId, recipe: draft(), index: ['imagePreview', 'size'].includes(operation) ? index : undefined };
    busy = true;
    syncAgent();
    form.querySelector('.image-project-parameters').inert = true;
    elements.saved.disabled = true;
    elements.source.disabled = elements.size.disabled = true;
    for (const button of form.querySelectorAll('[data-image-run]')) button.disabled = true;
    status.textContent = t('正在处理…', 'Processing…');
    try {
      const result = await native(operation === 'size' ? 'imageExport' : operation, args);
      if (operation === 'imagePreview') {
        picture.src = result.data;
        picture.hidden = false;
        status.textContent = `${result.width} × ${result.height} px`;
      } else if (operation === 'imageProjectSave') {
        projectId = result.id;
        dirty = false;
        projects.unshift({ id: projectId, name: result.recipe.name, created: result.created });
        chooseProjects();
        status.textContent = t('工程已保存。', 'Project saved.');
      } else {
        status.textContent = result.cancelled ? t('已取消导出。', 'Export canceled.')
          : t(`已导出 ${result.files.length} 张图片到 `, `Exported ${result.files.length} images to `) + result.directory;
      }
    } catch (error) {
      status.textContent = I18n.text(error.message);
    } finally {
      busy = false;
      syncAgent();
      form.querySelector('.image-project-parameters').inert = false;
      elements.saved.disabled = false;
      elements.source.disabled = elements.size.disabled = false;
      for (const button of form.querySelectorAll('[data-image-run]')) button.disabled = false;
    }
  };
}

export async function openSavedImageProject(id, output) {
  const project = await native('imageProjectRead', { id });
  const ids = project.sources.map(source => source.id);
  if (!canProcessImages(ids)) throw Error(t('图片工程的素材或模块不可用。', 'The image project sources or module are unavailable.'));
  return openImageProjects(ids, { project, output });
}

export async function previewAgentCaption(message) {
  const { before, after, width, height } = await native('imageCaptionPreview', {
    id: message.imageProject.id, signature: message.imageProject.signature,
    output: message.args.output, caption: message.args.caption
  });
  showSmall(`<section data-image-caption-comparison>
    <h2>${t('海报标题预览', 'Preview poster title')}</h2>
    <p data-user-content>${t('尺寸', 'Size')} ${Number(message.args.output)} · ${Number(width)} × ${Number(height)} px</p>
    <div class="image-caption-comparison">
      <figure><figcaption>${t('修改前', 'Before')}</figcaption><img src="${esc(before)}" alt="${t('修改前的海报', 'Poster before the change')}"></figure>
      <figure><figcaption>${t('修改后', 'After')}</figcaption><img src="${esc(after)}" alt="${t('修改后的海报', 'Poster after the change')}"></figure>
    </div>
  </section>`);
  const dialog = $('#small-dialog');
  dialog.classList.add('image-project-dialog');
  dialog.addEventListener('close', () => dialog.classList.remove('image-project-dialog'), { once: true });
}
