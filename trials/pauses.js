function whole(value,fallback) {
  return Number.isFinite(value) ? Math.trunc(value) : fallback;
}

export function normalizePauses(pauses,window) {
  const clipped=(pauses??[]).map(pause=>({
    from:Math.max(window.from,whole(pause.from,window.from)),
    through:Math.min(window.through,whole(pause.through,window.through)),
  })).filter(pause=>pause.through>pause.from)
    .sort((left,right)=>left.from-right.from||left.through-right.through);
  const merged=[];
  for (const pause of clipped) {
    const last=merged.at(-1);
    if (last&&pause.from<=last.through) last.through=Math.max(last.through,pause.through);
    else merged.push({...pause});
  }
  return merged;
}

export function segments(window,pauses) {
  const result=[];
  let cursor=window.from;
  for (const pause of normalizePauses(pauses,window)) {
    if (pause.from>cursor) result.push({from:cursor,through:pause.from});
    cursor=Math.max(cursor,pause.through);
  }
  if (cursor<window.through) result.push({from:cursor,through:window.through});
  return result;
}

export function covers(pauses,second) {
  return (pauses??[]).some(pause=>second>=pause.from&&second<pause.through);
}

export function pausePoint(trial,timestamp) {
  const start=Date.parse(trial.startedAt);
  if (!Number.isFinite(start)||!Number.isFinite(timestamp)) return trial.window?.from??0;
  return Math.max(0,Math.ceil((timestamp-start)/1000));
}

// A trial with an open pause has no resume point yet. Its evidence is frozen
// from the pause until the end of the sampling window; resume replaces that
// provisional range with the exact interval. Once the pause is closed (resume
// or reassignment) only the recorded intervals count.
export function effectivePauses(trial) {
  if (!trial.window) return [];
  const pauses=[...(trial.pauses??[])];
  if (trial.pausedAt) {
    pauses.push({
      from:pausePoint(trial,Date.parse(trial.pausedAt)),
      through:trial.window.through,
    });
  }
  return normalizePauses(pauses,trial.window);
}
