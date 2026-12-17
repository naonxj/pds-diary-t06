(() => {
  const get = (selector) => document.querySelector(selector);
  const plan = get('#review-plan');
  const form = get('#review-form');
  const next = form.elements.namedItem('next_plan_id');
  const improvement = form.elements.namedItem('improvement');
  const button = form.querySelector('button');
  const status = get('#review-status');
  const metrics = get('#review-metrics');
  const period = get('#review-period');
  const evidence = get('#review-evidence');
  const evidenceHeading = get('#review-evidence-heading');
  const evidenceList = get('#review-evidence-list');
  const saved = get('#review-saved');
  const dateFormat = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short',
  });

  const items = {
    planned: ['계획 수', '개', () => true],
    completed: ['완료 수', '개', (row) => Boolean(row.completed_at)],
    overdue: ['지연 수', '개', (row) => row.is_overdue],
    blocked: ['막힘 수', '개', (row) => row.is_blocked],
    estimated_minutes: ['예상 시간', '분', () => true],
    actual_minutes: ['실제 시간', '분', (row) => row.logs.length > 0],
    difference_minutes: ['차이 (실제 − 예상)', '분', () => true],
  };

  let plans = [];
  let current = null;
  let loadVersion = 0;
  let saving = false;

  function add(parent, tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    parent.append(node);
    return node;
  }

  async function request(url, options) {
    const response = await fetch(url, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    return data;
  }

  function reviewUrl(id) {
    return `/api/review?${new URLSearchParams({ planId: id })}`;
  }

  function showEvidence(key) {
    if (!current) return;
    const [label, unit, include] = items[key];
    evidence.hidden = false;
    evidenceHeading.textContent = `${label} ${current.totals[key]}${unit} · 근거 기록`;
    evidenceList.replaceChildren();

    const records = current.evidence.filter(include);
    if (!records.length) add(evidenceList, 'p', '해당하는 근거 기록이 없습니다.');

    for (const row of records) {
      const card = document.createElement('article');
      add(card, 'h4', row.title);
      add(card, 'p', `마감 ${row.due_date} · ${row.completed_at ? '완료' : '진행 중'}`);
      add(card, 'p', `예상 ${row.estimated_minutes}분 · 실제 ${row.actual_minutes}분`);
      const logs = key === 'blocked'
        ? row.logs.filter((record) => record.blocker_reason.trim())
        : row.logs;
      for (const record of logs) {
        const start = dateFormat.format(new Date(record.started_at));
        const end = dateFormat.format(new Date(record.ended_at));
        add(card, 'p', `${start} ~ ${end} · ${record.actual_minutes}분 · 막힘 ${record.blocker_reason || '없음'}`);
      }
      evidenceList.append(card);
    }

    evidenceHeading.focus();
  }

  function render(summary) {
    period.textContent = `${summary.plan.start_date} ~ ${summary.plan.end_date}`;
    for (const [key, [label, unit]] of Object.entries(items)) {
      const metric = add(metrics, 'button', `${label} ${summary.totals[key]}${unit}`);
      metric.type = 'button';
      metric.addEventListener('click', () => showEvidence(key));
    }

    const linked = summary.improvement;
    if (linked) {
      next.value = linked.next_plan_id;
      improvement.value = linked.text;
      saved.textContent = `반영한 다음 계획 · ${linked.next_plan_title} / 개선점 · ${linked.text}`;
    }
    button.disabled = saving || !next.value;
  }

  async function loadReview() {
    const version = ++loadVersion;
    current = null;
    metrics.replaceChildren();
    period.textContent = '';
    saved.textContent = '';
    evidence.hidden = true;
    status.textContent = '';
    next.replaceChildren();
    improvement.value = '';
    button.disabled = true;

    for (const candidate of plans.filter((item) => item.id !== plan.value)) {
      next.add(new Option(candidate.title, candidate.id));
    }

    if (!plan.value) {
      status.textContent = '먼저 계획을 등록해 주세요.';
      return;
    }
    try {
      const data = await request(reviewUrl(plan.value));
      if (version !== loadVersion) return;
      current = data;
      render(data);
    } catch (error) {
      if (version === loadVersion) status.textContent = error.message;
    }
  }

  async function loadPlans() {
    const selected = plan.value;
    plans = await request('/api/plans');
    plan.replaceChildren();
    for (const item of plans) plan.add(new Option(item.title, item.id));
    const workPlan = plans.find((item) => item.title.includes('Plan-Do-See'));
    if (plans.some((item) => item.id === selected)) plan.value = selected;
    else if (workPlan) plan.value = workPlan.id;
    await loadReview();
  }

  plan.addEventListener('change', loadReview);
  document.addEventListener('pds:plans-updated', () => {
    loadPlans().catch((error) => { status.textContent = error.message; });
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!current || saving) return;
    saving = true;
    button.disabled = true;
    plan.disabled = true;

    try {
      const result = await request(reviewUrl(plan.value), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          next_plan_id: next.value,
          improvement: improvement.value,
        }),
      });
      await loadReview();
      status.textContent = result.message;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      saving = false;
      plan.disabled = false;
      button.disabled = !current || !next.value;
    }
  });

  loadPlans().catch((error) => { status.textContent = error.message; });
})();