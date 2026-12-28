// Where the board is one list; every other window has the wide layout, as the style has it. A window that changes from one to the other is drawn anew.
const LIST=matchMedia('(max-width:1100px),(max-height:500px) and (pointer:coarse)');LIST.addEventListener('change',()=>draw());
const wide=()=>!LIST.matches;
const S={find:'',filters:false,by:'',mode:'board',when:'',project:'',status:'',worker:'',sort:'',open:{},more:{},parts:[],num:'',numWhy:''};
const heads=()=>[['task','Task'],['status','Status'],...wide()?[['project','Project']]:[],['why','Why'],['worker','Worker'],['due','Due']],order=new Intl.Collator(undefined,{numeric:true}).compare;
// Due: now, then the days of before- and after-, then other words. A day names no year: it is the one nearest to today,
// at most half a year away.
const due=w=>{const m=/^(before|after)-(\d\d)-(\d\d)$/.exec(w);if(!m)return !w?'':w==='now'?'a':'c'+w;const now=clock(),y=now.getFullYear(),off=new Date(y,m[2]-1,+m[3])-now,year=off>1577e7?y-1:off<-1577e7?y+1:y;return `b${year}-${m[2]}-${m[3]} ${m[1]==='before'?0:1}`};
// The address is the view and, after "?task=", the Project and ID of the task whose dialog is open.
const view0=()=>location.hash.slice(1).split('?')[0]||'home';
const named0=()=>{const m=/\?task=([^/]*)\/(.*)$/.exec(location.hash);if(m)try{return [decodeURIComponent(m[1]),decodeURIComponent(m[2])]}catch{}};
const to0=t=>`#${e(view0())}?task=${e(encodeURIComponent(t.project))}/${e(encodeURIComponent(t.id))}`,opens=t=>`<a class="task" href="${to0(t)}">${e(t.title)}</a>`;
// The words typed, without regard to case and accents. Some letters are no letter with an accent to Unicode.
const flatly=t=>t.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/[đøł]/g,c=>({đ:'d',ø:'o',ł:'l'})[c]);
const sought=()=>flatly(S.find).split(/\s+/).filter(Boolean),has=(t,L)=>{const all=flatly([t.title,t.id,t.project].join('\n'));return L.every(w=>all.includes(w))};
// Whether a Work of a task runs, by its Works or, where the page does not have them, by the reason; and whether the last one failed, which the reason begins with.
const RUNS=RegExp('(?:^|; )'+IDS+' runs?(?=$|;|…)'),runs=t=>t.works?t.works.some(w=>w.status==='running'):t.column==='progress'&&RUNS.test(t.because),
signOf=t=>runs(t)?['runs','Running']:/^its last Work w-[0-9a-f]{16} failed(?=$|;|…)/.test(t.because)?['failed','Failed']:t.column==='stalled'?['stalled','Stalled']:undefined,
// When its newest Work began, else when it is due; one that is done is due no more.
dueOf=t=>'due '+cap(t.when).replace(/^./,c=>c.toLowerCase()),timeOf=t=>{const at=t.works?.[0]?.at;return at?ago(at)+' ago':t.column==='done'||!t.when?'':dueOf(t)};
// A sign at the right of a row, read as a word.
const mark=s=>s?`<span class="sig ${s[0]}">${svg(s[0])}<span class="rw">${s[1]}</span></span>`:'';
const card=t=>{const s=signOf(t),at=timeOf(t);return `<a class="card" href="${to0(t)}"><span class="t">${e(t.title)}</span><span class="d"><span>${e(t.project)}</span>${at?`<span><i>· </i>${e(at)}</span>`:''}</span>${mark(s)}</a>`};
// Without a Worker, and not only one whose Worker the page does not know.
const alone=t=>!t.workers.length&&!t.unsure;
const KEY={task:r=>r.t.title,status:r=>r.rank,project:r=>r.t.project,why:r=>plain(r.t),worker:r=>r.t.workers.map(called).join(', '),due:r=>due(r.t.when)};
// The order is a column, with "-" when turned round, and one that the layout does not have is the usual order. Empty cells stay last, and equal rows keep their order.
const ordered=()=>heads().some(([k])=>k===S.sort.replace('-',''))?S.sort:'',sorted=rows=>{const by=ordered();if(!by)return rows;const key=KEY[by.replace('-','')],way=by.endsWith('-')?-1:1;return rows.map(r=>[key(r),r]).sort(([a],[b])=>a&&b?way*order(a,b):!a-!b).map(x=>x[1])};
