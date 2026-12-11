#!/usr/bin/env node
'use strict';
// Run: node tests/forecast.test.cjs
// Checks the forecast math, privacy scope, note detection and change log in 12-forecast.js.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..','frontend');
const files=[...fs.readFileSync(path.join(root,'index.html'),'utf8').matchAll(/src="\.\/scripts\/(\d[^"]+)"/g)].map(m=>m[1]);
const storage={},nodes={app:{innerHTML:''},overlay:{innerHTML:''},toasts:{appendChild(){}}};
const document={getElementById:id=>nodes[id]||null,querySelector:()=>null,addEventListener(){},createElement:()=>({remove(){}}),body:{appendChild(){}}};
const sandbox={document,window:{scrollTo(){}},navigator:{},localStorage:{getItem:k=>storage[k]||null,setItem:(k,v)=>{storage[k]=v}},setTimeout(){},clearTimeout(){},console,Date,Math,JSON,FormData,URL,Blob};
vm.createContext(sandbox);
for(const f of files) vm.runInContext(fs.readFileSync(path.join(root,'scripts',f),'utf8'),sandbox,{filename:f});
const run=code=>JSON.parse(vm.runInContext('JSON.stringify((()=>{'+code+'})())',sandbox)??'null');
const test=(name,fn)=>{fn();console.log('PASS',name)};
const near=(a,b,msg)=>assert.ok(Math.abs(a-b)<0.01,`${msg||''} expected ${b}, got ${a}`);
const NOW=2026*12+11;   // December 2026, as a month number
const odds={market:10,pursuit:30,commitment:75,backlog:100,lost:0};
const sched=pu=>run(`return fcSchedule(${JSON.stringify(pu)},${JSON.stringify(odds)},${NOW})`);

test('weighted value is spread evenly over the months',()=>{
  const s=sched({stage:'pursuit',value:2400000,start:'2027-03',months:12});
  near(s.amount,720000); near(s.perMonth,60000); assert.equal(Object.keys(s.months).length,12);
});
test('a per-pursuit odds override replaces the stage default',()=>near(sched({stage:'pursuit',value:1000000,odds:50,start:'2027-01',months:4}).amount,500000));
test('signed work counts only the months still ahead',()=>{
  const s=sched({stage:'backlog',value:1600000,start:'2026-09',months:16});   // Sep-Dec 2026 have passed
  near(s.amount,1200000); near(s.perMonth,100000);
});
test('unsigned work whose start has passed moves to next month',()=>{
  const s=sched({stage:'commitment',value:400000,start:'2026-05',months:4});
  assert.ok(s.startPassed); near(s.amount,300000); assert.equal(Math.min(...Object.keys(s.months).map(Number)),NOW+1);
});
test('lost and unpriced pursuits are not counted',()=>{
  assert.equal(sched({stage:'lost',value:500000,start:'2027-01',months:3}).counted,false);
  assert.equal(sched({stage:'pursuit',value:null,start:'2027-01',months:3}).counted,false);
});
test('a priced pursuit without dates counts in totals but not in the chart',()=>{
  const s=sched({stage:'market',value:900000,start:'',months:null});
  assert.equal(s.dated,false); near(s.amount,90000);
});
test('quarters plus the overflow equal the totals',()=>{
  const sum=run(`return fcSummary(fcInScope('team'))`);
  const charted=sum.quarters.reduce((a,q)=>a+q.backlog+q.weighted,0);
  near(charted+sum.beyond,sum.backlog+sum.weighted,'chart');
  assert.deepEqual(sum.missingValue.map(p=>p.id),['pr10']);
});
test('private pursuits never reach the team forecast',()=>{
  assert.ok(!run(`return fcInScope('team').map(p=>p.id)`).includes('pr9'));
  assert.ok(run(`return fcInScope('mine').map(p=>p.id)`).includes('pr9'));
  vm.runInContext(`LuMaCoWorkflows.extra.role='manager'`,sandbox);
  for(const page of ['forecast','manager','projects','insights','dashboard','search-all','manager-workflow']){
    vm.runInContext(`ui.managerTab='forecast';nav('${page}')`,sandbox);
    assert.ok(!nodes.app.innerHTML.includes('Fairfield'),'private pursuit shown to manager on '+page);
  }
  vm.runInContext(`LuMaCoWorkflows.extra.role='sales';ui.managerTab='team';nav('dashboard')`,sandbox);
  assert.equal(run('return state.projects.length'),11,'manager filtering must not drop projects');
});

