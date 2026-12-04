import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const app = process.env.DEVNEYA_TEST_APP;
assert(app, 'Set DEVNEYA_TEST_APP to a patched staged installation');
const req=createRequire(join(app,'package.json'));
const root=mkdtempSync(join(tmpdir(),'devneya-patch-test-'));
const tui=join(app,'node_modules/@deepseek-harness-tui/dsh-tui');
process.env.DEVNEYA_TUI_HOME=join(root,'tui');
process.env.DSH_HOME=join(root,'data');
process.env.DSH_TUI_SESSION_ROOT=join(root,'data/sessions');
process.env.DEVNEYA_MANAGED_BUILD='1';
test.after(()=>rmSync(root,{recursive:true,force:true}));
test('Russian settings, picker labels, plurals and saved preference use the same locale', async t => {
  const { LANGS, LANGUAGE_NAMES, getLang, setLang, t: translate, tOr, uiLabel, i18nDict, writeLangPref, readLangPref } =
    await import(pathToFileURL(join(tui, 'lib/types/i18n.js')));
  const { SETTING_DEFINITIONS } = await import(pathToFileURL(join(tui, 'lib/types/settings/definitions.js')));
  const original = getLang();
  t.after(() => setLang(original));
  assert.deepEqual(SETTING_DEFINITIONS.lang.options.map(option => option.value), LANGS);
  assert.equal(LANGUAGE_NAMES.ru, 'Русский');
  const prefDir = join(root, 'language-test');
  assert.equal(writeLangPref('ru', prefDir), true);
  setLang(readLangPref(prefDir));
  assert.equal(uiLabel('Language'), 'Язык');
  assert.equal(translate('launchpad-action-settings'), 'Настройки');
  assert.equal(tOr('cmd-desc-lang', 'fallback'), 'Выбрать язык интерфейса');
  for (const [count, noun] of [[1, 'сеанс'], [2, 'сеанса'], [11, 'сеансов'], [21, 'сеанс']]) {
    assert.equal(translate('home-sessions-count', { n: count, count }), `${count} ${noun}`);
  }
  const placeholders = text => [...new Set(text.match(/{{\w+}}/g))].sort();
  for (const [key, { en, ru }] of Object.entries(i18nDict)) {
    if (!en || !ru) continue;
    const english = typeof en === 'string' ? en : en.other;
    for (const form of typeof ru === 'string' ? [ru] : Object.values(ru)) {
      assert.deepEqual(placeholders(form), placeholders(english), key);
    }
  }
  const fallback = Object.keys(i18nDict).find(key => !i18nDict[key].ru && typeof i18nDict[key].en === 'string');
  assert.equal(translate(fallback), i18nDict[fallback].en);
  setLang('zh');
  assert.equal(translate('launchpad-action-settings'), '设置');
  setLang('en');
  assert.equal(translate('launchpad-action-settings'), 'Settings');
});
test('window folds preserve the live buffer and whole graphemes through navigation and fast input', async t => {
  for (const [key, value] of Object.entries({ TERM: 'xterm-256color', DEVNEYA_REDUCED_MOTION: '0', DSH_TUI_ACCESSIBILITY: '0' })) {
    const saved = process.env[key];
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
    process.env[key] = value;
  }
  const { WindowTransition } = await import(pathToFileURL(join(app, 'window-transition.mjs')));
  const { CharPool, HyperlinkPool, StylePool, createScreen, setCellAt } =
    await import(pathToFileURL(join(tui, 'lib/types/ink/screen.js')));
  const styles = new StylePool(), chars = new CharPool(), links = new HyperlinkPool();
  function page(char) {
    const screen = createScreen(64, 18, styles, chars, links);
    for (let y = 0; y < screen.height; y++) {
      for (let x = 0; x < screen.width; x += 4) {
        setCellAt(screen, x, y, { char, width: 0, styleId: styles.none });
        setCellAt(screen, x + 1, y, { char: '界', width: 1, styleId: styles.withDim(styles.none) });
      }
    }
    return { screen };
  }
  const outgoing = page('e\u0301'), incoming = page('B');
  const liveCells = incoming.screen.cells.slice();
  const motion = new WindowTransition();
  const ink = { stylePool: styles, frontFrame: outgoing, options: { stdout: { isTTY: true } }, altScreenActive: true };
  const start = performance.now();
  try {
    motion.layers.page = 'project';
    assert.equal(motion.present(ink, outgoing, start), undefined);
    motion.layers.page = 'assistant';
    motion.present(ink, incoming, start);
    ink.frontFrame = incoming;
    for (const ms of [33, 75, 120, 209, 250, 350, 480]) {
      const { next } = motion.present(ink, incoming, start + ms);
      const { cells, width, height } = next.screen;
      assert.equal(next.scrollHint, null);
      assert.notEqual(next.screen, incoming.screen);
      const charId = chars.intern(ms < 210 ? 'B' : 'e\u0301');
      for (let i = 0; i < width * height; i++) {
        assert.notEqual(cells[i * 2], charId, 'only one window contributes glyphs in each phase');
        const tag = cells[i * 2 + 1] & 3;
        if (tag === 1) assert(i % width < width - 1 && (cells[i * 2 + 3] & 3) === 2);
        if (tag === 2) assert(i % width > 0 && (cells[i * 2 - 1] & 3) === 1);
      }
    }
    assert.deepEqual(incoming.screen.cells, liveCells);
    const visible = motion.animation.display;
    motion.layers.page = 'project';
    assert.equal(motion.present(ink, outgoing, start + 489).previous, visible);
    ink.renderNow = () => assert.equal(motion.present(ink, outgoing, start + 495).next.screen, outgoing.screen);
    assert(motion.finish(ink));
    assert.equal(motion.timer, undefined);
    ink.frontFrame = outgoing;
    assert.equal(motion.present(ink, incoming, start + 510), undefined, 'updates in the same view paint normally');
    motion.layers.detail = 'files';
    assert.notEqual(motion.present(ink, incoming, start + 520).next.screen, incoming.screen);
    process.env.DEVNEYA_REDUCED_MOTION = '1';
    motion.layers.detail = 'results';
    assert.equal(motion.present(ink, outgoing, start + 530).next.screen, outgoing.screen);
    assert.equal(motion.present(ink, incoming, start + 540), undefined);
  } finally { motion.reset(); }
});
test('managed storage uses owned TUI directory and real home remains intact', async()=>{
 const paths=await import(pathToFileURL(join(tui,'lib/types/utils/paths.js')));
 assert.equal(paths.DATA_DIR,process.env.DEVNEYA_TUI_HOME);assert.equal(paths.homeDir(),homedir());
 const logs=await import(pathToFileURL(join(tui,'lib/types/dsh-adapter/compat/sessionLog.js')));
 assert.deepEqual(logs.sessionsRoots(),[join(root,'data/sessions'),join(root,'tui/sessions')]);
});
test('managed update entry points reject before any fetch or runtime mutation',async()=>{
 const updates=await import(pathToFileURL(join(tui,'lib/types/update.js')));
 let requests=0;const old=globalThis.fetch;globalThis.fetch=()=>{requests++;throw Error('unexpected network');};
 try {
  assert.equal(await updates.checkForTuiUpdate(),undefined);
  for (const name of ['fetchGithubLatestRelease','downloadAndReplaceStandaloneBinary','resolveTuiUpdateTarget','updateTui','updateTuiAndRestart','cliUpdate']) await assert.rejects(async()=>updates[name](),{message:updates.DEVNEYA_UPDATE_MESSAGE});
  for (const name of ['ensureProfileAllowBuilds','ensureWorkspaceAllowBuilds','ensureProfileReleaseAgeExclude','ensureWorkspaceStoreDir','ensureProfileSharpPlatformFilter','removeStalePackageInstall','migrateGlobalLauncher']) assert.throws(()=>updates[name](),{message:updates.DEVNEYA_UPDATE_MESSAGE});
  assert.equal(requests,0);
 } finally { globalThis.fetch=old; }
});
test('managed distribution help describes embedded dependencies and whole releases',async()=>{
 const url=pathToFileURL(join(tui,'lib/types/tips.js'));
 const {TIPS}=await import(url);
 const selected=TIPS.filter(tip=>['cmd-update','pit-update','pit-version-skew','pit-drift','pit-pnpm','pit-safe-mode'].includes(tip.id));
 assert.equal(selected.length,6);assert(selected.every(tip=>!/(?:npm (?:install|i) -g|pnpm|dsh-tui safe|updates the TUI and restarts)/i.test(tip.en)));
 assert.match(selected.find(tip=>tip.id==='pit-pnpm').en,/embedded/);
 try{delete process.env.DEVNEYA_MANAGED_BUILD;url.search='upstream';const stock=await import(url);assert.match(stock.TIPS.find(tip=>tip.id==='pit-pnpm').en,/pnpm 10\+/);}
 finally{process.env.DEVNEYA_MANAGED_BUILD='1';}
});
test('Windows initial defaults are restricted and retain explicit choices',()=>{
 const text=readFileSync(join(tui,'cordis.patch.yml'),'utf8');
 const mode=text.match(/- id: sandbox-policy\n  config:\n    mode: !!js "([^\n]+)"/)[1];
 const approval=text.match(/- id: approval\n  config:\n    policy: !!js "([^\n]+)"/)[1];
 assert.equal(vm.runInNewContext(mode,{process:{platform:'win32',env:{}}}),'workspace-write');
 assert.equal(vm.runInNewContext(approval,{process:{platform:'win32',env:{}}}),'ask');
 assert.equal(vm.runInNewContext(mode,{process:{platform:'win32',env:{DSH_PERMISSION_MODE:'read-only'}}}),'read-only');
 assert.equal(vm.runInNewContext(approval,{process:{platform:'win32',env:{DSH_PERMISSION_MODE:'read-only'}}}),'ask');
});
test('plugin installation returns a normal error without creating any files or spawning a manager',async()=>{
 const operations=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-plugin-manager/operations')));
 const before=readdirSync(root);let output='';
 const result=await operations.runProfilePnpm({dir:join(root,'nonexistent-profile'),profile:'devneya'},['add','fake-package'],{command:join(root,'must-never-run'),execution:'service',outputBytes:4096,onOutput:text=>{output+=text;}});
 assert.equal(result.exitCode,1);assert.match(output,/Application components are supplied through devneya releases/);
 assert.deepEqual(readdirSync(root),before);assert.equal(existsSync(join(root,'nonexistent-profile')),false);
});
test('bundled workspace manifests name the actual embedded sibling versions',()=>{
 let count=0;
 for(const name of ['command','connection','manifest','messages','presentation','storage']){
  const p=JSON.parse(readFileSync(join(tui,'node_modules/@dsh-std',name,'package.json'),'utf8'));
  for(const [dep,version] of Object.entries(p.dependencies)){assert.equal(version,'0.1.0');assert.equal(JSON.parse(readFileSync(join(tui,'node_modules',dep,'package.json'),'utf8')).version,version);count++;}
 }
 assert.equal(count,10);
});
test('application manifest anchors Chimney in the native RC.2 resolution table without a profile link',async()=>{
 const {initProfile,loadProfile,createRuntimeResolution}=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-app-boot')));
 const home=join(root,'resolution-home');const dir=join(home,'profiles/devneya');
 initProfile(dir,['@deepseek-ai/dsh-base','@deepseek-harness-tui/dsh-tui']);
 const profile=loadProfile('devneya','devneya',join(app,'package.json'),home);
 assert.equal(profile.skippedBundles.length,0);
 const resolution=await createRuntimeResolution({installAnchor:join(app,'package.json'),profile,home});
 const {dependencies} = JSON.parse(readFileSync(join(app,'package.json'),'utf8'));
 assert(resolution.entries.some(e=>e.name==='@deepseek-harness-tui/dsh-tui'&&e.version===dependencies[e.name]&&e.scope==='installation'));
 assert.equal(existsSync(join(dir,'node_modules')),false);
});
test('a missing mandatory TUI is a startup error, not an idle successful host',async()=>{
 const {boot}=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-app-boot')));
 const config=join(root,'empty.cordis.yml');writeFileSync(config,'[]\n');
 await assert.rejects(()=>boot('devneya',config,[]),/mandatory application component dsh-tui is missing or disabled/);
});

