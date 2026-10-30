(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, attrs = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), attrs);
    for (const kid of kids.flat()) node.append(kid instanceof Node ? kid : document.createTextNode(kid ?? ''));
    return node;
  };
  const ratio = (n, d) => (d ? `${n}/${d} · ${Math.round(100 * n / d)}%` : '—');
  const show = v => (v == null ? '—' : typeof v === 'string' ? v : JSON.stringify(v));
  // Columns per kind: [heading, value(model)]. Values come straight from the saved summaries.
  const columns = {
    commands: [['Original reserved', m => ratio(m.splits.fresh.correct, m.splits.fresh.count)], ['Newer reserved', m => ratio(m.splits.blind.correct, m.splits.blind.count)],
      ['Wrong move made', m => m.splits.fresh.wrongActions + m.splits.blind.wrongActions]],
    twill: [['Fires / moves', m => `${m.stats.fires} / ${m.stats.moves}`], ['Dodged after a hit', m => ratio(m.stats.dodgedWhenHit, m.stats.hitTurns)],
      ['Corrected power the right way', m => ratio(m.stats.correctedRightWay, m.stats.corrections)], ['Line matches action', m => ratio(m.stats.linesMatchAction, m.stats.count)]],
    matches: [['TWILL wins', m => ratio(m.stats.twillWins, m.stats.matches)], ['Hits (35+ damage)', m => ratio(m.stats.hits, m.stats.fires)],
      ['Moves', m => ratio(m.stats.moves, m.stats.turns)], ['Lines that contradict the action', m => ratio(m.stats.replyProblems, m.stats.turns)], ['Distinct lines', m => m.stats.distinctReplies]],
    designer: [['Accepted designs', m => ratio(m.stats.validAndFits, m.stats.designs)], ['Valid puzzles', m => ratio(m.stats.valid, m.stats.designs)],
      ['Requests with an accepted design', m => ratio(m.stats.requestsWithAnAcceptedDesign, m.stats.requests)], ['Copied from training', m => m.stats.copiedFromTraining]],
  };
  function table(section) {
    const cols = columns[section.kind];
    const head = el('tr', {}, el('th', { scope: 'col' }, 'Model'), cols.map(([h]) => el('th', { scope: 'col' }, h)), el('th', { scope: 'col' }, ''));
    const rows = section.models.map(m => {
      if (m.status === 'not run yet') return el('tr', { className: 'pending' }, el('th', { scope: 'row' }, m.label), el('td', { colSpan: cols.length + 1 }, 'Not run yet'));
      const button = section.kind === 'matches' ? '' : el('button', { type: 'button', onclick: () => openMisses(section, m) }, 'See misses');
      return el('tr', {}, el('th', { scope: 'row' }, m.label, m.status === 'interrupted' ? el('span', { className: 'badge' }, 'interrupted') : ''),
        cols.map(([, f]) => el('td', {}, show(f(m)))), el('td', {}, button));
    });
    return el('div', { className: 'table-wrap' }, el('table', {}, el('thead', {}, head), el('tbody', {}, rows)));
  }
  async function openMisses(section, model) {
    $('misses-title').textContent = `${section.title} · ${model.label}`;
    $('misses-count').textContent = 'Loading…'; $('misses-list').replaceChildren(); $('misses').showModal();
    try {
      const r = await fetch(`/api/preview/report/misses?section=${encodeURIComponent(section.id)}&label=${encodeURIComponent(model.label)}`);
      const out = await r.json(); if (!r.ok) throw new Error(out.error);
      $('misses-count').textContent = `${out.total} misses${out.total > out.rows.length ? `, showing the first ${out.rows.length}` : ''}. Source: ${model.file}`;
      $('misses-list').replaceChildren(...out.rows.map(row => el('div', { className: 'miss' },
        row.said ? el('p', { className: 'said' }, `“${row.said}” · ${row.game} · ${row.split}`) : row.request ? el('p', { className: 'said' }, row.request) : '',
        row.reason ? el('p', { className: 'reason' }, row.reason) : '',
        el('div', { className: 'pair' },
          'expected' in row ? el('div', {}, el('h3', {}, 'EXPECTED'), el('pre', {}, JSON.stringify(row.expected, null, 1))) : '',
          el('div', {}, el('h3', {}, 'MODEL'), el('pre', {}, typeof (row.got ?? row.design) === 'string' ? (row.got ?? row.design) : JSON.stringify(row.got ?? null, null, 1)))))));
    } catch (error) { $('misses-count').textContent = error.message; }
  }
  function flags(list) {
    if (!list.length) return el('p', { className: 'report-sub' }, 'No flags yet.');
    return el('div', { className: 'table-wrap' }, el('table', {},
      el('thead', {}, el('tr', {}, ['When', 'Game', 'Player said', 'Model call', 'Note'].map(h => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, list.map(f => el('tr', {}, el('td', {}, new Date(f.flaggedAt).toLocaleString()), el('td', {}, f.game), el('td', {}, f.text),
        el('td', {}, el('code', {}, f.call ? JSON.stringify(f.call) : f.detail)), el('td', {}, f.note || '—'))))));
  }
  Promise.all([fetch('/api/preview/report').then(r => r.json()), fetch('/api/preview/flags').then(r => r.json())]).then(([report, flagged]) => {
    $('report-status').textContent = `Read ${new Date(report.generatedAt).toLocaleTimeString()}. Flags are saved in ${flagged.file}.`;
    $('report-sections').replaceChildren(...report.sections.map(s => el('section', { className: 'report-section' },
      el('h2', {}, s.title), el('p', { className: 'report-sub' }, s.subtitle), table(s))));
    $('report-flags').replaceChildren(flags(flagged.flags));
  }).catch(() => { $('report-status').textContent = 'The report needs the local preview server (npm run ui).'; });
})();
