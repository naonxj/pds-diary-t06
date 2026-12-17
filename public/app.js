const form = document.querySelector('#plan-form');
const heading = document.querySelector('#form-heading');
const cancel = document.querySelector('#cancel-edit');
const save = form.querySelector('[type="submit"]');
const status = document.querySelector('#status');
const planList = document.querySelector('#plans');
const priorities = { high: '높음', medium: '보통', low: '낮음' };
let editingId = null;

function addText(parent, tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  parent.append(element);
  return element;
}

function describe(plan) {
  return [
    `기간 ${plan.start_date} ~ ${plan.end_date}`,
    `우선순위 ${priorities[plan.priority]}`,
    `성공 기준 ${plan.success_criteria}`,
    `예상 시간 ${plan.estimated_minutes}분`,
  ].join('\n');
}

function resetForm() {
  editingId = null;
  form.reset();
  heading.textContent = '계획 등록';
  cancel.hidden = true;
}

function renderPlans(plans) {
  planList.replaceChildren();
  if (plans.length === 0) addText(planList, 'p', '저장된 계획이 없습니다.');

  for (const plan of plans) {
    const article = document.createElement('article');
    addText(article, 'h3', plan.title);
    addText(article, 'p', describe(plan)).className = 'details';
    const edit = addText(article, 'button', '계획 수정');
    edit.addEventListener('click', () => {
      editingId = plan.id;
      for (const name of new FormData(form).keys()) {
        form.elements.namedItem(name).value = plan[name];
      }
      heading.textContent = '계획 수정';
      cancel.hidden = false;
      status.textContent = '';
      form.elements.namedItem('title').focus();
    });

    const history = document.createElement('details');
    const revisions = plan.pds_plan_revisions;
    addText(history, 'summary', `수정 이력 (${revisions.length}개)`);
    const list = document.createElement('ol');
    for (const [index, revision] of revisions.entries()) {
      const label = index === 0 ? '최초 등록' : `${index}차 수정`;
      const item = addText(list, 'li', `${label} · ${revision.title}`);
      addText(item, 'p', describe(revision)).className = 'details';
    }
    history.append(list);
    article.append(history);
    planList.append(article);
  }
}

async function api(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

async function loadPlans() {
  renderPlans(await api('/api/plans'));
  document.dispatchEvent(new Event('pds:plans-updated'));
}

cancel.addEventListener('click', resetForm);
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = Object.fromEntries(new FormData(form));
  input.estimated_minutes = Number(input.estimated_minutes);
  const id = editingId;
  save.disabled = true;
  status.textContent = '저장 중입니다.';

  try {
    const path = id ? `/api/plans?id=${encodeURIComponent(id)}` : '/api/plans';
    await api(path, {
      method: id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    resetForm();
    status.textContent = id ? '계획을 수정했습니다.' : '계획을 저장했습니다.';
    try {
      await loadPlans();
    } catch {
      status.textContent += ' 목록을 다시 불러오려면 새로고침해 주세요.';
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    save.disabled = false;
  }
});

loadPlans().catch((error) => {
  status.textContent = error.message;
});