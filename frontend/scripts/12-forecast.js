'use strict';
// Revenue forecast (pipeline and projections).
//
// A project doubles as a sales pursuit: project.pursuit holds the stage, contract value,
// expected start and duration. Everything shown on screen is calculated from those records.
//
//   fcSchedule / fcSummary – the forecast math (pure; tested in tests/forecast.test.cjs)
//   fcDetect               – simulated extraction of stage, value and dates from a note
//   fcScreen               – "My forecast" (salesperson) and Manager View > Forecast (team)
//
// All data is fictional and stays in this browser. Nothing about money changes until the
// pursuit's owner approves it.

const FC_ME = 'rep1';          // the salesperson the demo is signed in as
const FC_HORIZON = 24;         // months on the chart
const FC_STALE_DAYS = 30;      // flag numbers nobody has confirmed for this long
const FC_STAGES = [
  {id:'market',     label:'Market information', short:'Market info', odds:10},
  {id:'pursuit',    label:'Pursuit',            short:'Pursuit',     odds:30},
  {id:'commitment', label:'Commitment',         short:'Commitment',  odds:75},
  {id:'backlog',    label:'Backlog (signed)',   short:'Backlog',     odds:100},
  {id:'lost',       label:'Lost',               short:'Lost',        odds:0}
];
const FC_VISIBILITY = [['private','Only me'],['managers','Managers only'],['team','Team shared']];

// ---------- Months ----------
// A month is one number (year * 12 + month index) so ranges are simple arithmetic.
function fcMonthIndex(ym){let m = /^(\d{4})-(\d{2})/.exec(String(ym||'')); return m ? (+m[1])*12 + (+m[2]) - 1 : null}
function fcMonthKey(i){return Math.floor(i/12)+'-'+String(i%12+1).padStart(2,'0')}
function fcThisMonth(){return fcMonthIndex(today())}
function fcMonthName(i, year=true){
  return new Date(Math.floor(i/12), i%12, 1).toLocaleDateString('en-US', year ? {month:'short', year:'numeric'} : {month:'short'});
}
function fcOffsetMonth(n){return fcMonthKey(fcThisMonth()+n)}

// ---------- Data ----------
function fcStage(id){return FC_STAGES.find(s=>s.id===id) || FC_STAGES[0]}
function fcSeedPursuit(stage, value, startIn, months, owner, {age=5, ...extra}={}){
  return {stage, value, odds:null, start:startIn===null?'':fcOffsetMonth(startIn), months, owner,
    visibility:'team', confirmed:days(-age), reengage:'', ...extra};
}
// Fictional pursuits. Dates are relative to today so the demo never goes stale.
function fcSeed(){
  const onExisting = {
    pr1: fcSeedPursuit('pursuit', 2400000, 3, 12, 'rep1', {age:12}),
    pr2: fcSeedPursuit('backlog', 640000, -2, 8, 'rep2', {age:3}),
    pr3: fcSeedPursuit('market', 1800000, 8, 14, 'rep1', {age:9})
  };
  const added = [
    ['pr4','Harborview Lab Renovation','co3','c3','Planning',15,'Lab ventilation upgrade for a research tenant.', fcSeedPursuit('commitment',950000,2,6,'rep3',{age:6})],
    ['pr5','Prairie Ridge School Addition','co1','c1','Planning',10,'Classroom addition with new rooftop units.', fcSeedPursuit('pursuit',1250000,5,10,'rep2',{age:8})],
    ['pr6','Oakmont Logistics Warehouse','co4','c4','Planning',5,'Early budgeting for a new distribution building.', fcSeedPursuit('market',3600000,10,18,'rep3',{age:21})],
    ['pr7','Lakeside Clinic Remodel','co2','c2','Planning',20,'Phased remodel of an occupied clinic.', fcSeedPursuit('commitment',780000,1,7,'rep2',{age:44})],
    ['pr8','Stonebridge Apartments','co1','c1','Active',30,'Mechanical package under contract.', fcSeedPursuit('backlog',1500000,-4,16,'rep3',{age:4})],
    ['pr9','Fairfield Civic Center','co4','c4','Planning',5,'Not yet shared: early conversations only.', fcSeedPursuit('pursuit',2100000,6,15,'rep1',{age:2, visibility:'private'})],
    ['pr10','Cedarpoint Data Hall','co3','c3','Planning',0,'Owner has not released a budget yet.', fcSeedPursuit('pursuit',null,7,12,'rep2',{age:11})],
    ['pr11','Millbrook Library HVAC','co1','c1','On hold',0,'Awarded to another bidder.', fcSeedPursuit('lost',400000,2,6,'rep1',{age:15})]
  ];
  added.forEach(([id,name,companyId,contactId,status,progress,description,pursuit])=>{
    if(!state.projects.some(p=>p.id===id)) state.projects.push({id, name, companyId, contactIds:[contactId], status, progress, description});
  });
  state.projects.forEach(p=>{
    let a = added.find(x=>x[0]===p.id);
    if(onExisting[p.id]) p.pursuit = onExisting[p.id];
    else if(a) p.pursuit = a[7];
  });
  // Next actions come from Open Promises, so a few of the new pursuits get one.
  [['fcq1','Send lab ventilation proposal','pr4','c3',9],['fcq2','Walk the school site with the design team','pr5','c1',12],
   ['fcq3','Confirm clinic phasing plan','pr7','c2',6],['fcq4','Share budget range for the warehouse','pr6','c4',18]].forEach(([id,title,projectId,contactId,due])=>{
    if(state.promises.some(q=>q.id===id)) return;
    let c = contact(contactId);
    state.promises.push({id, title, projectId, contactId, companyId:c?.companyId, owner:'You', direction:'Made by me', due:days(due),
      status:'Open', priority:'Medium', source:'Reviewed meeting · fictional sample', visibility:'team', workspace:'company'});
  });
  state.forecast = {version:1, odds:Object.fromEntries(FC_STAGES.map(s=>[s.id,s.odds])), changes:[]};
}
function fcEnsure(){if(!state.forecast){fcSeed(); persist()}}
// Restores only the forecast sample data, so a presenter can run the walkthrough again.
function fcReset(){
  let seeded = new Set(['fcq1','fcq2','fcq3','fcq4']);
  state.promises = state.promises.filter(q=>!seeded.has(q.id));
  state.projects.forEach(p=>{delete p.pursuit});
  state.audit = (state.audit||[]).filter(a=>!a.forecast);
  fcSeed(); persist();
}

// The app's "Reset demo data" rebuilds state without the team roster, so fall back to it.
function fcReps(){return state.reps||REP}

