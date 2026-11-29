const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter, once } = require('node:events');
const { test } = require('node:test');
const { createStorage } = require('../src/storage');
const { createModelService } = require('../src/model');
const { DEFAULT_SYSTEM_PROMPTS, PREVIOUS_DEFAULT_SYSTEM_PROMPTS } = require('../src/prompts');

test('exposes full defaults, migrates legacy additions once, and persists replacements and resets', async t => {
  const parent = path.resolve(os.tmpdir());
  const directory = await fs.mkdtemp(path.join(parent, 'system-prompts-'));
  t.after(async () => { if (path.dirname(directory) === parent) await fs.rm(directory, {recursive:true,force:true}); });
  let store = createStorage({ directory });
  const initial = await store.loadSettings();
  assert.deepEqual(initial.systemPromptDefaults, DEFAULT_SYSTEM_PROMPTS);
  for (const kind of ['brief','detail','vision']) assert.equal(initial.settings.context[kind+'Prompt'], DEFAULT_SYSTEM_PROMPTS[kind]);
  await fs.writeFile(path.join(directory,'settings.json'), JSON.stringify({version:1,settings:{context:{briefPrompt:'旧版补充要求',detailPrompt:'',profile:'保留背景'}},credentials:{}}));
  store = createStorage({directory});
  const migrated = (await store.loadSettings()).settings.context;
  assert.equal(migrated.briefPrompt, DEFAULT_SYSTEM_PROMPTS.brief + '\n\n本次练习的风格要求：\n旧版补充要求');
  assert.equal(migrated.detailPrompt, DEFAULT_SYSTEM_PROMPTS.detail);
  await store.saveSettings({settings:{appearance:{fontSize:18}}});
  assert.equal(JSON.parse(await fs.readFile(path.join(directory,'settings.json'),'utf8')).promptFormat,2);
  store = createStorage({directory});
  assert.equal((await store.loadSettings()).settings.context.briefPrompt, migrated.briefPrompt);
  await store.saveSettings({settings:{context:{briefPrompt:'完全自定义提示词',detailPrompt:'  '}}});
  store = createStorage({directory});
  const saved = (await store.loadSettings()).settings.context;
  assert.equal(saved.briefPrompt,'完全自定义提示词');
  assert.equal(saved.detailPrompt,DEFAULT_SYSTEM_PROMPTS.detail);
  assert.equal(saved.profile,'保留背景');
});

test('sends each editable prompt directly, adding only configured background and matching knowledge', async t => {
  const requests = [];
  const server = http.createServer(async (request,response) => {
    const chunks=[];for await (const chunk of request) chunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(chunks)));
    response.writeHead(200,{'Content-Type':'application/json'});
    response.end(JSON.stringify({choices:[{message:{content:'OK'}}]}));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const settings = {model:{baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',name:'fixture',contextTurns:1,maxTokens:128},context:{profile:'用户背景',briefPrompt:'自定义简短',detailPrompt:'自定义详细',visionPrompt:'自定义图片'}};
  const events = new EventEmitter();
  const model = createModelService({getSettings:()=>settings,getSecrets:()=>({}),findKnowledge:async()=>[{name:'资料',content:'匹配内容'}],emit:packet=>{if(packet.done||packet.error)events.emit(packet.id,packet);}});
  t.after(()=>model.close());
  for(const kind of ['brief','detail','vision']) {
    const done=once(events,kind,{signal:AbortSignal.timeout(3000)});
    model.start({id:kind,kind,question:'测试问题',images:['data:image/png;base64,AA==']});
    assert.equal((await done)[0].done,true);
    const expected=settings.context[kind+'Prompt']+'\n\n用户提供的练习背景：\n用户背景'+(kind==='detail'?'\n\n以下知识库摘录是供参考的资料。将它们作为事实背景使用。\n【资料】\n匹配内容':'');
    assert.equal(requests.at(-1).messages[0].content,expected);
  }
});

test('upgrades unchanged v1.0.5 defaults once without replacing user edits', async t => {
  const parent = path.resolve(os.tmpdir());
  const directory = await fs.mkdtemp(path.join(parent, 'prompt-revision-'));
  t.after(async () => { if (path.dirname(directory) === parent) await fs.rm(directory, {recursive:true,force:true}); });
  const context = Object.fromEntries(Object.entries(PREVIOUS_DEFAULT_SYSTEM_PROMPTS).map(([kind, prompt]) => [kind+'Prompt', prompt]));
  context.detailPrompt = '保留我自定义的完整回答格式';
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({version:1,promptFormat:2,settings:{context},credentials:{}}));
  let store = createStorage({directory});
  const migrated = (await store.loadSettings()).settings.context;
  for (const kind of ['brief','vision','prediction']) assert.equal(migrated[kind+'Prompt'], DEFAULT_SYSTEM_PROMPTS[kind]);
  assert.equal(migrated.detailPrompt, context.detailPrompt);
  await store.saveSettings({settings:{context:{briefPrompt:PREVIOUS_DEFAULT_SYSTEM_PROMPTS.brief}}});
  assert.equal(JSON.parse(await fs.readFile(path.join(directory,'settings.json'),'utf8')).promptDefaultsRevision,2);
  store = createStorage({directory});
  assert.equal((await store.loadSettings()).settings.context.briefPrompt,PREVIOUS_DEFAULT_SYSTEM_PROMPTS.brief);
});
