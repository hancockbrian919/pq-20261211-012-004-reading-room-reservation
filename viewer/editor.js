import {button, element} from './dom.js';

export function editor(host, page, step, previous, save, cancel) {
  const paragraph = element('select', {name: 'paragraph', disabled: Boolean(previous)},
    ...page.paragraphs.map((_, i) => element('option', {value: i + 1}, '第 ' + (i + 1) + ' 段')));
  paragraph.value = previous?.paragraph ?? 1;
  const quote = element('blockquote', {}, page.paragraphs[Number(paragraph.value) - 1]);
  paragraph.addEventListener('change', () => {
    quote.textContent = page.paragraphs[Number(paragraph.value) - 1];
  });
  const explanation = element('textarea', {name: 'explanation', maxlength: 180, required: true, rows: 3});
  explanation.value = previous?.explanation ?? '';
  const form = element('form', {class: 'editor'},
    element('h3', {}, previous ? '编辑引文笔记' : '新建引文笔记'),
    element('label', {}, '原文段落', paragraph),
    quote,
    element('label', {}, '研学笔记', explanation),
    element('div', {class: 'actions'},
      element('button', {type: 'submit'}, '保存笔记'),
      button('关闭', cancel, {class: 'secondary'})));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await save({
        step, book: page.book, version: page.version, page: page.page,
        paragraph: Number(paragraph.value), explanation: explanation.value,
      });
    } finally {
      submit.disabled = false;
    }
  });
  host.replaceChildren(form);
  explanation.focus();
}