const detect=text=>run(`return fcDetect(${JSON.stringify(text)},${NOW})`);
test('stage, value, start and duration are read with their evidence',()=>{
  const d=detect("Sarah Mitchell: The board picked our team. The budget is now $2.8 million and we plan to start in April, running about 12 months.");
  assert.equal(d.stage.value,'commitment'); assert.equal(d.value.value,2800000);
  assert.equal(d.start.value,'2027-04'); assert.equal(d.months.value,12);
  assert.match(d.value.quote,/^The budget is now/);
});
test('other phrasings',()=>{
  assert.equal(detect('The contract was signed on Tuesday.').stage.value,'backlog');
  assert.equal(detect('Unfortunately they went with another firm.').stage.value,'lost');
  assert.equal(detect('Please send us a proposal.').stage.value,'pursuit');
  assert.equal(detect('The contract is now $690,000.').value.value,690000);
  assert.equal(detect('Their estimate came in at $950K.').value.value,950000);
});
test('hedged, negated or unrelated statements propose nothing',()=>{
  for(const text of ['They have not signed the contract yet.','We might hear that they picked our team.',
    "They haven't selected you.",'Once the contract is signed we can start.','The owner may select a contractor in May.',
    'Lunch cost $42.','Reminder to self: check equipment lead times.'])
    assert.deepEqual(detect(text),{},text);
});
test('stages only move forward and unchanged values are ignored',()=>{
  const p=run(`return fcProposals(state.projects.find(p=>p.id==='pr2'),'They picked our team. The budget is $640,000.')`);
  assert.deepEqual(p,[]);   // pr2 is already signed backlog at $640K
});
test('approving logs the change, updates the forecast and can be undone',()=>{
  const r=run(`
    let p=state.projects.find(x=>x.id==='pr1'), before=fcSummary(fcInScope('team')).weighted;
    let c=fcApply(p,{stage:'commitment',value:2800000},{quote:'They picked our team.',quotePrivate:true,source:'Meeting note: Test'});
    let after=fcSummary(fcInScope('team')).weighted, team=fcSourceText(c,'team'), mine=fcSourceText(c,'mine');
    let ok=fcUndo(c.id), restored=fcSummary(fcInScope('team')).weighted;
    return {before,after,restored,ok,team,mine,value:p.pursuit.value}`);
  near(r.after-r.before,2100000-720000); near(r.restored,r.before); assert.ok(r.ok); assert.equal(r.value,2400000);
  assert.ok(!r.team.includes('picked')&&!r.team.includes('Test'),'a private note must not reach the manager');
  assert.match(r.mine,/picked our team/);
});
test('the capture loop works for the simulated Riverside meeting',()=>{
  const p=run(`return fcProposals(state.projects.find(p=>p.id==='pr1'),tiSimulateTranscript({mode:'meeting',event:{contactId:'c1'},seconds:120}))`);
  assert.deepEqual(p.map(x=>x.field).slice(0,2),['stage','value']);
  assert.equal(p.find(x=>x.field==='value').to,2800000);
});
test('saved data from before the forecast is upgraded once, and reset restores the samples',()=>{
  const r=run(`
    delete state.forecast; state.projects.forEach(p=>delete p.pursuit); fcEnsure(); fcEnsure();
    let ids=state.projects.map(p=>p.id), promises=state.promises.filter(p=>p.id.startsWith('fcq')).length;
    state.projects.find(p=>p.id==='pr1').pursuit.value=1; fcReset();
    return {projects:ids.length,unique:new Set(ids).size,promises,value:state.projects.find(p=>p.id==='pr1').pursuit.value}`);
  assert.deepEqual(r,{projects:11,unique:11,promises:4,value:2400000});
});
test('screens still render after the app-wide "Reset demo data"',()=>{
  vm.runInContext('state=seed();seedEnhance();persist()',sandbox);
  for(const page of ['forecast','manager','dashboard','projects']) vm.runInContext(`ui.managerTab='forecast';nav('${page}')`,sandbox);
  assert.equal(run('return state.projects.length'),11);
});
console.log('Forecast tests passed.');
