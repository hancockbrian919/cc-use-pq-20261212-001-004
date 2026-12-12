import {demoSignals} from '../devices/catalog.js';
import {normalizePauses,segments} from './pauses.js';

const quotient = (numerator,denominator) => denominator ? Math.round(numerator*1000/denominator)/10 : null;

function median(values) {
  const sorted=[...values].sort((a,b)=>a-b);
  if (!sorted.length) return null;
  const midpoint=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[midpoint] : (sorted[midpoint-1]+sorted[midpoint])/2;
}

export function classify(row,scenario) {
  if (!row.registered) return 'missed';
  if (row.quality < scenario.minQuality) return 'quality';
  if (row.response > scenario.maxLatency) return 'late';
  return 'valid';
}

function aggregate(rows) {
  const classes={valid:0,missed:0,quality:0,late:0};
  for (const row of rows) classes[row.result]++;
  const valid=rows.filter(row=>row.result==='valid');
  return {
    considered:rows.length,
    counts:classes,
    successRate:quotient(valid.length,rows.length),
    medianLatency:median(valid.map(row=>row.response)),
    minQuality:valid.length?Math.min(...valid.map(row=>row.quality)):null,
  };
}

// Signals inside a pause are neither a success nor a missed report. They are
// dropped before the payload is built, so nothing measured while the guide was
// paused leaves the desk; only the pause boundaries and a count remain.
export function observations(scenario,device,window,pauses=[]) {
  const source=demoSignals(scenario,device);
  const quiet=normalizePauses(pauses,window);
  const inside=source.filter(row=>row.second>=window.from && row.second<window.through);
  const counted=inside.filter(row=>!quiet.some(pause=>row.second>=pause.from&&row.second<pause.through));
  const included=counted.map(row=>({...row,result:classify(row,scenario)}));
  const outcome=aggregate(included);
  return {
    window,
    pauses:quiet,
    segments:segments(window,quiet),
    included,
    measured:included.length,
    paused:inside.length-included.length,
    ...outcome,
    coverage:quotient(included.length,source.length),
    sufficient:outcome.considered>=scenario.minSamples &&
      outcome.counts.valid>=Math.ceil(scenario.minSamples/2),
  };
}

function evidenceDelta(left,right) {
  const rightSignals=new Map(right.included.map(row=>[row.id,row]));
  return left.included.map(row=>{
    const other=rightSignals.get(row.id);
    const comparable=row.result==='valid'&&other?.result==='valid';
    return {
      id:row.id,second:row.second,left:row.result,right:other?.result??'excluded',
      lagDifference:comparable ? other.response-row.response : null,
    };
  });
}

function outcome(left,right) {
  if (!left.sufficient || !right.sufficient) return 'insufficient';
  if (left.successRate!==right.successRate) return left.successRate>right.successRate?'left':'right';
  if (left.medianLatency!==right.medianLatency) return left.medianLatency<right.medianLatency?'left':'right';
  return 'tie';
}

export function compareRuns(left,right) {
  const compatible=left.scenario===right.scenario &&
    left.window.from===right.window.from && left.window.through===right.window.through;
  if (!compatible) return {comparable:false,reason:'两次签发采用的任务或采样区间不同'};
  const a=left.summary;
  const b=right.summary;
  return {
    comparable:true,
    outcome:outcome(a,b),
    common:a.included.length,
    numberOfSharedSuccesses:evidenceDelta(a,b).filter(row=>row.lagDifference!==null).length,
    rows:evidenceDelta(a,b),
    rates:{left:a.successRate,right:b.successRate},
    latency:{left:a.medianLatency,right:b.medianLatency},
  };
}

export function bands(scenario, summary) {
  const size = Math.ceil(scenario.range / 3);
  const result = [];
  for (let start = 0; start < scenario.range; start += size) {
    const through = Math.min(start + size, scenario.range);
    const activeFrom = Math.max(start, summary.window.from);
    const activeThrough = Math.min(through, summary.window.through);
    if (activeFrom >= activeThrough) continue;
    const events = summary.included.filter(row => row.second >= activeFrom && row.second < activeThrough);
    const measured = aggregate(events);
    result.push({
      from:activeFrom,
      through:activeThrough,
      valid:measured.counts.valid,
      considered:measured.considered,
      medianLatency:measured.medianLatency,
    });
  }
  return result;
}
