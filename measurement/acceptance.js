import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {experience} from '../desk/service.js';
import {http} from '../desk/http.js';
import {phases,stability,standard,trace,waterfall} from './trace.js';
import {walk} from './journey.js';
import {markdown} from './report.js';

const manifest=JSON.parse(await readFile('dist/manifest.json','utf8'));
const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']});
const featureStages={
  room:'open',trial:'claim',samples:'sample',archive:'signature',comparison:'comparison',timeline:'timeline', 'unit-index':'inventory','unit-detail':'inspection',
};
const requests={
  '/api/room/north':['open',200],
  '/api/room/north/devices':['open',200],
  '/api/room/north/sample':['sample',200],
  '/api/room/north/pause':['pause',201],
  '/api/room/north/resume':['pause',201],
  '/api/records':['signature',200],
  '/api/record/north-4':['signature',200],
  '/api/compare':['comparison',200],
  '/api/room/north/timeline':['timeline',200],
  '/api/units':['inventory',200],
  '/api/unit/iris-east':['inspection',200],
};

function phasesAreCorrect(variant,rows) {
  assert.deepEqual(rows.filter(row=>row.phase==='entry'&&row.path.startsWith('/api/')).map(row=>row.path),['/api/rooms']);
  for(const [path,[phase,status]] of Object.entries(requests)) {
    const first=rows.find(row=>row.path===path);
    assert.equal(first?.phase,phase,path);
    assert.equal(first?.status,status,path);
  }
  if(variant==='split') {
    for(const [feature,phase] of Object.entries(featureStages)) {
      const file=manifest.split.find(item=>item.sources.includes('screen/'+feature+'.js'));
      assert.ok(file?.url.startsWith('chunks/'),feature);
      assert.equal(rows.find(row=>row.path==='/'+file.url)?.phase,phase,feature);
    }
  }
}

async function visit(variant) {
  const clock={now:Date.UTC(2026,11,12,9,0,0)};
  const model=experience(':memory:',()=>new Date(clock.now));
  const server=http(model,resolve('dist',variant));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const context=await browser.newContext({viewport:standard.viewport,isMobile:true,hasTouch:true,acceptDownloads:true});
  try {
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const lab=await trace(context,page,origin);
    const result=await walk(page,model,lab,origin,clock);
    phasesAreCorrect(variant,result.requests);
    assert.deepEqual(errors,[]);
    for(const metrics of [result.initial,result.end]) assert.equal(metrics.display.viewport,metrics.display.content);
    const layout=stability(result.end.display.layout);
    assert.ok(layout<=.1,'累积布局偏移 '+layout);
    assert.ok(result.result.pause.samples===0,'暂停状态不应读取采样');
    assert.ok(result.result.overdue.samples===0,'超时后不应读取采样');
    if(variant==='split') {
      assert.ok(result.result.pause.bytes<=12000,'暂停到恢复新增字节 '+result.result.pause.bytes);
      assert.ok(result.result.overdue.scripts<=12000,'超时新增脚本字节 '+result.result.overdue.scripts);
    }
    return {buckets:phases(result.requests),waterfall:waterfall(result.requests),layout,
      initial:result.initial,runtime:result.end.values,outcome:result.result,
      budget:{pause:result.result.pause.bytes,overdue:result.result.overdue.bytes}};
  } finally {
    await context.close();
    await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    model.close();
  }
}
try {
  const single=await visit('single');
  const split=await visit('split');
  assert.deepEqual(split.outcome,single.outcome);
  assert.ok(split.buckets.entry.script.wire<single.buckets.entry.script.wire*.7);
  const report={chromium:browser.version(),standard,single,split};
  const folder=resolve(process.env.BENCH_REPORT||'dist/report');
  await mkdir(folder,{recursive:true});
  await writeFile(resolve(folder,'traffic.json'),JSON.stringify(report,null,2)+'\n');
  await writeFile(resolve(folder,'comparison.md'),markdown(report));
  for(const [variant,value] of Object.entries({single,split})) {
    console.log(variant,JSON.stringify({startup:value.buckets.entry,phases:value.buckets,layout:value.layout,
      comparison:value.outcome.comparison.rates,records:value.outcome.records.length,requests:value.waterfall.length}));
  }
  console.log('分阶段流量、真实领用冲突、丢失回执、双记录对照均通过');
} finally {
  await browser.close();
}
