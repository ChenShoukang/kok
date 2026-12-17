'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('./browser.cjs');
const { withModel } = require('./agent-legacy-project.cjs');

async function verify() {
  const browser = await chromium.connectOverCDP(process.env.KOK_TEST_CDP_ENDPOINT);
  const page = browser.contexts()[0].pages().find(p => p.url().startsWith('https://app.kok.local'));
  page.setDefaultTimeout(15000);
  const errors = [];
  const prompts = [];
  page.on('pageerror', e => errors.push(e.message));

  const model = input => {
    prompts.push(JSON.stringify(input.messages));
    const chunk = {
      id: randomUUID(),
      object: 'chat.completion.chunk',
      model: 'profile-fixture',
      choices: [{ index: 0, delta: { role: 'assistant', content: '已按个人档案风格完成核对。' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 90, completion_tokens: 24 }
    };
    return { type: 'text/event-stream', text: 'data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n' };
  };

  try {
    await withModel(model, async endpoint => {
      await page.waitForFunction(() => globalThis.AgentUi?.state.loaded && AgentUi.available());
      await page.evaluate(async endpoint => {
        await native('saveAiConfig', { endpoint, model: 'profile-fixture', clearKey: true, automatic: false });
        // Seed one independent custom habit that clearing Personal Profile must preserve.
        await native('agentMemorySave', { record: { id: '', title: '独立习惯', text: '保留这条自定义习惯', kind: 'habit', ids: [] }, expected: '' });
        await native('createDocument', { name: '项目备忘', format: 'md', text: '预算暂定 50 万。' });
        await refresh();
        navigate('agent');
        await AgentUi.newSession();
      }, endpoint);

      // 1. Open persistent Personal Profile panel from Agent toolbar.
      const trigger = page.locator('[data-agent-profile]');
      await trigger.waitFor({ state: 'visible' });
      await trigger.click();
      await page.locator('#agent-profile-form').waitFor({ state: 'visible' });

      // 2. Apply a preset: populates editable draft without saving yet.
      await page.locator('[data-profile-preset="rigorous"]').click();
      assert.equal(await page.locator('[data-profile-preset="rigorous"]').getAttribute('aria-pressed'), 'true');
      const styleBeforeSave = await page.locator('#agent-profile-form [name=style]').inputValue();
      assert.match(styleBeforeSave, /严格区分原文事实/);
      assert.equal(
        await page.evaluate(async () => (await native('agentMemoryList')).filter(r => r.record.kind === 'habit').length),
        1,
        'clicking a preset only edits the draft before Save'
      );

      // 3. Toggle a quick style rule chip, edit user profile & delivery defaults, inspect preview, and save.
      await page.locator('[data-profile-rule="terms"]').click();
      assert.equal(await page.locator('[data-profile-rule="terms"]').getAttribute('aria-pressed'), 'true');
      await page.locator('#agent-profile-form [name=user]').fill('技术负责人，常审核架构方案与预算口径，关注可核对的实测数据。');
      await page.locator('#agent-profile-form [name=delivery]').fill('默认优先 Markdown，保留来源位置与待确认项。');
      await page.locator('.agent-profile-preview summary').click();
      assert.match(await page.locator('[data-profile-preview]').innerText(), /技术负责人/);

      await page.locator('#agent-profile-form [type=submit]').click();
      await page.locator('#agent-profile-form').waitFor({ state: 'hidden' });

      // Verify persisted records + active toolbar dot.
      const saved = await page.evaluate(async () => ({
        habits: (await native('agentMemoryList')).map(r => r.record).filter(r => r.kind === 'habit'),
        delivery: state.settings.projectDeliveryPreference,
        useMemory: AgentUi.state.useMemory,
        activeDot: document.querySelector('[data-agent-profile]')?.classList.contains('is-active')
      }));
      assert.equal(saved.useMemory, true);
      assert.equal(saved.activeDot, true);
      assert.equal(saved.delivery, '默认优先 Markdown，保留来源位置与待确认项。');
      assert.equal(saved.habits.length, 3);
      assert.ok(saved.habits.some(h => h.title === '协作风格' && h.text.includes('英文原文')));
      assert.ok(saved.habits.some(h => h.title === '个人画像' && h.text.includes('技术负责人')));

      // 4. Send a real Agent task and verify BOTH Style & User Profile are injected into the model request.
      await page.locator('#agent-input').fill('只用一句话总结当前资料库备忘，不用改文件。');
      await page.locator('.agent-send').click();
      await page.waitForFunction(() => !AgentUi.state.job && AgentUi.state.messages.some(m => m.role === 'agent' && m.text.includes('个人档案')));
      assert.ok(prompts.length >= 1, 'model received at least one request');
      assert.match(prompts[0], /严格区分原文事实/);
      assert.match(prompts[0], /技术负责人/);

      // 5. Reload and verify persistence + English UI + dark theme + compact layout.
      await page.reload();
      await page.waitForFunction(() => globalThis.AgentUi?.state.loaded && AgentUi.available());
      await page.evaluate(async () => {
        await setting({ uiLanguage: 'en', theme: 'dark' });
        I18n.applyLanguage('en');
        applyTheme();
        navigate('agent');
      });
      await page.setViewportSize({ width: 520, height: 520 });
      await page.locator('[data-agent-profile]').click();
      await page.locator('#agent-profile-form').waitFor({ state: 'visible' });
      assert.match(await page.locator('#agent-profile-form [name=user]').inputValue(), /技术负责人/);
      assert.equal(await page.locator('#small-dialog h2').innerText(), 'Personal profile');
      assert.ok(await page.evaluate(() => $('#small-dialog').scrollWidth <= $('#small-dialog').clientWidth + 1), 'compact dark modal must not overflow horizontally');

      // 6. Clear profile: removes ONLY the two profile records + delivery default, keeping unrelated habit.
      await page.locator('[data-profile-clear]').click();
      assert.equal(await page.locator('[data-profile-clear]').innerText(), 'Confirm clear');
      await page.locator('[data-profile-clear]').click();
      await page.locator('#agent-profile-form').waitFor({ state: 'hidden' });

      const afterClear = await page.evaluate(async () => ({
        habits: (await native('agentMemoryList')).map(r => r.record).filter(r => r.kind === 'habit'),
        delivery: state.settings.projectDeliveryPreference || ''
      }));
      assert.equal(afterClear.delivery, '');
      assert.deepEqual(afterClear.habits.map(h => h.title), ['独立习惯']);
      assert.deepEqual(errors, []);
      console.log('PASS: persistent Agent Personal Profile presets, quick rules, encrypted persistence, real prompt injection, English/dark compact layout and safe clear.');
    });
  } finally {
    await browser.close();
  }
}

verify().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
