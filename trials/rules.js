import {scenarioBy,deviceBy,deskBy,compatibility} from '../devices/catalog.js';
import {observations} from './analysis.js';
import {effectivePauses,normalizePauses,pausePoint,segments} from './pauses.js';

export class Problem extends Error {
  constructor(status, code, message, details={}) {
    super(message);
    this.status=status;
    this.code=code;
    this.details=details;
  }
}

export function ensure(ok,status,code,message,details) {
  if (!ok) throw new Problem(status,code,message,details);
}

export function versionIs(group, revision) {
  ensure(Number.isSafeInteger(revision)&&group.revision===revision,409,'stale',
    '体验版次已变更，请重新读取。',{current:group.revision});
}

export function requireDesk(id) {
  const desk=deskBy(id);
  ensure(desk,404,'desk','找不到体验位');
  return desk;
}

export function requireScenario(id) {
  const scenario=scenarioBy(id);
  ensure(scenario,404,'scenario','找不到体验任务');
  return scenario;
}

export function requireUnit(id) {
  const device=deviceBy(id);
  ensure(device,404,'unit','找不到样机');
  return device;
}

const busy = trial => trial.state==='held'||trial.state==='paused';

export function assigned(trial) {
  return Boolean(trial.device)&&(busy(trial)||trial.state==='expired');
}

export function requireAssigned(trial) {
  ensure(assigned(trial),409,'idle','先选定并领取样机');
  return trial;
}

export function requireHeld(trial, now) {
  requireAssigned(trial);
  ensure(trial.state==='held'&&!leaseExpired(trial,now),409,
    trial.state==='paused'?'paused':'expired',
    trial.state==='paused'
      ?'讲解已暂停，先恢复再继续。'
      :'已超过承诺归还时点，请恢复本次试用或归还样机。');
  return trial;
}

// Overdue evidence may still be signed: the wearer was called away, but what
// was already counted belongs to this task. An open pause before the promised
// return time is different - it has to be resumed (or the unit handed over)
// before the record is closed. A pause still open past the due time freezes
// its evidence, so the collected stretch may be signed as it stands.
export function requireSignable(trial, now) {
  requireAssigned(trial);
  ensure(!trial.reassignedAt,409,'lease','样机已由新的体验位领取，本次试用不能再签发记录。',
    {device:trial.device});
  ensure(trial.state!=='paused'||leaseExpired(trial,now),409,'paused',
    '讲解暂停中，先恢复或等待归还时点后再签发。');
  return trial;
}

function position(raw,limit) {
  return Number.isInteger(raw)&&raw>=0&&raw<=limit;
}

export function windowFor(scenario,input) {
  const {from,through}=input;
  ensure(position(from,scenario.range) && position(through,scenario.range)&&through>from,422,
    'window','采样范围须落在任务范围内，且结束晚于开始');
  return {from,through};
}

export function dueTime(trial) {
  const value=Date.parse(trial.dueAt);
  return Number.isFinite(value)?value:null;
}

export function remainingSeconds(trial, now) {
  if (!assigned(trial)) return null;
  const due=dueTime(trial);
  if (due===null) return null;
  return Math.max(0,Math.floor((due-now)/1000));
}

export function leaseExpired(trial, now) {
  const due=dueTime(trial);
  return busy(trial)&&due!==null&&due<=now;
}

// What the desk shows. The promised return time passing is a read-time fact:
// it only becomes a stored hand-over when someone acts on it.
export function displayState(trial, now) {
  if (trial.reassignedAt) return 'reassigned';
  if (trial.state==='expired') return 'expired';
  return busy(trial)&&leaseExpired(trial,now)?'expired':trial.state;
}

export function choose(trial, input, occupied, now) {
  const desk=requireDesk(trial.id);
  const scenario=requireScenario(input.scenario);
  const device=requireUnit(input.device);
  const fit=compatibility(desk,device,scenario,!occupied.has(device.id));
  ensure(fit.ready,409,'compatibility','无法领取这台样机',{reasons:fit.reasons});
  return {...trial,state:'held',scenario:scenario.id,device:device.id,
    window:{from:0,through:scenario.range},pauses:[],pausedAt:null,reassignedAt:null,
    startedAt:new Date(now).toISOString(),
    dueAt:new Date(now+scenario.minutes*60000).toISOString()};
}

export function attempt(trial,window) {
  requireAssigned(trial);
  const scenario=requireScenario(trial.scenario);
  return observations(scenario,requireUnit(trial.device),windowFor(scenario,window),
    effectivePauses(trial));
}

export function adjust(trial,input,now) {
  requireHeld(trial,now);
  return {...trial,window:windowFor(requireScenario(trial.scenario),input)};
}

export function pause(trial,now) {
  requireHeld(trial,now);
  return {...trial,state:'paused',pausedAt:new Date(now).toISOString()};
}

// A resume confirmation only counts while the pause that produced it is still
// the newest decision on the unit. A later claim by another room replaces the
// grant, so a stale confirmation can never evict the confirmed new wearer.
export function resume(trial, now, currentGrant) {
  ensure(trial.state==='paused'||(trial.state==='expired'&&!trial.reassignedAt),409,
    trial.reassignedAt?'lease':'state',
    trial.reassignedAt
      ?'样机已由新的体验位领取，不能再恢复本次试用。'
      :'当前不在暂停中，不能恢复。',{device:trial.device});
  ensure(currentGrant===trial.lease,409,'lease',
    '样机已由新的体验位领取，不能再恢复本次试用。',{device:trial.device});
  const scenario=requireScenario(trial.scenario);
  const from=pausePoint(trial,now);
  const paused=trial.pausedAt?pausePoint(trial,Date.parse(trial.pausedAt)):from;
  const pauses=from>paused?[...(trial.pauses??[]),{from:paused,through:from}]:[...(trial.pauses??[])];
  const overdue=trial.state==='expired'||(dueTime(trial)!==null&&now>=dueTime(trial));
  return {...trial,state:'held',pausedAt:null,pauses,
    dueAt:new Date(now+(overdue?scenario.minutes*60000:Math.max(1,remainingSeconds(trial,now))*1000)).toISOString()};
}

// A neighbour taking an overdue unit closes the old pause where the hand-over
// happened. The row keeps its window and counted stretches for review, but no
// longer holds the unit, so a late resume cannot displace the new wearer.
// A neighbour taking an overdue unit closes the old pause where the hand-over
// happened. The row keeps its window and counted stretches for review, but it
// no longer holds the unit: a late resume cannot displace the confirmed new
// wearer. Grant 0 means nobody can match the stale lease again.
export function released(trial, at) {
  const now=Date.parse(at);
  const from=trial.pausedAt?pausePoint(trial,Date.parse(trial.pausedAt)):null;
  const through=trial.window?pausePoint(trial,now):null;
  const pauses=from!==null&&through>from
    ?normalizePauses([...(trial.pauses??[]),{from,through}],trial.window)
    :(trial.pauses??[]);
  return {...trial,state:'expired',lease:null,reassignedAt:at,pausedAt:null,pauses,
    history:[...trial.history,{kind:'reassign',at,old:trial.device,device:null,record:null}]};
}

// What a paused or overdue trial shows without sending any sampling payload:
// the stretches that actually count, plus the paused stretch itself.
export function coverage(trial) {
  if (!trial.window) return {segments:[],pauses:[]};
  const pauses=effectivePauses(trial);
  return {segments:segments(trial.window,pauses),pauses};
}
