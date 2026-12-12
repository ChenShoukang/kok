import { inspectPageTables } from './table-capture.mjs';

const t = (zh, en) => navigator.language.startsWith('zh') ? zh : en;
const start = document.querySelector('[data-table-start]');
const panel = document.querySelector('[data-table-capture]');
const back = panel.querySelector('[data-table-back]');
const picker = panel.querySelector('select');
const preview = panel.querySelector('[data-table-preview]');
const description = panel.querySelector('[data-table-summary]');
const save = panel.querySelector('[data-table-save]');
const status = document.querySelector('#status');

start.textContent = t('导入网页表格', 'Import a web table');
document.documentElement.lang = t('zh-CN', 'en');
panel.querySelector('h2').textContent = t('网页表格', 'Web table');
back.textContent = t('返回', 'Back');
panel.querySelector('label span').textContent = t('选一张表', 'Select a table');
save.textContent = t('确认保存到 kok', 'Save to kok');

let tabId;
let catalog;
let snapshot;

const name = (caption, index) => caption || t('表格 ', 'Table ') + (index + 1);
const errorText = {
  page: t('请先打开普通网页。', 'Open a regular web page first.'),
  missing: t('这张表已变化，请重新选择。', 'The table changed. Select it again.'),
  empty: t('表格中没有可保存的文字。', 'The table has no text to save.'),
  size: t('表格超出 500 行、64 列或文字上限。', 'The table exceeds 500 rows, 64 columns, or the text limit.'),
  layout: t('该表合并单元格的位置重叠。', 'The table has overlapping merged cells.')
};

async function inspect(index = null) {
  const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func: inspectPageTables, args: [index] });
  if (!injection?.result) throw Error(errorText.page);
  if (injection.result.error) throw Error(errorText[injection.result.error] || errorText.page);
  return injection.result;
}

function showPreview(rows) {
  const table = document.createElement('table');
  const body = table.createTBody();
  for (const [index, values] of rows.slice(0, 8).entries()) {
    const row = body.insertRow();
    for (const value of values) {
      const cell = document.createElement(index === 0 ? 'th' : 'td');
      if (index === 0) cell.scope = 'col';
      cell.textContent = value;
      row.append(cell);
    }
  }
  preview.replaceChildren(table);
}

async function readSelection() {
  snapshot = null;
  preview.replaceChildren();
  description.textContent = '';
  save.disabled = true;
  const index = picker.value === '' ? null : Number(picker.value);
  if (index === null) return;
  picker.disabled = start.disabled = back.disabled = true;
  try {
    const result = await inspect(index);
    if (result.url !== catalog.url) throw Error(errorText.missing);
    const title = [result.pageTitle, name(result.caption, index)].filter(Boolean).join(' · ');
    snapshot = { title, url: result.url, table: result.rows };
    showPreview(result.rows);
    description.textContent = t(`${result.rows.length} 行 × ${result.rows[0].length} 列 · 预览前 ${Math.min(8, result.rows.length)} 行`,
      `${result.rows.length} rows × ${result.rows[0].length} columns · Preview of the first ${Math.min(8, result.rows.length)} rows`);
    status.textContent = result.url;
    save.disabled = false;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    picker.disabled = start.disabled = back.disabled = false;
  }
}

start.onclick = async () => {
  start.disabled = true;
  panel.hidden = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!Number.isInteger(tab?.id) || !/^https?:/.test(tab.url || '')) throw Error(errorText.page);
    tabId = tab.id;
    catalog = await inspect();
    if (!catalog.labels.length) throw Error(t('页面上没有可导入的表格。', 'There are no tables to import on this page.'));
    const choices = catalog.labels.map((caption, index) => new Option(name(caption, index), String(index)));
    if (choices.length > 1) choices.unshift(new Option(t('选择表格', 'Choose a table'), ''));
    picker.replaceChildren(...choices);
    panel.hidden = false;
    status.textContent = '';
    await readSelection();
    picker.focus();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    start.disabled = false;
  }
};

picker.onchange = readSelection;
back.onclick = () => {
  panel.hidden = true;
  snapshot = null;
  status.textContent = '';
  start.focus();
};
save.onclick = async () => {
  if (!snapshot) return;
  back.disabled = picker.disabled = save.disabled = true;
  status.textContent = t('正在保存表格…', 'Saving the table…');
  try {
    const result = await chrome.runtime.sendMessage({ type: 'captureTable', capture: snapshot });
    if (!result?.ok) throw Error(result?.error || t('保存失败。', 'The table could not be saved.'));
    status.textContent = t('已保存到 kok：', 'Saved to kok: ') + result.name + '.xlsx';
    snapshot = null;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    back.disabled = picker.disabled = false;
    save.disabled = !snapshot;
  }
};