// ---------- Math ----------
function fcOdds(pu, odds=state.forecast.odds){
  if(pu.stage==='lost') return 0;
  if(pu.stage==='backlog') return 100;
  return pu.odds ?? odds[pu.stage] ?? fcStage(pu.stage).odds;
}
// What one pursuit contributes:
//   counted   – has a value and is not lost
//   amount    – weighted value still ahead (signed work: only the months not yet passed)
//   perMonth  – the evenly spread monthly amount
//   months    – {monthIndex: amount} for the months after this one
function fcSchedule(pu, odds=state.forecast.odds, now=fcThisMonth()){
  let out = {counted:false, amount:0, perMonth:0, months:{}, odds:fcOdds(pu,odds), dated:false, startPassed:false};
  if(pu.stage==='lost' || pu.value===null || pu.value===undefined || pu.value==='') return out;
  out.counted = true;
  let weighted = Number(pu.value) * out.odds / 100, start = fcMonthIndex(pu.start), n = Math.round(Number(pu.months)||0);
  if(start===null || n<1){out.amount = weighted; return out}
  out.dated = true;
  // Unsigned work can't start in the past, so it moves to next month and gets flagged.
  if(pu.stage!=='backlog' && start<=now){start = now+1; out.startPassed = true}
  out.start = start; out.end = start+n-1; out.perMonth = weighted/n;
  for(let i=0;i<n;i++) if(start+i>now) out.months[start+i] = out.perMonth;
  out.amount = Object.values(out.months).reduce((a,b)=>a+b, 0);
  return out;
}
function fcSummary(projects, odds=state.forecast.odds, now=fcThisMonth()){
  let sum = {backlog:0, weighted:0, unweighted:0, next12:0, beyond:0, counted:0, missingValue:[], missingDate:[],
    quarters:Array.from({length:FC_HORIZON/3}, (_,i)=>({from:now+1+i*3, to:now+3+i*3, backlog:0, weighted:0, items:[]}))};
  projects.forEach(p=>{
    let pu = p.pursuit; if(!pu || pu.stage==='lost') return;
    let s = fcSchedule(pu, odds, now), signed = pu.stage==='backlog';
    if(!s.counted){sum.missingValue.push(p); return}
    sum.counted++;
    if(signed) sum.backlog += s.amount; else {sum.weighted += s.amount; sum.unweighted += Number(pu.value)}
    if(!s.dated){sum.missingDate.push(p); return}
    Object.entries(s.months).forEach(([m,amt])=>{
      let at = Number(m)-now-1;
      if(at<12) sum.next12 += amt;
      if(at>=FC_HORIZON){sum.beyond += amt; return}
      let q = sum.quarters[Math.floor(at/3)], key = signed?'backlog':'weighted';
      q[key] += amt;
      let item = q.items.find(x=>x.id===p.id);
      if(item) item.amount += amt; else q.items.push({id:p.id, name:p.name, amount:amt, signed});
    });
  });
  return sum;
}

// ---------- Formatting ----------
function fcMoney(n){
  if(n===null || n===undefined || n==='') return '—';
  let a = Math.abs(n), sign = n<0?'−':'';
  if(a>=999500) return sign+'$'+(a/1e6).toFixed(2).replace(/\.?0+$/,'')+'M';
  if(a>=1000) return sign+'$'+Math.round(a/1000)+'K';
  return sign+'$'+Math.round(a);
}
function fcExact(n){return n===null||n===undefined||n===''?'—':'$'+Math.round(n).toLocaleString('en-US')}
function fcDelta(n){return (n>=0?'+':'−')+fcMoney(Math.abs(n))}
function fcAge(date){let n = date ? -dayDiff(date) : null; return n===null?'never':n<=0?'today':n===1?'yesterday':n+' days ago'}
function fcStagePill(id){return '<span class="pill fc-stage fc-s-'+id+'">'+esc(fcStage(id).short)+'</span>'}

// ---------- Scope ----------
function fcPursuits(){return state.projects.filter(p=>p.pursuit)}
// Managers only ever see shared pursuits. The salesperson sees all of their own.
function fcInScope(scope){
  return fcPursuits().filter(p=>scope==='team' ? p.pursuit.visibility!=='private' : p.pursuit.owner===FC_ME);
}
function fcIsManager(){return globalThis.LuMaCoWorkflows?.extra.role==='manager'}
function fcCanEdit(p){
  return !fcIsManager() && (!p.pursuit || p.pursuit.owner===FC_ME);
}
function fcNextAction(p){
  return state.promises.filter(q=>q.projectId===p.id && q.status==='Open').sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'))[0] || null;
}

// ---------- Changes (every money change is logged and can be undone) ----------
const FC_FIELDS = {stage:'Stage', value:'Contract value', start:'Expected start', months:'Duration', odds:'Odds', visibility:'Shared with'};
function fcFieldText(field, v){
  if(field==='stage') return v ? fcStage(v).short : 'Not tracked';
  if(field==='value') return v===null||v===''||v===undefined ? 'Not set' : fcMoney(v);
  if(field==='start') return v ? fcMonthName(fcMonthIndex(v)) : 'Not set';
  if(field==='months') return v ? v+' months' : 'Not set';
  if(field==='odds') return v===null||v===undefined ? 'Stage default' : v+'%';
  if(field==='visibility') return (FC_VISIBILITY.find(x=>x[0]===v)||[,'Only me'])[1];
  return String(v??'');
}
function fcBlank(){return {stage:'market', value:null, odds:null, start:'', months:null, owner:FC_ME, visibility:'private', confirmed:today(), reengage:''}}
// Applies approved fields to a project and records what moved. Returns the change, or null.
function fcApply(project, next, {quote='', quotePrivate=false, source='Edited by hand'}={}){
  let before = project.pursuit ? {...project.pursuit} : null;
  let after = {...(before||fcBlank()), ...next, confirmed:today()};
  let fields = Object.keys(FC_FIELDS).filter(k=>k in next && String(before?before[k]??'':'') !== String(after[k]??''))
    .map(k=>({field:k, from:before?before[k]:null, to:after[k]}));
  project.pursuit = after;
  if(!fields.length){persist(); return null}
  let change = {id:uid('fch'), projectId:project.id, date:today(), at:Date.now(), by:FC_ME, before, fields,
    weightedBefore:before?fcSchedule(before).amount:0, weightedAfter:fcSchedule(after).amount,
    signedBefore:before?.stage==='backlog', signedAfter:after.stage==='backlog', quote, quotePrivate, source};
  state.forecast.changes.unshift(change);
  if(after.visibility!=='private') (state.audit ||= []).unshift({id:uid('a'), time:today(), forecast:true, visibility:'team', revert:null,
    text:'Forecast updated for '+project.name+': '+fields.map(f=>FC_FIELDS[f.field].toLowerCase()+' '+fcFieldText(f.field,f.to)).join(', ')+'.'});
  persist();
  return change;
}
function fcUndo(id){
  let change = state.forecast.changes.find(c=>c.id===id); if(!change || change.undone) return false;
  let newer = state.forecast.changes.find(c=>c.projectId===change.projectId && !c.undone && c.at>change.at);
  if(newer) return false;
  let p = state.projects.find(x=>x.id===change.projectId); if(!p) return false;
  if(change.before) p.pursuit = change.before; else delete p.pursuit;
  change.undone = true; persist();
  return true;
}

