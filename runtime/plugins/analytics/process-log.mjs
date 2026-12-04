const COLUMNS = {
  caseId: ['case_id', 'task_id', 'ticket_id', 'order_id', 'id задачи'],
  activity: ['activity', 'status', 'stage', 'этап', 'статус'],
  timestamp: ['timestamp', 'changed_at', 'event_time', 'время'],
};

function columnIndices(header, mapping) {
  const normalize = value => value.trim().toLowerCase();
  const indices = Object.entries(COLUMNS).map(([field, aliases]) => {
    const requested = mapping[field]?.trim();
    const names = requested ? [normalize(requested)] : aliases;
    const matches = header.flatMap((name, i) => names.includes(normalize(name)) ? [i] : []);
    if (matches.length !== 1) {
      throw new Error(`Choose one ${aliases[0]} column. Enter its exact header in the form.`);
    }
    return matches[0];
  });
  if (new Set(indices).size !== indices.length) throw new Error('Choose three different columns.');
  return indices;
}

function timestamp(value, record) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/iu.exec(value);
  const time = match ? Date.parse(value) : NaN;
  const date = value.slice(0, 10);
  if (!Number.isFinite(time) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) {
    throw new Error(`Record ${record} needs an ISO timestamp with a time zone, e.g. 2026-03-02T09:00:00Z.`);
  }
  return time;
}

function median(values) {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

export function discoverProcess({ header, rows }, mapping = {}) {
  const [caseCol, activityCol, timeCol] = columnIndices(header, mapping);
  if (!rows.length) throw new Error('The event log has a header but no events.');
  const cases = new Map();
  const activities = new Map();
  const nodes = [{ id: 'Start', type: 'startEvent', name: 'First observation' }];
  for (const [i, row] of rows.entries()) {
    const record = i + 2;
    if (row.length !== header.length) throw new Error(`Record ${record} has ${row.length} columns. Expected ${header.length}.`);
    const caseId = row[caseCol].trim();
    const activity = row[activityCol].trim();
    if (!caseId || !activity) throw new Error(`Record ${record} needs a case ID and an activity.`);
    if (activity.length > 200 || /[\p{Cc}\p{Cf}\uFFFE\uFFFF]/u.test(activity)) {
      throw new Error(`Record ${record} needs an activity label of up to 200 characters on one line.`);
    }
    const time = timestamp(row[timeCol].trim(), record);
    if (!activities.has(activity)) {
      if (activities.size >= 100) throw new Error('Choose a process with at most 100 distinct activities.');
      const task = { id: `Task_${activities.size + 1}`, type: 'task', name: activity };
      activities.set(activity, task);
      nodes.push(task);
    }
    if (!cases.has(caseId)) cases.set(caseId, []);
    cases.get(caseId).push({ task: activities.get(activity), time });
  }
  nodes.push({ id: 'End', type: 'endEvent', name: 'Last observation' });
  const transitions = new Map();
  const variants = new Map();
  const elapsed = [];
  let repeated = 0;
  let ties = 0;
  function observe(source, target, delay) {
    const key = source + ':' + target;
    if (!transitions.has(key)) {
      if (transitions.size >= 400) throw new Error('Choose a process with at most 400 distinct transitions.');
      transitions.set(key, { source, target, count: 0, delays: [] });
    }
    const transition = transitions.get(key);
    transition.count++;
    if (delay !== undefined) transition.delays.push(delay);
  }

  for (const trace of cases.values()) {
    // Stable sort preserves the input record order for simultaneous observations.
    trace.sort((a, b) => a.time - b.time);
    const route = trace.map(event => event.task.id);
    const key = route.join(',');
    if (!variants.has(key)) variants.set(key, { route, count: 0 });
    variants.get(key).count++;
    if (new Set(route).size < route.length) repeated++;
    elapsed.push(trace.at(-1).time - trace[0].time);
    observe('Start', route[0]);
    for (let i = 1; i < trace.length; i++) {
      const delay = trace[i].time - trace[i - 1].time;
      if (!delay) ties++;
      observe(route[i - 1], route[i], delay);
    }
    observe(route.at(-1), 'End');
  }
  const edges = Array.from(transitions.values(), ({ delays, ...edge }) =>
    ({ ...edge, medianDelay: delays.length ? median(delays) : null }));
  const ranked = [...variants.values()].sort((a, b) => b.count - a.count);
  return {
    nodes, edges, cases: cases.size, events: rows.length, repeated, ties,
    medianElapsed: median(elapsed), variants: ranked.length, topRoutes: ranked.slice(0, 3),
  };
}

function duration(ms) {
  const minutes = ms / 60000;
  const [value, unit] = minutes >= 1440 ? [minutes / 1440, 'd'] : minutes >= 60 ? [minutes / 60, 'h'] :
    minutes >= 1 ? [minutes, 'min'] : [ms / 1000, 's'];
  return `${Number(value.toFixed(2))} ${unit}`;
}

export function processSummary(model) {
  const names = new Map(model.nodes.map(node => [node.id, node.name]));
  const slowest = model.edges.filter(edge => edge.medianDelay !== null).sort((a, b) => b.medianDelay - a.medianDelay)[0];
  const lines = [
    `${model.cases} cases · ${model.events} events · ${model.variants} observed routes`,
    `Median first-to-last observation: ${duration(model.medianElapsed)}`,
    `Cases revisiting an activity: ${model.repeated} of ${model.cases}`,
  ];
  if (slowest) lines.push(`Longest median gap: ${names.get(slowest.source)} → ${names.get(slowest.target)} · ${duration(slowest.medianDelay)} (${slowest.count} transitions)`);
  if (model.ties) lines.push(`Equal-time transitions: ${model.ties}. File order breaks ties.`);
  lines.push('', 'Most frequent observed routes');
  for (const { route, count } of model.topRoutes) {
    const steps = route.slice(0, 16).map(id => names.get(id)).join(' → ');
    lines.push(`${count}/${model.cases}  ${steps}${route.length > 16 ? ` … (${route.length} steps)` : ''}`);
  }
  return lines;
}
