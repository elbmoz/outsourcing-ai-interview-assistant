const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {randomUUID} = require('node:crypto');
const http = require('node:http');
const {once,EventEmitter} = require('node:events');
const {createModelService} = require('../src/model');

function harness({prediction=true,detailed=true,mode='interview'}={}) {
  const requests=[], cancelled=[];
  const settings={model:{baseUrl:'https://fixture.invalid',name:'fixture',contextTurns:12},practice:{detailedAnswers:detailed,predictNextQuestion:prediction,includeImageSummary:true},voice:{}};
  const api={model:{onEvent(){},start:async request=>{requests.push(request);return{id:request.id};},cancel:async id=>cancelled.push(id)},voice:{onEvent(){}},mobile:{onAction(){},update:async()=>{}},history:{save:async()=>{}}};
  const source=fs.readFileSync(path.join(__dirname,'../ui/session.js'),'utf8').replace(/^import .*;\r?\n/gm,'').replace('export const modes','const modes').replace('export class PracticeSession','globalThis.PracticeSession = class PracticeSession');
  const context={window:{practice:api,setTimeout:()=>1,clearTimeout(){}},crypto:{randomUUID},toast(){},errorText:error=>error.message};
  vm.runInNewContext(source,context);
  const session=new context.PracticeSession({getSettings:()=>settings,onChange(){},onTurn(){},onFinish(){},onMeter(){}});
  session.start(mode);
  return {session,settings,requests,cancelled};
}

test('prediction is parallel and its delay or error cannot block or fail the actual answer',()=>{
  const h=harness();const turn=h.session.ask('如何定位线上故障？');
  assert.deepEqual(h.requests.map(request=>request.kind),['brief','detail','prediction']);
  assert.equal(h.requests[0].context,h.requests[2].context);
  for(const request of h.requests.filter(request=>request.kind!=='prediction'))h.session.onModel({id:request.id,delta:'实际回答',done:true});
  assert.equal(turn.status,'done');assert.equal(turn.predictionStatus,'streaming');
  const prediction=h.requests.find(request=>request.kind==='prediction');
  h.session.onModel({id:prediction.id,error:'预测暂时不可用',done:true});
  assert.equal(turn.status,'done');assert.equal(turn.error,undefined);assert.equal(turn.predictionStatus,'error');
});

test('new questions cancel stale predictions, prediction text never enters history, and clear resets question context',()=>{
  const h=harness();const first=h.session.ask('第一问');
  for(const request of h.requests.filter(request=>request.kind!=='prediction'))h.session.onModel({id:request.id,delta:'实际回答',done:true});
  const oldPrediction=h.requests.find(request=>request.kind==='prediction');
  h.session.onModel({id:oldPrediction.id,delta:'假设的预测问题'});
  h.session.ask('第二问');
  assert.ok(h.cancelled.includes(oldPrediction.id));
  h.session.onModel({id:oldPrediction.id,delta:'过期输出',done:true});
  assert.equal(first.prediction,'假设的预测问题');
  const next=h.requests.at(-1);assert.equal(next.kind,'prediction');
  assert.equal(JSON.stringify(next.interviewerQuestions),JSON.stringify(['第一问','第二问']));
  assert.equal(JSON.stringify(next.context).includes('假设的预测问题'),false);
  h.session.clearContext();h.session.ask('新上下文问题');
  assert.equal(JSON.stringify(h.requests.at(-1).interviewerQuestions),JSON.stringify(['新上下文问题']));
  assert.equal(h.requests.at(-1).context.length,0);
});

test('disabled, image and written flows skip prediction; finishing only a pending prediction preserves a completed answer',async()=>{
  let h=harness({prediction:false});h.session.ask('问题');assert.equal(h.requests.length,2);
  h=harness();h.session.ask('', ['data:image/png;base64,AA==']);assert.deepEqual(h.requests.map(request=>request.kind),['vision']);
  h=harness({mode:'vision'});h.session.ask('笔试文字题');assert.deepEqual(h.requests.map(request=>request.kind),['detail']);
  h=harness();const turn=h.session.ask('面试问题');
  for(const request of h.requests.filter(request=>request.kind!=='prediction'))h.session.onModel({id:request.id,delta:'回答',done:true});
  await h.session.finish();assert.equal(turn.status,'done');assert.equal(turn.predictionStatus,'stopped');
});

test('prediction request uses its editable prompt, brief style, bounded real questions and short token budget',async t=>{
  let body;
  const server=http.createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);body=JSON.parse(Buffer.concat(chunks));res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:'预测下一问：如何验证？\n建议简答：先核对标准。'}}]}));});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
  const events=new EventEmitter();
  const settings={model:{baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',name:'fixture',maxTokens:2048,contextTurns:12,thinkingParameter:'thinking',predictionThinking:false},context:{predictionPrompt:'预测测试指令',briefPrompt:'口语化，先结论。',profile:'用户背景'}};
  const model=createModelService({getSettings:()=>settings,getSecrets:()=>({}),findKnowledge:async()=>{throw new Error('prediction must not trigger extra knowledge retrieval');},emit:packet=>{if(packet.done||packet.error)events.emit(packet.id,packet);}});t.after(()=>model.close());
  const done=once(events,'prediction',{signal:AbortSignal.timeout(3000)});
  model.start({id:'prediction',kind:'prediction',question:'第10问',context:[{role:'user',content:'实际历史问题'}],interviewerQuestions:Array.from({length:10},(_,index)=>'第'+(index+1)+'问')});
  assert.equal((await done)[0].done,true);assert.equal(body.max_tokens,512);assert.equal(body.thinking.type,'disabled');
  assert.match(body.messages[0].content,/预测测试指令[\s\S]*口语化，先结论。[\s\S]*用户背景/);
  assert.equal(body.messages[1].content,'实际历史问题');
  assert.match(body.messages.at(-1).content,/1\. 第3问[\s\S]*8\. 第10问/);
  assert.equal(body.messages.at(-1).content.includes('第1问'),false);
});
