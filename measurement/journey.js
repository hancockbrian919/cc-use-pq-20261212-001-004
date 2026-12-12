import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function walk(page, model, lab, origin, clock) {
  const find=selector=>page.locator(selector);
  const wait=selector=>find(selector).waitFor({state:'visible'});
  const click=selector=>find(selector).click();
  const phase=name=>lab.boundary(name);
  const desk=id=>click('[data-open="'+id+'"]');
  const seconds=value=>{clock.now+=value*1000;};
  const bytes=rows=>rows.reduce((sum,row)=>sum+row.wire,0);
  const samples=rows=>rows.filter(row=>row.path.endsWith('/sample'));
  async function revision(id,current) {
    await wait('[data-room="'+id+'"][data-revision="'+current+'"]');
    assert.equal(model.work(id).revision,current);
  }
  async function preview(ok) {
    await click('[data-sample]');
    await wait('[data-evidence="'+ok+'"]');
  }

  await page.goto(origin);
  await wait('[data-open="north"]');
  await page.waitForLoadState('networkidle');
  const initial=await lab.metrics();
  phase('open');
  await desk('north');
  await wait('[data-fit="iris-east"]');
  assert.equal(await find('[data-device="iris-west"]').isDisabled(),true);
  assert.equal(await find('[data-device="cobble"]').isDisabled(),true);

  phase('claim');
  const endpoint=origin+'/api/room/north/choose';
  let calls=0;
  await page.route(endpoint,async route=>{
    if(calls++) return route.continue();
    const original=await route.fetch();
    assert.equal(original.status(),201);
    await route.abort('failed');
  });
  await click('[data-device="iris-east"]');
  await page.getByText('办理回执暂未收到。').waitFor();
  assert.equal(model.work('north').revision,1);
  await page.getByRole('button',{name:'重新确认'}).click();
  await wait('[data-trial]');
  await page.getByText('已取回原回执。').waitFor();
  await page.unroute(endpoint);
  assert.equal(model.timeline('north').length,1);

  phase('contention');
  await desk('south');
  await wait('[data-fit="iris-east"]');
  assert.ok((await find('[data-fit="iris-east"]').textContent()).includes('另一体验位'));
  assert.equal(await find('[data-device="iris-east"]').isDisabled(),true);
  await desk('north');
  await wait('[data-trial]');

  phase('sample');
  await find('[name="through"]').fill('5');
  await preview(false);
  assert.equal(await find('[data-sign]').isDisabled(),true);
  assert.equal(model.work('north').revision,1);
  await click('[data-window]');
  await revision('north',2);
  await preview(false);
  await find('[name="through"]').fill('24');
  await click('[data-window]');
  await revision('north',3);
  await preview(true);
  assert.equal(await find('[data-sign]').isEnabled(),true);
  phase('signature');
  await click('[data-sign]');
  await wait('[data-record="north-4"]');
  assert.equal(model.work('north').state,'idle');
  assert.equal(model.signed('north-4').summary.counts.valid,4);
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByText('下载体验记录').click()]);
  const slip=await readFile(await download.path(),'utf8');
  assert.ok(slip.includes('序列号 I-201'));

  phase('repeat');
  await desk('south');
  await wait('[data-fit="iris-east"]');
  assert.equal(await find('[data-device="iris-east"]').isEnabled(),true);
  await click('[data-device="sparrow"]');
  await revision('south',1);
  await preview(true);
  await click('[data-sign]');
  await wait('[data-record="south-2"]');
  phase('comparison');
  await click('[data-compare]');
  await wait('[data-outcome="left"]');
  const comparison=model.comparison('north-4','south-2');
  assert.equal(comparison.common,6);
  assert.equal(comparison.numberOfSharedSuccesses,3);
  assert.deepEqual(comparison.rates,{left:66.7,right:50});

  phase('timeline');
  await desk('north');
  await page.getByRole('button',{name:'办理流水'}).click();
  await wait('[data-timeline="north"]');
  assert.deepEqual(model.timeline('north').map(row=>row.kind),['choose','window','window','sign']);

  // A short pause while the guide stops talking: the paused stretch is left
  // out, the resumed run keeps the same window, and the record is signed.
  phase('pause');
  await desk('north');
  await wait('[data-fit="iris-east"]');
  await click('[data-device="iris-east"]');
  await revision('north',5);
  seconds(4);
  await click('[data-pause]');
  await wait('[data-paused]');
  const pausedMark=lab.mark();
  // Open the paused state twice in a row: no sampling payload may leave the
  // desk while paused, and the extra scripts and data stay within budget.
  await desk('north');
  await wait('[data-paused]');
  await click('[data-open="north"]');
  await wait('[data-paused]');
  seconds(6);
  await click('[data-resume]');
  await wait('[data-pause]');
  const pausedTraffic=bytes(lab.since(pausedMark));
  const pausedSamples=samples(lab.since(pausedMark)).length;
  assert.equal(pausedSamples,0,'暂停状态不应读取采样');
  await click('[data-sample]');
  await wait('[data-evidence="true"]');
  await click('[data-sign]');
  await wait('[data-record="north-8"]');
  const pausedRecord=model.signed('north-8');
  assert.equal(pausedRecord.pauses.length,1);
  assert.ok(pausedRecord.segments.length>=2);
  assert.deepEqual(pausedRecord.window,{from:0,through:24});
  assert.ok(!pausedRecord.summary.included.some(row=>
    pausedRecord.pauses.some(pause=>row.second>=pause.from&&row.second<pause.through)));
  const counted=pausedRecord.summary.included.map(row=>row.second);

  // An overrun: the wearer is called away while paused. The neighbour claims
  // after the promised return time; the earlier resume confirmation for the
  // old run can no longer displace the confirmed new holder.
  phase('overdue');
  await desk('south');
  await wait('[data-fit="iris-east"]');
  await click('[data-device="iris-east"]');
  await revision('south',3);
  seconds(2);
  await click('[data-pause]');
  await wait('[data-paused]');
  const overdueMark=lab.mark();
  seconds(300);
  await desk('south');
  await wait('[data-overdue]');
  const overdueSamples=samples(lab.since(overdueMark));
  await desk('north');
  await wait('[data-fit="iris-east"]');
  assert.equal(await find('[data-device="iris-east"]').isEnabled(),true);
  await click('[data-device="iris-east"]');
  await revision('north',9);
  assert.equal(model.inspect('iris-east').holder.id,'north');
  await desk('south');
  await wait('[data-reassigned]');
  const stale=model.work('south');
  assert.equal(stale.state,'reassigned');
  assert.equal(stale.reassignedAt!==null,true);
  assert.equal(model.timeline('south').at(-1).kind,'reassign');
  assert.throws(()=>model.dispatch('south','resume','south-stale-resume',{revision:stale.revision}),
    error=>error.code==='lease');
  assert.equal(model.inspect('iris-east').holder.id,'north');
  assert.deepEqual(samples(lab.since(overdueMark)),overdueSamples);
  const overdueTraffic=bytes(lab.since(overdueMark));
  const overdueGraphics=bytes(lab.since(overdueMark).filter(row=>row.path.endsWith('.js')));

  phase('review');
  await click('#archive');
  await find('[data-detail]').first().waitFor({state:'visible'});
  await click('[data-detail="north-8"]');
  await wait('[data-record="north-8"]');
  assert.deepEqual(model.signed('north-8'),pausedRecord);
  assert.deepEqual(model.signed('north-4').window,{from:0,through:24});
  assert.equal(model.signed('north-4').pauses.length,0);

  phase('inventory');
  await click('#inventory');
  await wait('[data-unit-detail="iris-east"]');
  await click('[data-filter="held"]');
  await wait('[data-unit-detail="iris-east"]');
  await click('[data-filter="ready"]');
  await wait('[data-unit-detail="iris-east"]');
  phase('inspection');
  await click('[data-unit-detail="iris-east"]');
  await wait('[data-unit="iris-east"]');
  assert.deepEqual(model.inspect('iris-east').counters,{supported:4,total:6,available:2});
  await page.waitForLoadState('networkidle');
  const end=await lab.metrics();
  return {
    initial,end,requests:lab.rows(),result:{
      records:model.records().map(row=>model.signed(row.code)),
      timeline:model.timeline('north'),rooms:model.rooms(),comparison,slip,
      pause:{bytes:pausedTraffic,record:pausedRecord,counted,segments:pausedRecord.segments,
        pauses:pausedRecord.pauses,samples:pausedSamples},
      overdue:{bytes:overdueTraffic,scripts:overdueGraphics,state:stale.state,
        timeline:model.timeline('south'),samples:overdueSamples.length},
    },
  };
}