test('working activity follows the owned language preference rather than host locale',async()=>{
 mkdirSync(join(root,'tui'),{recursive:true});writeFileSync(join(root,'tui/lang.json'),'{"lang":"en"}');
 process.env.LANG='zh_CN.UTF-8';process.env.LC_ALL='zh_CN.UTF-8';
 const lang=await import(pathToFileURL(join(app,'node_modules/dsh-working-activity/lib/types/lang.js')));
 assert.equal(lang.langNow(),'en');
});

test('quick setup masks the key, retries a rejected key and selects DeepSeek', async () => {
 const {runProviderWizard} = await import(pathToFileURL(join(tui, 'lib/types/dsh-adapter/providerWizard.js')));
 const answers = ['DeepSeek', 'fake-rejected-key', 'fake-accepted-key'];
 const operations = [];
 const outcome = await runProviderWizard({
  host: {
   routeExists: () => false,
   envShadows: () => false,
   listConfiguredProviders: () => [],
   discoverModels: async ({baseURL, api, apiKey, signal}) => {
    assert.equal(baseURL, 'https://api.deepseek.com');
    assert.equal(api, 'openai-completions');
    assert(signal instanceof AbortSignal);
    operations.push('check');
    if (apiKey === 'fake-rejected-key') throw Error('rejected');
    return [{id: 'deepseek-v4-pro'}, {id: 'deepseek-flash'}];
   },
   readCredential: async () => undefined,
   writeCredential: async (ref, key) => operations.push([ref, key]),
   writeProfile: async (route, profile) => operations.push([route, profile]),
  },
  ask: async ({questions: [question]}, options) => {
   const answer = answers.shift();
   assert(answer);
   if (question.id === 'setup') return {answers: [{id: 'setup', selected: [answer]}]};
   assert.equal(question.id, 'apikey');
   assert.equal(question.secret, true);
   assert.equal(options.redact, true);
   return {answers: [{id: 'apikey', custom: answer}]};
  },
  notify: () => {},
  working: () => false,
  switchModel: async (route, model) => operations.push([route, model]),
 }, {quickSetup: true});
 assert.equal(outcome, 'added');
 assert.deepEqual(answers, []);
 assert.deepEqual(operations, [
  'check', 'check', ['DEEPSEEK_API_KEY', 'fake-accepted-key'],
  ['deepseek', {apiKeyEnv: 'DEEPSEEK_API_KEY', baseURL: 'https://api.deepseek.com', api: 'openai-completions', models: [{id: 'deepseek-flash'}, {id: 'deepseek-v4-pro'}]}],
  ['deepseek', 'deepseek-flash'],
 ]);
});

