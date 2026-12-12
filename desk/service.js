import {availableScenarios,suggestions} from '../devices/catalog.js';
import {adjust,assigned,attempt,choose,coverage,displayState,ensure,leaseExpired,pause,released,requireAssigned,requireDesk,requireScenario,requireSignable,requireUnit,resume,versionIs} from '../trials/rules.js';
import {compare,indexRecord,print,sign} from '../trials/records.js';
import {bands} from '../trials/analysis.js';
import {openStore} from './store.js';
import {deviceIndex,unitOverview} from '../devices/inspection.js';

function clear(trial) {
  return {...trial,state:'idle',scenario:null,device:null,window:null,
    pauses:[],pausedAt:null,startedAt:null,dueAt:null,lease:null,reassignedAt:null};
}

export function experience(path,clock=()=>new Date()) {
  const store=openStore(path);

  // Until the promised return time the unit is exclusive to its trial. After
  // it, another room may request the unit; the write that grants it hands the
  // unit over and closes the old trial, keeping its evidence for review.
  function occupied(except,now) {
    return new Set(store.all().filter(row=>row.id!==except&&!row.reassignedAt&&row.device&&
      assigned(row)&&!leaseExpired(row,now)).map(row=>row.device));
  }
  function overdue(device,now,except) {
    return store.all().filter(row=>row.id!==except&&row.device===device&&!row.reassignedAt&&
      assigned(row)&&(row.state==='expired'||leaseExpired(row,now)));
  }
  const started=()=>clock().getTime();

  function rooms() {
    const now=started();
    return store.all().map(({id,state,revision,lastCode,device,reassignedAt})=>{
      const desk=requireDesk(id);
      return {id,title:desk.title,state:displayState({state,device,reassignedAt},now),
        revision,lastCode};
    });
  }
  function work(id) {
    const row=store.group(id);
    const now=started();
    const {history,...rest}=row;
    const desk=requireDesk(id);
    return {...rest,state:displayState(row,now),desk:desk.title,
      scenarios:availableScenarios(desk),
      coverage:coverage(row)};
  }
  function devices(id,scenario) {
    return suggestions(requireDesk(id),requireScenario(scenario),occupied(id,started()));
  }
  function sample(id,input) {
    const row=store.group(id);
    requireAssigned(row);
    const result=attempt(row,input);
    return {...result,bands:bands(requireScenario(row.scenario),result),revision:row.revision};
  }
  function dispatch(id,kind,key,input) {
    return store.mutate(id,kind,key,input,(stored,{nextGrant,grant})=>{
      const at=clock().toISOString();
      const now=Date.parse(at);
      const trial=stored;
      versionIs(trial,input.revision);
      let next;
      let document;
      const others=[];
      if (kind==='choose') {
        for (const row of overdue(input.device,now,id)) {
          others.push({id:row.id,next:{...released(row,at),revision:row.revision+1}});
        }
        next={...choose(trial,input,occupied(id,now),now),lease:nextGrant(input.device)};
      } else if (kind==='window') next=adjust(trial,input,now);
      else if (kind==='pause') next=pause(trial,now);
      else if (kind==='resume') next=resume(trial,now,grant(trial.device));
      else if (kind==='cancel') {
        requireAssigned(trial);
        next=clear(trial);
      } else {
        ensure(kind==='sign',404,'action','没有该办理动作');
        requireSignable(trial,now);
        document=sign(trial,id+'-'+(trial.revision+1),at);
        next={...clear(trial),lastCode:document.code};
      }
      const history=[...trial.history,{kind,at,old:trial.device,device:next.device,record:document?.code??null}];
      return {next:{...next,history,revision:trial.revision+1},document,others};
    });
  }
  function inventory(filter) {
    const result = deviceIndex(unitOverview(store.all()), filter);
    ensure(result, 422, 'filter', '请选择有效的样机状态。');
    return result;
  }
  function inspect(id) {
    requireUnit(id);
    return unitOverview(store.all()).find(row => row.id === id);
  }
  return {
    rooms,work,devices,sample,dispatch,inventory,inspect,
    timeline:id=>store.group(id).history,
    signed:store.signed,
    records:()=>store.records().map(indexRecord),
    comparison:(first,second)=>compare(store.signed(first),store.signed(second)),
    printable:code=>print(store.signed(code)),
    close:store.close,
  };
}
