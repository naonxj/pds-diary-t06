(() => {
  const get = (selector) => document.querySelector(selector);
  const section = get('#execution-section');
  const form = get('#execution-form');
  const save = form.querySelector('button');
  const list = get('#execution-list');
  const status = get('#execution-status');
  const timeFormat = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short',
  });
  let selected = null;
  let saving = false;

  function add(parent, tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    parent.append(node);
  }

  async function request(selection, options) {
    const query = new URLSearchParams({
      planId: selection.planId, taskId: selection.task.id,
    });
    const result = await fetch(`/api/execution-logs?${query}`, options);
    const data = await result.json();
    if (!result.ok) throw new Error(data.error);
    return data;
  }

  function render(records) {
    list.replaceChildren();
    if (records.length === 0) add(list, 'p', '저장된 실행 기록이 없습니다.');
    for (const record of records) {
      const row = document.createElement('article');
      add(row, 'p', `시작 ${timeFormat.format(new Date(record.started_at))}`);
      add(row, 'p', `종료 ${timeFormat.format(new Date(record.ended_at))}`);
      add(row, 'p', `실제 소요 시간 ${record.actual_minutes}분`);
      add(row, 'p', `막힘 사유 ${record.blocker_reason || '없음'}`);
      list.append(row);
    }
  }

  async function show(selection) {
    selected = selection;
    const { task } = selection;
    section.hidden = false;
    get('#execution-heading').textContent = `실행 기록 · ${task.title}`;
    get('#execution-estimate').textContent = `할 일의 예상 시간 ${task.estimated_minutes}분`;
    form.reset();
    list.replaceChildren();
    status.textContent = '실행 기록을 불러오는 중입니다.';
    section.scrollIntoView({ block: 'start' });

    try {
      const records = await request(selection);
      if (selected === selection) {
        render(records);
        status.textContent = '';
      }
    } catch (error) {
      if (selected === selection) status.textContent = error.message;
    }
  }

  document.addEventListener('pds:select-execution', (event) => show(event.detail));
  get('#task-plan').addEventListener('change', () => {
    selected = null;
    section.hidden = true;
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!selected || saving) return;
    const selection = selected;
    const body = Object.fromEntries(new FormData(form));
    saving = true;
    save.disabled = true;
    status.textContent = '저장 중입니다.';

    try {
      await request(selection, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (selected !== selection) return;
      form.reset();
      status.textContent = '실행 기록을 저장했습니다.';
      try {
        const records = await request(selection);
        if (selected === selection) render(records);
      } catch {
        if (selected === selection) status.textContent += ' 실행 기록을 다시 열어 확인해 주세요.';
      }
    } catch (error) {
      if (selected === selection) status.textContent = error.message;
    } finally {
      saving = false;
      save.disabled = false;
    }
  });
})();