test('DeepSeek model refresh adds Pro without changing the saved Flash configuration', async () => {
 const {runProviderWizard} = await import(pathToFileURL(join(tui, 'lib/types/dsh-adapter/providerWizard.js')));
 const flash = {id: 'deepseek-flash', name: 'My Flash'};
 const route = {
  route: 'deepseek', ref: 'DEEPSEEK_API_KEY', baseURL: 'https://api.deepseek.com',
  api: 'openai-completions', modelEntries: [flash],
 };
 let updated;
 const outcome = await runProviderWizard({
  host: {
   routeExists: () => true,
   envShadows: () => false,
   listConfiguredProviders: () => [route],
   envValue: () => undefined,
   readCredential: async () => 'test-key',
   discoverModels: async () => [{id: 'deepseek-v4-pro'}, {id: 'deepseek-v4-flash'}, {id: 'deepseek-flash'}],
   mutateProfile: async (name, changes) => { updated = {name, changes}; },
  },
  ask: async ({questions: [question]}) => {
   assert(question.options.some(option => option.label === 'Refresh DeepSeek models'));
   return {answers: [{id: question.id, selected: ['Refresh DeepSeek models']}]};
  },
  notify: () => {},
 }, {quickSetup: true});
 assert.equal(outcome, 'updated');
 assert.deepEqual(updated, {
  name: 'deepseek',
  changes: [{op: 'set', path: ['models'], value: [flash, {id: 'deepseek-v4-pro'}]}],
 });
});

