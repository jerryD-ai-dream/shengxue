'use strict';

const outcomes = {
  chemistry: '满足选科要求。该专业要求同时选考物理和化学，这个组合两门都有。',
  geography: '还缺化学。即使已经选了物理，这个组合也未满足该专业的选科要求。'
};

const subjectField = document.querySelector('.choice-field');
const thirdSubject = document.querySelector('.fixed-subjects strong');
const result = document.querySelector('.choice-result');
const initialMessage = result.textContent;

function showSelection() {
  const choice = subjectField.querySelector('input:checked');
  thirdSubject.textContent = choice ? choice.labels[0].textContent.trim() : '？';
  result.textContent = choice ? outcomes[choice.value] : initialMessage;
}

subjectField.addEventListener('change', showSelection);
window.addEventListener('pageshow', showSelection);

const stageButtons = document.querySelectorAll('[data-stage-panel]');
for (const button of stageButtons) {
  button.addEventListener('click', () => {
    for (const item of stageButtons) {
      const active = item === button;
      item.setAttribute('aria-pressed', String(active));
      document.getElementById(item.dataset.stagePanel).hidden = !active;
    }
  });
}
const paths = document.querySelectorAll('[data-path]');
let currentPath;
async function showPath(key) {
  currentPath = key;
  for (const button of paths) button.setAttribute('aria-pressed', String(button.dataset.path === key));
  const excerpt = document.querySelector('#path-excerpt');
  const reportLink = document.querySelector('#path-report');
  reportLink.href = 'family.html?example=' + key;
  excerpt.textContent = '正在读取报告节选…';
  try {
    const response = await fetch('data/family-examples/' + key + '.json');
    if (!response.ok) throw Error();
    const data = await response.json();
    if (currentPath === key) excerpt.textContent = data.report.summary;
  } catch { if (currentPath === key) excerpt.textContent = '报告节选暂时无法加载，请打开样例重试。'; }
}
for (const button of paths) button.addEventListener('click', () => showPath(button.dataset.path));
showPath('work');
