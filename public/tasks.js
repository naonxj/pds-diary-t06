(() => {
  const get = (selector) => document.querySelector(selector);
  const form = get('#task-form');
  const plan = get('#task-plan');
  const list = get('#task-list');
  const heading = get('#task-heading');
  const status = get('#task-status');
  const cancel = get('#task-cancel');
  const search = get('#task-search');
  const filter = get('#task-filter');
  const sort = get('#task-sort');
  const count = get('#task-count');
  const priorities = { high: '높음', medium: '보통', low: '낮음' };
  const rank = { high: 0, medium: 1, low: 2 };
  let tasks = [];
  let editing = null;
  let busy = false;
  let loading = false;

  function text(parent, tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    parent.append(node);
    return node;
  }

  async function api(path, options) {
    const res = await fetch(path, options);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data;
  }

  function taskUrl(planId, id, action) {
    const query = new URLSearchParams({ planId });
    if (id) query.set('id', id);
    if (action) query.set('action', action);
    return `/api/tasks?${query}`;
  }

  function resetForm() {
    editing = null;
    form.reset();
    heading.textContent = '할 일 등록';
    cancel.hidden = true;
  }

  const orders = {
    due: (a, b) => a.due_date.localeCompare(b.due_date),
    priority: (a, b) => rank[a.priority] - rank[b.priority],
    estimate: (a, b) => a.estimated_minutes - b.estimated_minutes,
  };

  function render() {
    const keyword = search.value.trim().toLowerCase();
    const visible = tasks.filter((task) => {
      const matchesStatus = filter.value === 'all'
        || (filter.value === 'done' ? Boolean(task.completed_at) : !task.completed_at);
      return matchesStatus && [task.title, ...task.tags].some(
        (value) => value.toLowerCase().includes(keyword),
      );
    });
    visible.sort((a, b) => orders[sort.value](a, b)
      || Date.parse(a.created_at) - Date.parse(b.created_at)
      || a.id.localeCompare(b.id));

    count.textContent = `표시 ${visible.length}개 / 전체 ${tasks.length}개`;
    list.replaceChildren();
    if (visible.length === 0) text(list, 'p', '표시할 할 일이 없습니다.');

    function button(parent, label, handler) {
      const element = text(parent, 'button', label);
      element.type = 'button';
      element.disabled = busy || loading;
      element.addEventListener('click', handler);
    }

    for (const task of visible) {
      const row = document.createElement('article');
      const done = Boolean(task.completed_at);
      text(row, 'h3', task.title);
      text(row, 'p', `${done ? '완료' : '진행 중'} · 마감 ${task.due_date} · 우선순위 ${priorities[task.priority]} · 예상 ${task.estimated_minutes}분`);
      text(row, 'p', task.tags.length ? `태그 ${task.tags.join(', ')}` : '태그 없음');

      button(row, '할 일 수정', () => {
        editing = task.id;
        for (const name of ['title', 'due_date', 'priority', 'estimated_minutes']) {
          form.elements.namedItem(name).value = task[name];
        }
        form.elements.namedItem('tags').value = task.tags.join(',');
        heading.textContent = '할 일 수정';
        cancel.hidden = false;
        form.elements.namedItem('title').focus();
      });

      button(row, done ? '완료 취소' : '완료 처리', () => {
        const action = done ? 'reopen' : 'complete';
        mutate(taskUrl(plan.value, task.id, action), { method: 'PATCH' },
          done ? '할 일을 진행 중으로 되돌렸습니다.' : '할 일을 완료했습니다.');
      });

      button(row, '실행 기록', () => {
        document.dispatchEvent(new CustomEvent('pds:select-execution', {
          detail: { task, planId: plan.value },
        }));
      });
      button(row, '삭제', () => {
        if (window.confirm(`"${task.title}" 할 일을 삭제할까요?`)) {
          mutate(taskUrl(plan.value, task.id), { method: 'DELETE' }, '할 일을 삭제했습니다.');
        }
      });
      list.append(row);
    }
  }

  function updateControls() {
    get('#task-form button[type="submit"]').disabled = busy || loading || !plan.value;
    plan.disabled = busy || loading;
    render();
  }

  async function loadTasks() {
    loading = true;
    updateControls();
    try {
      tasks = plan.value ? await api(taskUrl(plan.value)) : [];
    } finally {
      loading = false;
      updateControls();
    }
  }

  async function loadPlans() {
    const selected = plan.value;
    const plans = await api('/api/plans');
    plan.replaceChildren();
    for (const item of plans) plan.add(new Option(item.title, item.id));
    if (plans.some((item) => item.id === selected)) plan.value = selected;
    if (!plan.value) status.textContent = '먼저 계획을 등록해 주세요.';
    await loadTasks();
  }

  async function mutate(path, options, message) {
    if (busy || loading) return;
    busy = true;
    updateControls();
    try {
      const result = await api(path, options);
      resetForm();
      status.textContent = result.message ?? message;
      try {
        await loadTasks();
      } catch {
        status.textContent += ' 목록을 다시 보려면 새로고침해 주세요.';
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      updateControls();
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!plan.value) return;
    const body = Object.fromEntries(new FormData(form));
    body.tags = body.tags.split(',').map((tag) => tag.trim()).filter(Boolean);
    body.estimated_minutes = Number(body.estimated_minutes);
    mutate(taskUrl(plan.value, editing), {
      method: editing ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }, editing ? '할 일을 수정했습니다.' : '할 일을 등록했습니다.');
  });

  cancel.addEventListener('click', resetForm);
  plan.addEventListener('change', () => {
    resetForm();
    tasks = [];
    status.textContent = '';
    loadTasks().catch((error) => { status.textContent = error.message; });
  });
  search.addEventListener('input', render);
  filter.addEventListener('change', render);
  sort.addEventListener('change', render);
  document.addEventListener('pds:plans-updated', () => {
    loadPlans().catch((error) => { status.textContent = error.message; });
  });
  loadPlans().catch((error) => { status.textContent = error.message; });
})();