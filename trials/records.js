import {attempt,ensure,requireScenario,requireUnit} from './rules.js';
import {bands,compareRuns} from './analysis.js';

export function sign(trial, code, at) {
  const summary=attempt(trial,trial.window);
  ensure(summary.sufficient,409,'insufficient','采样不足，请扩大体验区间',{
    considered:summary.considered,counts:summary.counts,
  });
  const device=requireUnit(trial.device);
  const scenario=requireScenario(trial.scenario);
  const {included,considered,counts,successRate,medianLatency,minQuality,coverage,sufficient,
    pauses,segments,paused}=summary;
  return {
    code,desk:trial.id,at,scenario:scenario.id,scenarioTitle:scenario.title,
    device:device.id,deviceName:device.title,serial:device.serial,firmware:device.firmware,
    window:summary.window,pauses,segments,paused,
    summary:{included,considered,counts,successRate,medianLatency,minQuality,coverage,sufficient,
      bands:bands(scenario,summary)},
  };
}

export function indexRecord(record) {
  const {code,desk,at,scenario,scenarioTitle,deviceName,firmware,window,pauses}=record;
  return {code,desk,at,scenario,scenarioTitle,deviceName,firmware,window,
    paused:(pauses??[]).length>0};
}

export function compare(left,right) {
  ensure(left.code!==right.code,422,'same_record','请选择不同的试用记录');
  return {left:indexRecord(left),right:indexRecord(right),
    segments:{left:left.segments??[],right:right.segments??[]},
    pauses:{left:left.pauses??[],right:right.pauses??[]},
    ...compareRuns(left,right)};
}

export function print(record) {
  const format=value=>value===null?'无':String(value);
  const span=rows=>rows.length?rows.map(row=>row.from+' 至 '+row.through+' 秒').join('、'):'无';
  return [
    '穿戴体验记录',record.code,record.scenarioTitle,record.deviceName,
    '固件 '+record.firmware,'序列号 '+record.serial,'签发 '+record.at,
    '采样范围 '+record.window.from+' 至 '+record.window.through+' 秒',
    '暂停区间 '+span(record.pauses??[]),
    '实际计数 '+span(record.segments??[]),
    '总样本 '+record.summary.considered,
    '有效比例 '+format(record.summary.successRate)+'%',
    '中位响应 '+format(record.summary.medianLatency)+' ms',
    '',
    ...record.summary.included.map(row=>[row.id,row.second,row.response,row.quality,row.result].join('\t')),
    '',
  ].join('\n');
}
