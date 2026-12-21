(() => {
  function seoulDate(value) {
    const time = new Date(value).getTime();
    if (!Number.isFinite(time)) return null;
    return new Date(time + 9 * 3600000).toISOString().slice(0, 10);
  }

  function addDays(date, days) {
    const time = new Date(date + 'T00:00:00Z');
    time.setUTCDate(time.getUTCDate() + days);
    return time.toISOString().slice(0, 10);
  }

  function init() {
    if (document.getElementById('observation-panel')) return;

    const panel = document.createElement('section');
    panel.id = 'observation-panel';
    panel.style.cssText = `
      padding:20px;margin:12px;background:white;
      border:1px solid #cbd5e1;border-radius:10px;
    `;

    panel.innerHTML = `
      <h2>5일 관찰 집계</h2>
      <p>측정 지표: 일일 완료 할 일 수 (개)</p>

      <label>관찰 시작일
        <input id="observation-start" type="date">
      </label>
      <button type="button" id="observation-refresh">집계하기</button>

      <table style="width:100%;text-align:left;margin-top:14px">
        <thead>
          <tr>
            <th>일차</th>
            <th>날짜</th>
            <th>완료 건수</th>
          </tr>
        </thead>
        <tbody id="observation-rows"></tbody>
      </table>

      <p id="observation-total"></p>
      <p id="observation-average"></p>
      <p id="observation-comparison"></p>
      <p id="observation-status" role="status"></p>
    `;

    document.getElementById('pds-account').after(panel);

    const start = document.getElementById('observation-start');
    start.value = seoulDate(Date.now());

    async function refresh() {
      const status = document.getElementById('observation-status');

      try {
        if (!start.value) throw new Error('Invalid date');

        const response = await fetch('/api/export', { cache: 'no-store' });

        if (!response.ok) throw new Error('Export failed');

        const data = await response.json();
        const observed = new Set();
        const completed = new Map();
        const today = seoulDate(Date.now());

        for (const log of data.execution_logs ?? []) {
          const day = seoulDate(log.ended_at);
          if (day && day <= today) observed.add(day);
        }

        for (const event of data.completion_events ?? []) {
          const day = seoulDate(event.completed_at);
          if (!day || day > today) continue;

          observed.add(day);

          if (!completed.has(day)) {
            completed.set(day, new Set());
          }

          completed.get(day).add(event.task_id);
        }

        const rows = document.getElementById('observation-rows');
        rows.replaceChildren();

        const values = [];

        for (let i = 0; i < 5; i++) {
          const day = addDays(start.value, i);
          const value = observed.has(day)
            ? (completed.get(day)?.size ?? 0)
            : null;

          values.push(value);

          const row = document.createElement('tr');

          for (const text of [
            `${i + 1}일차`,
            day,
            value === null ? '미기록' : `${value}개`
          ]) {
            const cell = document.createElement('td');
            cell.textContent = text;
            cell.style.padding = '8px';
            row.appendChild(cell);
          }

          rows.appendChild(row);
        }

        function average(list) {
          const valid = list.filter(v => v !== null);

          return valid.length
            ? (valid.reduce((sum, v) => sum + v, 0) / valid.length).toFixed(2)
            : '-';
        }

        const total = values.reduce((sum, v) => sum + (v ?? 0), 0);

        document.getElementById('observation-total').textContent =
          `합계: ${total}개`;

        document.getElementById('observation-average').textContent =
          `일평균: ${average(values)}개`;

        document.getElementById('observation-comparison').textContent =
          `변경 전 평균: ${average(values.slice(0, 2))}개 / 변경 후 평균: ${average(values.slice(2))}개`;

        status.textContent = '집계 완료';

      } catch {
        status.textContent = '집계에 실패했습니다.';
      }
    }

    document.getElementById('observation-refresh')
      .addEventListener('click', refresh);

    refresh();
  }

  const observer = new MutationObserver(() => {
    if (document.documentElement.hasAttribute('data-auth-ready')) {
      observer.disconnect();
      init();
    }
  });

  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-auth-ready']
  });

  if (document.documentElement.hasAttribute('data-auth-ready')) {
    observer.disconnect();
    init();
  }
})();
