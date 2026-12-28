const own=(o,k)=>Object.hasOwn(o,k)?o[k]:undefined;
// The label of a ref, or the ref; and a text that names Workers by their refs, with their labels.
const called=r=>own(D.labels,r)??r,named=t=>t.replace(/(?<![\w./-])[\w-]+\/[\w-]+(?![\w/-])/g,called);
// A reason of a Work, with its times and the labels of its Workers.
const because=t=>times(named(t));
// A reason or trouble of a Schedule. Its words say "a Work"; the dialog names the Works apart.
const told=t=>times(t).replace(/(?:\bWork )?\bw-[0-9a-f]{16}\b/g,'a Work').replace(/\b[Ff]iring(s?)\b/g,(_,s,at,all)=>(at&&!/\. $/.test(all.slice(at-2,at))?'run':'Run')+s);
// A title is shown without the backticks of its Markdown.
const bare=t=>String(t??'').replace(/`/g,'');
const pr=p=>link(p.url)?`<a href="${e(p.url)}">PR ${e(p.number)}</a>`:`PR ${e(p.number)}`,box=h=>`<div class="box">${h}</div>`,none=t=>`<p class="empty d">${t}</p>`,more=(c,w)=>c?`<p class="d gap">${c} more ${w} not shown.</p>`:'';
// In the table each word of a Worker is apart, so that its column breaks between words only.
const words=t=>t.split(' ').map(w=>`<span class="word">${e(w)}</span>`).join(' '),tags=(L,x,say=e)=>L.length?L.map(w=>`<span class="tag">${say(called(w))}</span>`).join(''):x;
// A row of a Work that opens it. In the dialog of an Account a running one is words alone.
const opening=(id,h)=>`<button class="open" data-work="${e(id)}">${h}</button>`;
const work=(r,opens)=>{const h=`${e(bare(r.title||r.id))}<br><span class="d">${e(r.waiting?`Waiting for ${because(r.waiting)}`:r.atCheck?'At the Check':r.step?stepName(r.step):'Step not known')}, the Work began ${ago(r.since)} ago, ${e(r.project||'no project')}</span>`;
return `<div class="li"><div>${opens?opening(r.id,h):h}</div><div>${tags(r.workers,r.waiting||r.atCheck?'':/^check(-\d+)?$/.test(r.step)?'<span class="tag">Host</span>':'')}</div></div>`};
// What `status` left out may be of any Project and on any Account, so then none is not said.
const left=()=>D.runningLeft?`<p class="d gap">${n(D.runningLeft,'running Work')} not shown.</p>`:'';
// The running Works, newest first, and the published changes that no task shown here names: folds of Tasks, that say what they leave out.
const running=p=>{const L=D.running.filter(r=>!p||r.project===p).sort((a,b)=>b.since.localeCompare(a.since));return L.length?fold('running',cap1(running0(L.length)),box(L.map(r=>work(r,true)).join(''))+left()):left()};
// With only the words of `status` a task tells its pull requests by their numbers; `unsure` is where a task may have more than it tells; of those under Later, only one that waits, whose words are by hand.
const changed=p=>{const held=new Set(D.tasks.flatMap(t=>[...(t.works||[]).map(w=>w.id),...[...t.prs||[],...t.pulls].map(x=>x.url)])),urls=new Set(),at=w=>/^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/.exec(w.url)||[],
worded=w=>D.tasks.filter(t=>(!w.project||t.project===w.project)&&!t.works),its=w=>worded(w).some(t=>t.because.includes(w.id)||t.pulls.some(x=>x.ref==='#'+at(w)[2]||x.ref===at(w)[1]+'#'+at(w)[2])),
unsure=w=>!(w.project?D.tasksWhole.includes(w.project):!D.listsLeft&&!D.listsUnknown&&!Object.keys({...D.tasksLeft,...D.tasksUnknown}).length)||worded(w).some(t=>t.column!=='todo'&&(t.column!=='later'||t.byHand)&&(!t.pulls.length||/\d more\b|…/.test(t.because))),
L=D.ended.done.filter(w=>w.workflow==='development'&&link(w.url)&&(!p||w.project===p)&&!held.has(w.id)&&!held.has(w.url)&&!its(w)&&!urls.has(w.url)&&urls.add(w.url)),some=L.some(unsure),
notes=[some&&'Some may belong to a task: not every task tells its Works here.',D.ended.cutAt&&'More Works ended than the Host lists.',D.ended.scheduled&&`A change that a Work of a Schedule published is not listed: ${n(D.ended.scheduled,'Work')} of Schedules that succeeded since ${till(D.ended.since)} may have published one.`].filter(Boolean).map(x=>`<p class="d gap">${x}</p>`).join('');
return L.length||notes?fold('changes',L.length?n(L.length,'published change')+(some?'':' beside the tasks'):'Published changes beside the tasks',(L.length?box(L.map(w=>`<div class="li"><div>${opening(w.id,`${e(bare(w.title||w.id))}<br><span class="d">Published, ${e(w.project||'no project')}, ended ${till(w.at)}</span>`)}</div>${pr({url:w.url,number:at(w)[2]??''})}</div>`).join('')):'')+notes):''};
// Where `status` leaves running Works out, one of them may be on the same Account.
const atLeast=()=>D.runningLeft?'at least ':'',running0=c=>`${atLeast()}${n(c,'Work')} running`;
const busy=r=>D.running.filter(x=>x.workers.includes(r)),out=()=>[...new Set([...D.signedOut.map(x=>x.account),...D.accounts.filter(a=>a.state==='signed-out').map(a=>a.ref)])];