test('model search matches multiple terms across model IDs, names and provider names', async () => {
 const {filterModelCatalog} = await import(pathToFileURL(join(tui, 'lib/types/modelGroups.js')));
 const models = [
  {provider: 'deepseek', id: 'deepseek-flash', name: 'DeepSeek Flash'},
  {provider: 'deepseek', id: 'deepseek-v4-pro', name: 'DeepSeek Pro'},
  {provider: 'office', id: 'pro-2026', name: 'Office Pro'},
 ];
 const providers = [{id: 'office', name: 'Corporate AI'}];
 assert.deepEqual(filterModelCatalog(models, providers, ' PRO  deepseek '), [models[1]]);
 assert.deepEqual(filterModelCatalog(models, providers, 'corporate 2026'), [models[2]]);
 assert.deepEqual(filterModelCatalog(models, providers, 'missing'), []);
});

test('CNY amounts use the official rate per unit and retain their currency if offline', async () => {
 const url = pathToFileURL(join(tui, 'lib/types/deepseekPricing.js'));
 const originalFetch = globalThis.fetch;
 const feed = `<ValCurs>
    <Valute ID="other"><CharCode>USD</CharCode><Nominal>1</Nominal><Value>90,00</Value></Valute>
    <Valute ID="yuan"><CharCode>CNY</CharCode><Nominal>10</Nominal><Value>123,45</Value></Valute>
 </ValCurs>`;
 let requests = 0;
 try {
  globalThis.fetch = async (endpoint, options) => {
   requests += 1;
   assert.equal(endpoint, 'https://www.cbr.ru/scripts/XML_daily.asp');
   assert(options.signal instanceof AbortSignal);
   return new Response(feed);
  };
  const {formatCny, loadCnyRubRate} = await import(url);
  assert.equal(requests, 0);
  const quote = await Promise.all([loadCnyRubRate(), loadCnyRubRate()]);
  assert.deepEqual(quote, [12.345, 12.345]);
  assert.equal(await loadCnyRubRate(), 12.345);
  assert.equal(requests, 1);
  assert.equal(formatCny(2, quote[0]), '₽24.69');

  globalThis.fetch = async () => { throw Error('offline'); };
  url.search = 'offline';
  const offline = await import(url);
  assert.equal(offline.formatCny(2, await offline.loadCnyRubRate()), 'CNY 2.00');
 } finally {
  globalThis.fetch = originalFetch;
 }
});