// ---------- Simulated extraction from meeting notes ----------
const FC_MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
const FC_UNSURE = /\b(not|never|if|once|when|whether|hope|hoping|might|could|until|waiting|yet|before)\b|n't\b|\bmay (be|select|pick|choose|award|sign)\b/i;
const FC_SIGNALS = [
  ['lost', /\b(went with (another|a competitor|someone else)|lost the (job|bid|project)|project (is |was )?(cancell?ed|shelved)|awarded (it )?to another)\b/i],
  ['backlog', /\b(signed the (contract|agreement)|contract (is |was |has been )?(signed|executed)|(issued|sent) (the |a )?(purchase order|po)\b)/i],
  ['commitment', /\b(verbal(ly)? (yes|award|commit)\w*|picked (your|our) (team|company|bid|proposal)|selected (you|us|our)|(want|going) to go with (you|us)|going with (you|us)|intent to award|letter of intent)\b/i],
  ['pursuit', /\b((send|sending|submit|submitting) (us |them )?(a |the )?(proposal|bid|quote)|request(ed)? for proposals?|rfp|asked (us )?for a (proposal|bid|quote))\b/i]
];
function fcSentences(text){
  return String(text||'').split('\n').map(l=>l.replace(/^\[[\d:]+\]\s*/,'').replace(/^[A-Z][\w.'-]*(?: [A-Z][\w.'-]*){0,2}:\s+/,''))
    .join('\n').split(/\n|(?<=[.!?])\s+/).map(s=>s.trim()).filter(Boolean);
}
function fcParseAmount(s){
  let m = /\$\s?(\d[\d,]*(?:\.\d+)?)\s*(million|thousand|m\b|k\b)?/i.exec(s); if(!m) return null;
  let n = Number(m[1].replace(/,/g,'')), u = (m[2]||'').toLowerCase();
  if(u.startsWith('m')) n *= 1e6; else if(u==='k' || u==='thousand') n *= 1e3;
  return Math.round(n);
}
// The next time a named month comes around.
function fcUpcoming(monthIdx, now=fcThisMonth()){
  let i = Math.floor(now/12)*12 + monthIdx; return fcMonthKey(i<=now ? i+12 : i);
}
// Returns {field: {value, quote}} for whatever the text states clearly. Odds are never guessed.
function fcDetect(text, now=fcThisMonth()){
  let found = {};
  fcSentences(text).forEach(s=>{
    let unsure = FC_UNSURE.test(s);
    if(!unsure){
      let hit = FC_SIGNALS.find(([,re])=>re.test(s));
      if(hit) found.stage = {value:hit[0], quote:s};
      if(/\b(budget|contract|value|worth|package|estimate|quote|proposal|comes? to|came in at)\b/i.test(s)){
        let amount = fcParseAmount(s); if(amount) found.value = {value:amount, quote:s};
      }
    }
    let start = new RegExp('\\b(?:start|starts|starting|break(?:ing)? ground|begin|begins|kick(?:s|ing)? off)\\b[^.]{0,30}?\\b('+FC_MONTHS.join('|')+')\\b','i').exec(s);
    if(start && !/\b(not|never|might)\b|n't\b/i.test(s)) found.start = {value:fcUpcoming(FC_MONTHS.indexOf(start[1].toLowerCase()), now), quote:s};
    let dur = /\b(?:run|running|over|last|lasts|lasting|about|duration of)\s+(?:about\s+)?(\d{1,2})[- ]months?\b/i.exec(s);
    if(dur && +dur[1]>0) found.months = {value:+dur[1], quote:s};
  });
  return found;
}
// Only changes that differ from what is on record, and stages only move forward (or to lost).
function fcProposals(project, text){
  if(!project) return [];
  let pu = project.pursuit, found = fcDetect(text), order = FC_STAGES.map(s=>s.id);
  return ['stage','value','start','months'].filter(k=>{
    let f = found[k]; if(!f) return false;
    if(k==='stage' && pu && f.value!=='lost' && order.indexOf(f.value)<=order.indexOf(pu.stage)) return false;
    return String(pu?.[k]??'') !== String(f.value);
  }).map(k=>({field:k, from:pu?pu[k]:null, to:found[k].value, quote:found[k].quote}));
}
// The pursuit as it would look with these proposals approved.
function fcPreview(project, proposals){
  let after = {...(project.pursuit||fcBlank())};
  proposals.forEach(x=>{after[x.field] = x.to; if(x.field==='stage') after.odds = null});
  return after;
}

// ---------- Quick capture hooks (called from 09-quick-capture.js) ----------
let fcSkipped = new Set();     // proposals the user unticked in the open review
function fcRefreshReview(){
  let box = document.getElementById('fc-review'); if(!box || !qc.draft) return;
  let share = document.getElementById('fc-share')?.checked;
  box.innerHTML = fcReviewBlock(qc.projectId, qc.draft.fcText);
  let again = document.getElementById('fc-share'); if(again) again.checked = !!share;
}
function fcReviewBlock(projectId, text){
  fcEnsure();
  let p = state.projects.find(x=>x.id===projectId);
  let list = fcProposals(p, text), head_ = '<div class="fc-review-head"><strong>'+icon('chart','sm')+' Forecast updates</strong><span class="pill gold">'+icon('sparkle','sm')+' Proposed · simulated</span></div>';
  if(!p) return head_+'<p class="small muted">Choose a project to check this note against its forecast.</p>';
  if(!list.length) return head_+'<p class="small muted">No change to '+esc(p.name)+' found in this note. Stage, value, start and duration are only proposed when someone states them.</p>';
  if(fcIsManager()) return head_+'<p class="small muted">Switch the demo role to Salesperson to approve forecast changes.</p>';
  if(p.pursuit && p.pursuit.owner!==FC_ME) return head_+'<p class="small muted">This note mentions money or timing for '+esc(p.name)+', but only '+esc(repName(p.pursuit.owner))+' can change that pursuit.</p>';
  let kept = list.filter(x=>!fcSkipped.has(x.field));
  let before = p.pursuit ? fcSchedule(p.pursuit).amount : 0, after = kept.length ? fcSchedule(fcPreview(p,kept)).amount : before;
  let shared = p.pursuit && p.pursuit.visibility!=='private';
  return head_+
    '<p class="small muted">Nothing changes until you approve. Untick anything that is wrong.</p>'+
    list.map(x=>'<label class="fc-prop"><input type="checkbox" data-fc-prop="'+x.field+'" '+(fcSkipped.has(x.field)?'':'checked')+'><span>'+
      '<span class="fc-prop-line"><b>'+FC_FIELDS[x.field]+'</b> <span class="muted">'+esc(fcFieldText(x.field,x.from))+'</span> '+icon('arrow','sm')+' <strong>'+esc(fcFieldText(x.field,x.to))+'</strong></span>'+
      '<span class="fc-quote">“'+esc(x.quote)+'”</span></span></label>').join('')+
    '<div class="fc-impact" aria-live="polite"><span>'+esc(p.name)+' in the forecast</span><strong>'+fcMoney(before)+' '+icon('arrow','sm')+' '+fcMoney(after)+'</strong></div>'+
    (shared ? '<p class="small muted">Your manager sees the new numbers once you save.</p>'
      : '<label class="checkline"><input type="checkbox" id="fc-share"> <span>Include this pursuit in my manager’s forecast. Left unticked, only you can see it.</span></label>');
}
// Called when a reviewed note is saved. Returns a short message for the toast, or ''.
function fcApplyFromCapture(projectId, text, {title='', privateNote=true}={}){
  fcEnsure();
  let p = state.projects.find(x=>x.id===projectId);
  if(!p || !fcCanEdit(p)) return '';
  let kept = fcProposals(p, text).filter(x=>!fcSkipped.has(x.field));
  if(!kept.length) return '';
  let next = {};
  kept.forEach(x=>{next[x.field] = x.to; if(x.field==='stage') next.odds = null});
  if(document.getElementById('fc-share')?.checked) next.visibility = 'managers';
  let change = fcApply(p, next, {quote:kept[0].quote, quotePrivate:privateNote, source:'Meeting note: '+title});
  if(!change) return '';
  ui.fcFlash = change.id;
  return ' Forecast updated: '+p.name+' '+fcMoney(change.weightedBefore)+' → '+fcMoney(change.weightedAfter)+'.';
}

// ---------- Screens ----------
function fcUi(){return ui.fc ||= {stage:null, rep:null, quarter:null, open:null}}

function fcTotals(sum, scope){
  let tiles = [
    ['Signed backlog', sum.backlog, 'Contracted work still ahead'],
    ['Weighted pipeline', sum.weighted, 'Unsigned work × odds'],
    ['Total in pursuit', sum.unweighted, 'Unsigned work, before odds'],
    ['Next 12 months', sum.next12, 'Backlog + weighted, by timing']
  ];
  return '<div class="fc-totals">'+tiles.map(([label,n,sub])=>'<div class="card fc-total"><span>'+label+'</span><strong title="'+fcExact(n)+'">'+fcMoney(n)+'</strong><small>'+sub+'</small></div>').join('')+'</div>';
}
// Rounds the axis up to a readable number.
function fcCeil(n){if(!n) return 1; let p = Math.pow(10, Math.floor(Math.log10(n))); return [1,2,2.5,5,10].map(x=>x*p).find(x=>x>=n)}
function fcChart(sum){
  let f = fcUi(), top = fcCeil(Math.max(...sum.quarters.map(q=>q.backlog+q.weighted)));
  let label = q=>fcMonthName(q.from,false)+'–'+fcMonthName(q.to,false);
  let bars = sum.quarters.map((q,i)=>{
    let total = q.backlog+q.weighted, year = Math.floor(q.from/12);
    return '<button type="button" class="fc-col'+(f.quarter===i?' on':'')+'" data-fc="quarter" data-id="'+i+'" aria-pressed="'+(f.quarter===i)+'" aria-label="'+esc(label(q)+' '+year+': '+fcMoney(q.backlog)+' backlog, '+fcMoney(q.weighted)+' weighted pipeline')+'">'+
      '<span class="fc-bar-area"><span class="fc-val">'+fcMoney(total)+'</span>'+
        '<span class="fc-seg fc-weighted" style="height:'+(q.weighted/top*100)+'%"></span>'+
        '<span class="fc-seg fc-backlog" style="height:'+(q.backlog/top*100)+'%"></span></span>'+
      '<span class="fc-x">'+label(q)+'<br><small>'+year+'</small></span></button>';
  }).join('');
  let q = sum.quarters[f.quarter];
  let detail = q ? '<div class="fc-qdetail"><strong>'+label(q)+' '+Math.floor(q.from/12)+'</strong>'+
      (q.items.length ? q.items.slice().sort((a,b)=>b.amount-a.amount).map(x=>'<button type="button" class="fc-qrow" data-fc="show" data-id="'+x.id+'"><span><i class="fc-key '+(x.signed?'fc-backlog':'fc-weighted')+'"></i>'+esc(x.name)+'</span><b>'+fcMoney(x.amount)+'</b></button>').join('') : '<p class="small muted">Nothing scheduled.</p>')+'</div>'
    : '<p class="small muted">Select a bar to see which pursuits make it up.</p>';
  return '<section class="card pad fc-card"><div class="section-title"><h2>'+icon('chart')+' Projected revenue · next 24 months</h2>'+
    '<span class="fc-legend"><span><i class="fc-key fc-backlog"></i>Signed backlog</span><span><i class="fc-key fc-weighted"></i>Weighted pipeline</span></span></div>'+
    '<div class="fc-chart">'+bars+'</div>'+detail+
    (sum.beyond>0?'<p class="small muted">A further '+fcMoney(sum.beyond)+' falls after '+fcMonthName(sum.quarters.at(-1).to)+'.</p>':'')+'</section>';
}
function fcStages(list){
  let f = fcUi();
  let tiles = FC_STAGES.map(s=>{
    let items = list.filter(p=>p.pursuit.stage===s.id);
    let value = items.reduce((a,p)=>a+(Number(p.pursuit.value)||0), 0);
    return '<button type="button" class="fc-stagebox fc-s-'+s.id+(f.stage===s.id?' on':'')+'" data-fc="stage" data-id="'+s.id+'" aria-pressed="'+(f.stage===s.id)+'">'+
      '<span>'+s.label+'</span><strong>'+fcMoney(value)+'</strong><small>'+items.length+' '+(items.length===1?'pursuit':'pursuits')+' · '+(s.id==='lost'?'not counted':(state.forecast.odds[s.id]??s.odds)+'% odds')+'</small></button>';
  }).join('');
  return '<div class="fc-stages" role="group" aria-label="Filter by stage">'+tiles+'</div>';
}
// Per-salesperson dollars. Listed in roster order on purpose: this is not a ranking.
function fcByRep(list){
  let f = fcUi();
  return '<section class="card pad fc-card"><div class="section-title"><h2>'+icon('users')+' By salesperson</h2><span class="small muted">Roster order, not a ranking. Each person sees these same figures about themselves.</span></div>'+
    '<div class="fc-reps">'+fcReps().map(r=>{
      let sum = fcSummary(list.filter(p=>p.pursuit.owner===r.id));
      return '<button type="button" class="fc-rep'+(f.rep===r.id?' on':'')+'" data-fc="rep" data-id="'+r.id+'" aria-pressed="'+(f.rep===r.id)+'"><strong>'+esc(r.name)+'</strong><dl>'+
        '<div><dt>In pursuit</dt><dd>'+fcMoney(sum.unweighted)+'</dd></div><div><dt>Weighted</dt><dd>'+fcMoney(sum.weighted)+'</dd></div>'+
        '<div><dt>Signed</dt><dd>'+fcMoney(sum.backlog)+'</dd></div><div><dt>Next 12 mo.</dt><dd>'+fcMoney(sum.next12)+'</dd></div></dl></button>';
    }).join('')+'</div></section>';
}
function fcExplain(p){
  let pu = p.pursuit, s = fcSchedule(pu);
  if(pu.stage==='lost') return '<p>Lost pursuits are not counted.</p>';
  if(!s.counted) return '<p>No contract value yet, so this pursuit is left out of every total.</p>';
  let math = '<p><b>'+fcExact(pu.value)+'</b> contract value × <b>'+s.odds+'%</b> '+(pu.stage==='backlog'?'(signed)':pu.odds!=null?'(set for this pursuit)':'('+fcStage(pu.stage).short.toLowerCase()+' default)')+' = <b>'+fcExact(Number(pu.value)*s.odds/100)+'</b></p>';
  if(!s.dated) return math+'<p>No start date or duration, so it counts in the totals but is not on the chart.</p>';
  return math+'<p>Spread evenly over '+pu.months+' months, '+fcMonthName(s.start)+' to '+fcMonthName(s.end)+': <b>'+fcExact(s.perMonth)+' a month</b>.'+
    (pu.stage==='backlog' && s.amount < Number(pu.value)-1 ? ' '+fcExact(s.amount)+' is still ahead; earlier months have passed.' : '')+
    (s.startPassed?' The recorded start has passed, so it is shown from next month.':'')+'</p>';
}
function fcRow(p, scope){
  let pu = p.pursuit, s = fcSchedule(pu), f = fcUi(), open = f.open===p.id, next = fcNextAction(p);
  let stale = pu.stage!=='lost' && -dayDiff(pu.confirmed) > FC_STALE_DAYS;
  let flags = (stale?'<span class="pill gold">Not confirmed in '+(-dayDiff(pu.confirmed))+' days</span>':'')+
    (pu.stage!=='lost' && !s.counted?'<span class="pill danger">No value yet</span>':'')+
    (s.startPassed?'<span class="pill gold">Start date passed</span>':'')+
    (pu.visibility==='private'?'<span class="pill neutral">'+icon('lock','sm')+' Only you</span>':'');
  let history = state.forecast.changes.filter(c=>c.projectId===p.id && !c.undone).slice(0,3);
  return '<div class="fc-item'+(open?' open':'')+'" id="fc-item-'+p.id+'">'+
    '<button type="button" class="fc-row" data-fc="open" data-id="'+p.id+'" aria-expanded="'+open+'">'+
      '<span class="fc-name"><b>'+esc(p.name)+'</b><small>'+esc(company(p.companyId)?.name||'')+(scope==='team'?' · '+esc(repName(pu.owner)):'')+'</small>'+(flags?'<span class="fc-flags">'+flags+'</span>':'')+'</span>'+
      '<span class="fc-cell">'+fcStagePill(pu.stage)+'<small>'+(pu.stage==='lost'?'not counted':s.odds+'% odds')+'</small></span>'+
      '<span class="fc-cell"><b>'+fcMoney(pu.value)+'</b><small>'+(pu.start&&pu.months?fcMonthName(fcMonthIndex(pu.start))+' · '+pu.months+' mo':'no dates')+'</small></span>'+
      '<span class="fc-cell"><b>'+(s.counted?fcMoney(s.amount):'—')+'</b><small>'+(pu.stage==='backlog'?'still ahead':'weighted')+'</small></span>'+
      '<span class="fc-next">'+(next?'<b>'+esc(next.title)+'</b><small>'+esc(dueText(next.due))+'</small>':'<small>No open promise</small>')+'</span>'+
    '</button>'+
    (open?'<div class="fc-more"><div class="fc-math">'+fcExplain(p)+'<p class="small muted">Numbers last confirmed '+fcAge(pu.confirmed)+'.</p></div>'+
      (history.length?'<div class="fc-history"><h4>Where these numbers came from</h4>'+history.map(c=>'<p>'+esc(c.fields.map(x=>FC_FIELDS[x.field]+': '+fcFieldText(x.field,x.to)).join(' · '))+'<br><span class="muted">'+esc(fcSourceText(c, scope))+'</span></p>').join('')+'</div>':'')+
      '<div class="lw-actions"><button type="button" class="btn sm" data-fc="project" data-id="'+p.id+'">Open project</button>'+
        (fcCanEdit(p)?'<button type="button" class="btn sm" data-fc="edit" data-id="'+p.id+'">Edit numbers</button><button type="button" class="btn sm" data-fc="confirm" data-id="'+p.id+'">Still accurate</button>':'')+'</div></div>':'')+
  '</div>';
}
// A quote from a private note never reaches the manager.
function fcSourceText(c, scope){
  let who = repName(c.by), when = fcAge(c.date);
  if(c.quote && scope==='team' && c.quotePrivate) return 'Approved by '+who+' '+when+' · from their private note';
  return (c.quote ? '“'+c.quote+'” · ' : '')+(scope==='team' && c.quotePrivate ? '' : c.source+' · ')+'approved by '+who+' '+when;
}
function fcList(list, scope){
  let f = fcUi(), order = FC_STAGES.map(s=>s.id);
  let shown = list.filter(p=>(!f.stage || p.pursuit.stage===f.stage) && (f.stage==='lost' || p.pursuit.stage!=='lost') && (scope!=='team' || !f.rep || p.pursuit.owner===f.rep))
    .sort((a,b)=>order.indexOf(b.pursuit.stage)-order.indexOf(a.pursuit.stage) || (a.pursuit.start||'9999').localeCompare(b.pursuit.start||'9999'));
  let filtered = f.stage || (scope==='team' && f.rep);
  return '<section class="card pad fc-card" id="fc-list"><div class="section-title"><h2>'+icon('briefcase')+' Pursuits <span class="small muted">('+shown.length+')</span></h2>'+
    (filtered?'<button type="button" class="btn sm" data-fc="clear">Show all</button>':'<span class="small muted">Select a row to see the math</span>')+'</div>'+
    '<div class="fc-listhead" aria-hidden="true"><span>Pursuit</span><span>Stage</span><span>Value</span><span>In forecast</span><span>Next action</span></div>'+
    (shown.length?shown.map(p=>fcRow(p,scope)).join(''):'<p class="muted small">No pursuits match this filter.</p>')+'</section>';
}
function fcChanges(scope){
  let list = state.forecast.changes.filter(c=>{
    let p = state.projects.find(x=>x.id===c.projectId);
    return !c.undone && p?.pursuit && (scope==='team' ? p.pursuit.visibility!=='private' : p.pursuit.owner===FC_ME);
  }).slice(0,5);
  let body = list.length ? list.map(c=>{
    let p = state.projects.find(x=>x.id===c.projectId);
    let signedMove = c.signedBefore!==c.signedAfter, delta = c.weightedAfter-c.weightedBefore;
    let effect = signedMove && c.signedAfter ? fcMoney(c.weightedAfter)+' moved to backlog' : fcDelta(delta);
    let latest = !state.forecast.changes.some(x=>x.projectId===c.projectId && !x.undone && x.at>c.at);
    return '<div class="fc-change'+(ui.fcFlash===c.id?' flash':'')+'"><div class="row-main"><strong>'+esc(p.name)+'</strong>'+
      '<p>'+c.fields.map(x=>FC_FIELDS[x.field]+' <span class="muted">'+esc(fcFieldText(x.field,x.from))+'</span> → <b>'+esc(fcFieldText(x.field,x.to))+'</b>').join(' · ')+'</p>'+
      '<p class="small muted">'+esc(fcSourceText(c,scope))+'</p></div>'+
      '<span class="fc-delta '+(delta<0?'down':'up')+'">'+effect+'</span>'+
      (latest && fcCanEdit(p)?'<button type="button" class="btn sm" data-fc="undo" data-id="'+c.id+'">Undo</button>':'')+'</div>';
  }).join('') : '<p class="small muted">No changes yet. When a salesperson approves an update from a meeting note, it shows up here with its source.</p>';
  return '<section class="card pad fc-card"><div class="section-title"><h2>'+icon('clock')+' What changed the forecast</h2></div>'+body+'</section>';
}
function fcWalkthrough(){
  if(fcIsManager()) return '';   // approving is the salesperson's step
  return '<section class="card pad fc-card fc-try"><div><h2>'+icon('sparkle')+' See the forecast update itself</h2>'+
    '<p class="small muted">Open a sample note from a Riverside meeting, approve what LuMaCo found, and watch the numbers move. No microphone needed.</p></div>'+
    '<div class="lw-actions"><button type="button" class="btn primary" data-fc="example">Try a meeting note</button><button type="button" class="btn" data-fc="reset">Reset forecast data</button></div></section>';
}
function fcNotices(sum){
  let out = [];
  let link = p=>'<button type="button" class="fc-link" data-fc="show" data-id="'+p.id+'">'+esc(p.name)+'</button>';
  if(sum.missingValue.length) out.push('Left out of the totals, no value yet: '+sum.missingValue.map(link).join(', ')+'.');
  if(sum.missingDate.length) out.push('In the totals but not on the chart, no dates yet: '+sum.missingDate.map(link).join(', ')+'.');
  return out.length ? '<div class="notice fc-notice">'+icon('alert')+' <span>'+out.join(' ')+'</span></div>' : '';
}
function fcHow(scope){
  let rows = FC_STAGES.filter(s=>s.id!=='lost').map(s=>{
    let fixed = s.id==='backlog' || scope!=='team';
    let odds = s.id==='backlog'?100:state.forecast.odds[s.id];
    return '<label class="fc-odds"><span>'+s.label+'</span>'+(fixed?'<b>'+odds+'%</b>':'<span><input type="number" min="0" max="100" step="5" value="'+odds+'" data-fc-odds="'+s.id+'" aria-label="Odds for '+s.label+'">%</span>')+'</label>';
  }).join('');
  return '<details class="card pad fc-card fc-how"'+(ui.fcHow?' open':'')+'><summary>How this is calculated</summary>'+
    '<p class="small">Each pursuit counts as its contract value × its odds, spread evenly across its months. Signed work counts in full, for the months still ahead. Lost work and pursuits with no value are left out. The forecast starts next month.</p>'+
    '<div class="fc-oddsgrid">'+rows+'</div>'+
    '<p class="small muted">These starting odds are placeholders. '+(scope==='team'?'Change them to match how your company forecasts.':'Your manager can change them.')+'</p></details>';
}
function fcBody(scope){
  let list = fcInScope(scope), sum = fcSummary(list);
  let own = '';
  if(scope!=='team'){
    let hidden = list.filter(p=>p.pursuit.visibility==='private');
    if(hidden.length){
      let shared = fcSummary(list.filter(p=>p.pursuit.visibility!=='private'));
      own = '<div class="notice fc-notice">'+icon('lock')+' <span>These totals include '+hidden.length+' private '+(hidden.length===1?'pursuit':'pursuits')+'. Your manager sees '+fcMoney(shared.weighted)+' weighted pipeline from you.</span></div>';
    }
  }
  return fcWalkthrough()+fcTotals(sum,scope)+own+fcNotices(sum)+fcChart(sum)+fcStages(list)+
    (scope==='team'?fcByRep(list):'')+fcList(list,scope)+fcChanges(scope)+fcHow(scope);
}
function fcTabs(active){
  return '<div class="tabs fc-tabs" role="group" aria-label="Manager view sections">'+
    [['team','Team progress'],['forecast','Forecast']].map(([id,label])=>'<button type="button" class="tab '+(active===id?'active':'')+'" data-fc="tab" data-id="'+id+'" aria-pressed="'+(active===id)+'">'+label+'</button>').join('')+'</div>';
}
function fcMyScreen(){
  let me = fcReps().find(r=>r.id===FC_ME);
  return head('Your pipeline','My Forecast','What '+esc(me?.name||'you')+' has in pursuit, and when the work is expected to land.',
      '<button class="btn" data-fc="team">'+icon('users')+' Manager’s view</button>')+fcBody('mine');
}
function fcManagerScreen(){
  return head('Organization intelligence','Team Dashboard','Pipeline and projected revenue from shared pursuits.')+
    fcTabs('forecast')+'<div class="notice fc-notice">'+icon('shield')+' <span><strong>Simulated Manager View:</strong> only pursuits shared with managers or the team appear. Their owners approve every change.</span></div>'+fcBody('team');
}
// Lines for each salesperson card on the Team progress tab (05-enhanced-screens.js).
function fcRepLine(repId){
  fcEnsure();
  let sum = fcSummary(fcInScope('team').filter(p=>p.pursuit.owner===repId));
  return '<span class="fc-repline">'+fcMoney(sum.weighted)+' weighted pipeline · '+fcMoney(sum.backlog)+' signed</span>';
}
function fcDashboardCard(){
  let sum = fcSummary(fcInScope('mine'));
  return '<section class="card pad fc-dash"><div class="section-title"><h2>'+icon('chart')+' My forecast</h2><a data-nav="forecast">Open forecast '+icon('arrow','sm')+'</a></div>'+
    '<div class="fc-dash-nums"><div><b>'+fcMoney(sum.backlog)+'</b><span>Signed backlog</span></div><div><b>'+fcMoney(sum.weighted)+'</b><span>Weighted pipeline</span></div><div><b>'+fcMoney(sum.next12)+'</b><span>Next 12 months</span></div></div></section>';
}
// The pursuit panel at the top of a project.
function fcProjectCard(p){
  let pu = p.pursuit;
  if(!pu) return '<div class="profile-section fc-pursuit"><div class="section-title"><h2>'+icon('chart')+' Forecast</h2></div><p class="small muted">This project is not in the forecast.</p>'+
    (fcCanEdit(p)?'<button type="button" class="btn sm" data-fc="edit" data-id="'+p.id+'">Track as a pursuit</button>':'')+'</div>';
  let s = fcSchedule(pu), order = ['market','pursuit','commitment','backlog'], at = order.indexOf(pu.stage);
  if(pu.visibility==='private' && (pu.owner!==FC_ME || fcIsManager())) return '';
  let steps = pu.stage==='lost' ? '<p>'+fcStagePill('lost')+'</p>' :
    '<ol class="fc-steps">'+order.map((id,i)=>'<li class="'+(i<at?'done':i===at?'now':'')+'"'+(i===at?' aria-current="step"':'')+'>'+fcStage(id).short+'</li>').join('')+'</ol>';
  return '<div class="profile-section fc-pursuit"><div class="section-title"><h2>'+icon('chart')+' Forecast</h2><span class="small muted">Owner: '+esc(repName(pu.owner))+' · '+esc(fcFieldText('visibility',pu.visibility))+'</span></div>'+steps+
    '<div class="fc-facts"><div><span>Contract value</span><b>'+fcMoney(pu.value)+'</b></div><div><span>Odds</span><b>'+(pu.stage==='lost'?'—':s.odds+'%')+'</b></div>'+
      '<div><span>'+(pu.stage==='backlog'?'Still ahead':'Weighted')+'</span><b>'+(s.counted?fcMoney(s.amount):'—')+'</b></div>'+
      '<div><span>Expected start</span><b>'+(pu.start?fcMonthName(fcMonthIndex(pu.start)):'—')+'</b></div><div><span>Duration</span><b>'+(pu.months?pu.months+' mo':'—')+'</b></div></div>'+
    '<div class="fc-math">'+fcExplain(p)+'<p class="small muted">Last confirmed '+fcAge(pu.confirmed)+'.</p></div>'+
    (fcCanEdit(p)?'<div class="lw-actions"><button type="button" class="btn sm" data-fc="edit" data-id="'+p.id+'">Edit numbers</button><button type="button" class="btn sm" data-fc="confirm" data-id="'+p.id+'">Still accurate</button></div>'
      :'<p class="small muted">Only the salesperson who owns this pursuit can change these numbers.</p>')+'</div>';
}

// ---------- Manual edit ----------
function fcCloseEdit(){document.getElementById('fc-modal')?.remove()}
function fcEdit(id){
  let p = state.projects.find(x=>x.id===id); if(!p || !fcCanEdit(p)) return;
  let pu = p.pursuit || fcBlank();
  fcCloseEdit();
  let el = document.createElement('div'); el.id = 'fc-modal';
  el.innerHTML = '<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="fc-edit-title">'+
    '<header class="modal-header"><div><div class="eyebrow">'+esc(p.name)+'</div><h2 id="fc-edit-title">Pursuit numbers</h2></div><button type="button" class="close" aria-label="Close dialog" data-fc="close">'+icon('close','lg')+'</button></header>'+
    '<form id="fc-form" data-id="'+p.id+'" class="modal-body">'+
      '<div class="fields2"><label class="field"><span>Stage</span><select name="stage">'+FC_STAGES.map(s=>'<option value="'+s.id+'" '+(s.id===pu.stage?'selected':'')+'>'+s.label+'</option>').join('')+'</select></label>'+
      '<label class="field"><span>Contract value (USD)</span><input name="value" type="number" min="0" step="1000" value="'+(pu.value??'')+'" placeholder="Not known yet"></label></div>'+
      '<div class="fields2"><label class="field"><span>Expected start</span><input name="start" type="month" value="'+esc(pu.start)+'"></label>'+
      '<label class="field"><span>Duration (months)</span><input name="months" type="number" min="1" max="120" value="'+(pu.months??'')+'"></label></div>'+
      '<div class="fields2"><label class="field"><span>Odds override (%)</span><input name="odds" type="number" min="0" max="100" value="'+(pu.odds??'')+'" placeholder="Stage default"></label>'+
      '<label class="field"><span>Who can see this?</span><select name="visibility">'+FC_VISIBILITY.map(([v,l])=>'<option value="'+v+'" '+(v===pu.visibility?'selected':'')+'>'+l+'</option>').join('')+'</select></label></div>'+
      '<label class="field"><span>Check back on (optional)</span><input name="reengage" type="date" value="'+esc(pu.reengage||'')+'"></label>'+
      '<div class="fc-impact"><span>In the forecast</span><strong id="fc-edit-preview">'+fcEditPreview(pu)+'</strong></div>'+
    '</form><footer class="modal-footer"><button type="button" class="btn" data-fc="close">Cancel</button><button type="submit" class="btn primary" form="fc-form">Save</button></footer></section></div>';
  document.body.appendChild(el);
  el.querySelector('select')?.focus();
}
function fcFormValues(form){
  let d = new FormData(form), v = k=>String(d.get(k)??'').trim();
  let num = (k,min,max)=>v(k)==='' ? null : Math.min(max, Math.max(min, Math.round(Number(v(k))||0)));
  return {stage:v('stage'), value:num('value',0,1e12), start:v('start'), months:num('months',1,120), odds:num('odds',0,100), visibility:v('visibility'), reengage:v('reengage')};
}
function fcEditPreview(pu){
  let s = fcSchedule(pu);
  return !s.counted ? 'Not counted' : fcMoney(s.amount)+(s.dated?' · '+fcMoney(s.perMonth)+' a month':'');
}

// ---------- Actions ----------
function fcRerender(){let y = window.scrollY; render(); window.scrollTo(0,y)}
function fcShow(id){
  let f = fcUi(); f.stage = state.projects.find(p=>p.id===id)?.pursuit?.stage==='lost' ? 'lost' : null; f.rep = null; f.open = id;
  fcRerender();
  document.getElementById('fc-item-'+id)?.scrollIntoView({block:'center', behavior:'smooth'});
}
function fcRevealProject(){
  if(window.matchMedia?.('(max-width:850px)').matches) document.querySelector('#app .directory-grid>.card')?.scrollIntoView({block:'start'});
}
document.addEventListener('click', e=>{if(e.target.closest('[data-open-project]')) setTimeout(fcRevealProject, 0)}, true);
// Opens Record Notes with a sample note already typed, so the walkthrough needs no microphone.
function fcExample(){
  let p = state.projects.find(x=>x.id==='pr1');
  let month = new Date(2000, (fcThisMonth()+4)%12, 1).toLocaleDateString('en-US',{month:'long'});
  if(!p?.pursuit || p.pursuit.stage!=='pursuit') toast('The sample was already applied. Use "Reset forecast data" to run it again.');
  qcStart('notes');
  qc.notes = 'Met with Sarah Mitchell about Riverside Medical Center. The board picked our team for the mechanical package. The budget is now $2.8 million. They plan to start in '+month+', running about 12 months. I\'ll send the revised proposal by Friday.';
  qcRender();
}

document.addEventListener('click', e=>{
  let el = e.target.closest('[data-fc]'); if(!el) return;
  e.preventDefault(); e.stopPropagation();
  let a = el.dataset.fc, id = el.dataset.id, f = fcUi();
  let p = state.projects.find(x=>x.id===id);
  if(a==='tab'){ui.managerTab = id; return fcRerender()}
  if(a==='team'){ui.managerTab = 'forecast'; return nav('manager')}
  if(a==='stage'){f.stage = f.stage===id?null:id; return fcRerender()}
  if(a==='rep'){f.rep = f.rep===id?null:id; return fcRerender()}
  if(a==='quarter'){f.quarter = f.quarter===+id?null:+id; return fcRerender()}
  if(a==='clear'){f.stage = f.rep = null; return fcRerender()}
  if(a==='open'){f.open = f.open===id?null:id; return fcRerender()}
  if(a==='show') return fcShow(id);
  if(a==='project'){ui.selectedProject = id; nav('projects'); return fcRevealProject()}
  if(a==='edit') return fcEdit(id);
  if(a==='close') return fcCloseEdit();
  if(a==='confirm' && p?.pursuit && fcCanEdit(p)){p.pursuit.confirmed = today(); persist(); fcRerender(); return toast('Confirmed. '+p.name+' is marked current.')}
  if(a==='undo'){let ok = fcUndo(id); fcRerender(); return toast(ok?'Change undone.':'Undo the newer change on this pursuit first.')}
  if(a==='example') return fcExample();
  if(a==='reset'){fcReset(); ui.fc = null; ui.fcFlash = null; fcRerender(); return toast('Forecast sample data restored.')}
}, true);
document.addEventListener('change', e=>{
  let stage = e.target.dataset?.fcOdds;
  if(stage){
    state.forecast.odds[stage] = Math.min(100, Math.max(0, Math.round(Number(e.target.value)||0)));
    persist(); ui.fcHow = true; return fcRerender();
  }
  let prop = e.target.dataset?.fcProp;
  if(prop){
    e.target.checked ? fcSkipped.delete(prop) : fcSkipped.add(prop);
    fcRefreshReview();
    document.querySelector('[data-fc-prop="'+prop+'"]')?.focus({preventScroll:true});
  }
}, true);
document.addEventListener('input', e=>{
  let form = e.target.closest?.('#fc-form'); if(!form) return;
  let out = document.getElementById('fc-edit-preview'); if(out) out.textContent = fcEditPreview(fcFormValues(form));
}, true);
document.addEventListener('submit', e=>{
  if(e.target.id!=='fc-form') return;
  e.preventDefault(); e.stopPropagation();
  let p = state.projects.find(x=>x.id===e.target.dataset.id); if(!p || !fcCanEdit(p)) return;
  let change = fcApply(p, fcFormValues(e.target));
  if(change) ui.fcFlash = change.id;
  fcCloseEdit(); fcRerender();
  toast(change?'Forecast updated: '+p.name+' '+fcMoney(change.weightedBefore)+' → '+fcMoney(change.weightedAfter)+'.':'Saved. No numbers changed.');
}, true);
document.addEventListener('keydown', e=>{if(e.key==='Escape') fcCloseEdit()});

// ---------- Wiring into the existing screens ----------
(function(){
  I.chart = '<path d="M3 3v18h18"/><path d="M8 17v-5M13 17V8M18 17V5"/>';
  NAV.splice(NAV.findIndex(n=>n[0]==='manager')+1, 0, ['forecast','chart','My Forecast']);
  const basePage = pageHTML;
  pageHTML = function(){
    fcEnsure();
    if(ui.page==='forecast') return fcIsManager() ? fcManagerScreen() : fcMyScreen();
    if(ui.page==='manager' && ui.managerTab==='forecast') return fcManagerScreen();
    if(ui.page==='dashboard' && !fcIsManager()){
      let html = basePage(), end = html.indexOf('</aside>', html.indexOf('qc-panel'));   // right after Capture
      return end<0 ? html+fcDashboardCard() : html.slice(0,end+8)+fcDashboardCard()+html.slice(end+8);
    }
    return basePage();
  };
  const baseProjects = renderProjects;
  renderProjects = function(){
    let all = state.projects, html, p;
    if(fcIsManager()) state.projects = all.filter(x=>x.pursuit?.visibility!=='private');
    try{
      html = baseProjects();
      p = state.projects.find(x=>x.id===ui.selectedProject) || state.projects[0];
    } finally {state.projects = all}
    let at = html.indexOf('<div class="profile-section">');
    return p && at>=0 ? html.slice(0,at)+fcProjectCard(p)+html.slice(at) : html;
  };
  fcEnsure();
  render();
})();
