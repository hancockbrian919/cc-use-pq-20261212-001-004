import {get} from './api.js';
import {action,button,heading,interval,p} from './dom.js';

function remaining(work) {
  const due=Date.parse(work.dueAt);
  if (!Number.isFinite(due)) return '参考体验 '+work.minutes+' 分钟';
  const left=Math.max(0,Math.floor((due-Date.now())/1000));
  if (work.state!=='held'&&work.state!=='paused'&&work.state!=='expired') return '参考体验 '+work.minutes+' 分钟';
  const minutes=Math.floor(left/60);
  const seconds=String(left%60).padStart(2,'0');
  return '剩余 '+(minutes?minutes+' 分 ':'')+seconds+' 秒';
}

const span=rows=>(rows??[]).length?rows.map(row=>row.from+'–'+row.through+' 秒').join('、'):'无';

export async function trial(host,work,events) {
  const detail=document.createElement('div');
  detail.setAttribute('aria-live','polite');
  const session=work.scenarios.find(row=>row.id===work.scenario);
  const paused=work.state==='paused';
  const overdue=work.state==='expired';
  const reassigned=work.state==='reassigned';
  let local;
  const form=interval(work.window,undefined,()=>{
    local?.abort();
    detail.replaceChildren();
    sign.disabled=true;
  });
  const send=(kind,data={})=>events.dispatch(work.id,kind,{revision:work.revision,...data});
  const sign=button('签发体验记录',()=>send('sign'),{'data-sign':true});
  sign.disabled=true;
  async function inspect() {
    if(!form.valid()) return;
    local?.abort();
    local=new AbortController();
    const signal=AbortSignal.any([events.signal,local.signal]);
    detail.textContent='正在读取采样…';
    try {
      const {showSample}=await import('./samples.js');
      if(signal.aborted) return;
      const query=new URLSearchParams(form.input());
      const data=await get('room/'+work.id+'/sample?'+query,{signal});
      if(signal.aborted) return;
      showSample(detail,data);
      const {from,through}=data.window;
      sign.disabled=!data.sufficient||work.revision!==data.revision||
        from!==work.window.from||through!==work.window.through;
    } catch(error) {
      if(!signal.aborted) detail.textContent=error.message;
    }
  }
  const summary=document.createElement('div');
  summary.replaceChildren(...[
    p('样机 '+work.device+' · 参考体验 '+session.minutes+' 分钟'),
    p(remaining({...work,minutes:session.minutes}),{'data-remaining':true}),
    paused?p('讲解暂停中：暂停后的信号不计入本次体验，也不会算作设备漏报。',{'data-paused':true}):null,
    overdue?p('已超过承诺归还时点。恢复会沿用本次试用的已有效段；邻桌领取则重新分配样机。',{'data-overdue':true}):null,
    reassigned?p('样机已由其他体验位领取，本次试用已结束。以下有效段仍可回看。',{'data-reassigned':true}):null,
    p('计入 '+span(work.coverage?.segments),{'data-coverage':true}),
    (work.coverage?.pauses??[]).length?p('暂停 '+span(work.coverage.pauses),{class:'hint'}):null,
  ].filter(Boolean));
  const resume=button(overdue?'恢复本次试用':'恢复讲解',()=>send('resume'),{'data-resume':true});
  const cancel=button(reassigned?'结束本次试用':'归还样机',()=>send('cancel'),
    {class:'secondary','data-cancel':true});
  const controls=paused||overdue
    ?action(resume,cancel)
    :reassigned
      ?action(cancel)
      :action(button('暂停讲解',()=>send('pause'),{'data-pause':true}),
          button('查看采样',inspect,{'data-sample':true}),
          button('保存区间',()=>{if(form.valid())void send('window',form.input());},{class:'secondary','data-window':true}),
          cancel);
  const review=overdue||reassigned?action(button('查看采样',inspect,{'data-sample':true})):null;
  const sampling=paused||overdue||reassigned?null:form.block;
  host.replaceChildren(heading(3,session.title,{'data-trial':true}),
    summary,sampling,controls,...(review?[review]:[]),detail,action(sign));
}
