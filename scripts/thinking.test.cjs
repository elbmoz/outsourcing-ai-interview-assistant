'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter, once } = require('node:events');
const { test } = require('node:test');
const { createStorage } = require('../src/storage');
const { createModelService } = require('../src/model');
const { automaticThinkingFormat, thinkingParameters } = require('../src/thinking');
const kinds = ['brief', 'detail', 'vision', 'prediction'];

async function profile(t) {
  const parent = path.resolve(os.tmpdir());
  const directory = await fs.mkdtemp(path.join(parent, 'thinking-defaults-'));
  t.after(async () => {
    if (path.dirname(directory) === parent && path.basename(directory).startsWith('thinking-defaults-')) {
      await fs.rm(directory, {recursive:true,force:true});
    }
  });
  return directory;
}

test('fresh DeepSeek requests explicitly disable thinking in all four regions and enable only the selected region', async t => {
  const directory = await profile(t);
  const store = createStorage({directory});
  const initial = await store.loadSettings();
  assert.equal(initial.settings.model.thinkingParameter, 'auto');
  for (const kind of kinds) assert.equal(initial.settings.model[kind+'Thinking'], false);
  const loaded = await store.saveSettings({settings:{model:{baseUrl:'https://api.deepseek.com',name:'deepseek-flash'}}});
  assert.equal(loaded.automaticThinkingFormat, 'thinking');
  const requests = [];
  const server = http.createServer(async (req,res) => {
    const chunks=[]; for await (const chunk of req) chunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(chunks)));
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:'模拟回答'}}]}));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url,options) => {
    assert.equal(new URL(url).origin, 'https://api.deepseek.com');
    return nativeFetch('http://127.0.0.1:'+server.address().port+'/chat/completions', options);
  });
  const events = new EventEmitter();
  const model = createModelService({getSettings:()=>store.getSettings(),getSecrets:()=>({}),emit:packet=>{
    if(packet.done||packet.error) events.emit(packet.id,packet);
  }});
  t.after(()=>model.close());
  let serial=0;
  async function request(kind) {
    const id='thinking-'+ ++serial;
    const done=once(events,id,{signal:AbortSignal.timeout(3000)});
    model.start({id,kind,question:'模拟问题',images:['data:image/png;base64,AA==']});
    assert.equal((await done)[0].done,true);
    assert.equal('enable_thinking' in requests.at(-1),false);
    assert.equal('reasoning_effort' in requests.at(-1),false);
    return requests.at(-1);
  }
  for (const kind of kinds) assert.deepEqual((await request(kind)).thinking,{type:'disabled'});
  for (const selected of kinds) {
    await store.saveSettings({settings:{model:Object.fromEntries(kinds.map(kind=>[kind+'Thinking',kind===selected]))}});
    for (const kind of kinds) assert.deepEqual((await request(kind)).thinking,{type:kind===selected?'enabled':'disabled'});
    const reloaded=(await createStorage({directory}).loadSettings()).settings.model;
    for(const kind of kinds) assert.equal(reloaded[kind+'Thinking'],kind===selected);
  }
  await store.saveSettings({settings:{model:Object.fromEntries(kinds.map(kind=>[kind+'Thinking',true]))}});
  assert.deepEqual(await model.test(),{ok:true});
  assert.deepEqual(requests.at(-1).thinking,{type:'disabled'});
});

test('thinking format auto-detection is limited to the official host and explicit compatibility choices still work', () => {
  for(const baseUrl of ['https://api.deepseek.com','https://API.DEEPSEEK.COM/v1','https://api.deepseek.com/chat/completions']) {
    const model={baseUrl,thinkingParameter:'auto'};
    assert.equal(automaticThinkingFormat(model),'thinking');
    for(const kind of kinds) assert.deepEqual(thinkingParameters(model,kind),{thinking:{type:'disabled'}});
  }
  for(const baseUrl of ['','invalid','https://api.openai.com/v1','https://api.deepseek.com.example.org','http://127.0.0.1:1234/v1']) {
    const model={baseUrl,thinkingParameter:'auto',briefThinking:true};
    assert.equal(automaticThinkingFormat(model),'omit');
    assert.deepEqual(thinkingParameters(model,'brief'),{});
  }
  assert.deepEqual(thinkingParameters({thinkingParameter:'omit',briefThinking:true},'brief'),{});
  assert.deepEqual(thinkingParameters({thinkingParameter:'enable_thinking'},'vision'),{enable_thinking:false});
  assert.deepEqual(thinkingParameters({thinkingParameter:'enable_thinking',visionThinking:true},'vision'),{enable_thinking:true});
  assert.deepEqual(thinkingParameters({thinkingParameter:'reasoning_effort'},'prediction'),{reasoning_effort:'none'});
  assert.deepEqual(thinkingParameters({thinkingParameter:'reasoning_effort',predictionThinking:true},'prediction'),{reasoning_effort:'high'});
});

test('migrates the old provider-default choice once while retaining explicit formats, per-region preferences and user data', async t => {
  const directory=await profile(t), file=path.join(directory,'settings.json');
  const original={version:1,promptFormat:2,promptDefaultsRevision:2,settings:{
    model:{baseUrl:'https://api.deepseek.com',name:'deepseek-flash',thinkingParameter:'omit',detailThinking:true},
    context:{profile:'测试背景',briefPrompt:'测试自定义提示词'},appearance:{fontSize:19},
  },credentials:{modelKey:'fixture-encrypted-credential'}};
  await fs.writeFile(file,JSON.stringify(original));
  let store=createStorage({directory});
  const migrated=await store.loadSettings();
  assert.equal(migrated.settings.model.thinkingParameter,'auto');
  assert.equal(migrated.settings.model.detailThinking,true);
  for(const kind of ['brief','vision','prediction']) assert.equal(migrated.settings.model[kind+'Thinking'],false);
  assert.equal(migrated.settings.context.profile,original.settings.context.profile);
  assert.equal(migrated.settings.context.briefPrompt,original.settings.context.briefPrompt);
  assert.equal(migrated.settings.appearance.fontSize,19);
  await store.saveSettings({settings:{model:{thinkingParameter:'omit',predictionThinking:true}}});
  const saved=JSON.parse(await fs.readFile(file,'utf8'));
  assert.equal(saved.thinkingDefaultsRevision,1);
  assert.deepEqual(saved.credentials,original.credentials);
  store=createStorage({directory});
  const reopened=(await store.loadSettings()).settings.model;
  assert.equal(reopened.thinkingParameter,'omit');
  assert.equal(reopened.predictionThinking,true);
  for(const format of ['thinking','enable_thinking','reasoning_effort']) {
    const custom=structuredClone(original);custom.settings.model.thinkingParameter=format;
    await fs.writeFile(file,JSON.stringify(custom));
    assert.equal((await createStorage({directory}).loadSettings()).settings.model.thinkingParameter,format);
  }
});
