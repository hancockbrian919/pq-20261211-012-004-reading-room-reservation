import {button, element, renderedNotes} from './dom.js';
import {leafPath, query} from './client.js';

function selectedReference(book, leaf) {
  return {book: book.id, version: book.version, page: leaf.number};
}

function showLeaf(target, data) {
  const image = element('img', {
    src: '/api/' + leafPath(data) + '.png',
    alt: '', width: 176, height: 230, decoding: 'async',
  });
  image.addEventListener('error', () => {
    image.replaceWith(element('p', {class: 'error'}, '影印示意加载失败，仍可使用逐段原文。'));
  });
  target.replaceChildren(
    element('h3', {}, data.title),
    element('p', {class: 'citation'}, data.accession + ' · 第' + data.version + '版 · ' + data.page + '页'),
    element('div', {class: 'leaf'},
      element('figure', {}, image, element('figcaption', {}, '合成影印示意')),
      element('ol', {class: 'paragraphs'}, ...data.paragraphs.map(p => element('li', {}, p)))));
}

function refreshToolbar(toolbar, step, ref, openEditor, actions) {
  toolbar.replaceChildren();
  if (!ref || step.progress.done) return;
  const context = {step: step.id, ...ref};
  const read = step.progress.seen[leafPath(ref).slice(5)];
  if (!read) {
    toolbar.append(button('登记已读', () => actions.submit('mark', context), {'data-mark': true}));
    return;
  }
  toolbar.append(button('写研学笔记', () => openEditor(), {'data-compose': true}));
}

export function reader(host, initial, actions) {
  const index = element('div');
  const content = element('div', {class: 'reading'});
  const page = element('div', {'data-leaf': true, 'aria-live': 'polite'}, '选择一页查看原文和影印示意。');
  const toolbar = element('div', {class: 'actions'});
  const editorHost = element('div');
  const existing = element('div');
  const end = element('div', {class: 'actions'});
  const slotHost = element('div');
  content.append(page, toolbar, editorHost, existing);
  const deskHosts = initial.id === 'campus' ? [slotHost] : [];
  host.replaceChildren(element('h2', {}, initial.title), element('p', {}, initial.instructions),
    ...deskHosts, element('div', {class: 'workspace-grid'}, index, content), end);

  let step = initial;
  let controller;
  let current = null;
  let documentPage = null;
  let editorKey = 0;
  let slotDesk = null;

  if (initial.id === 'campus') {
    actions.guard(async () => {
      const {mountSlotDesk} = await import('./slots.js');
      if (actions.signal.aborted) return;
      slotDesk = await mountSlotDesk(slotHost, actions);
    }, actions.signal);
  }

  function closeEditor() {
    editorKey++;
    editorHost.replaceChildren();
  }

  async function openEditor(note) {
    if (!documentPage || step.progress.done) return;
    const key = ++editorKey;
    const contents = documentPage;
    const {editor} = await import('./editor.js');
    if (key !== editorKey || actions.signal.aborted) return;
    editor(editorHost, contents, step.id, note, async payload => {
      if (await actions.submit('note', payload)) closeEditor();
    }, closeEditor);
  }

  function updateMenus() {
    index.replaceChildren(...step.volumes.map(volume =>
      element('section', {class: 'volume'}, element('h3', {}, volume.name),
        element('p', {}, volume.accession + ' · 第' + volume.version + '版'),
        element('ul', {class: 'leaves'}, ...volume.leaves.map(leaf => {
          const ref = selectedReference(volume, leaf);
          const path = leafPath(ref);
          const label = leaf.number + ' · ' + leaf.title
            + (leaf.available ? '' : leaf.restrictedOriginal ? '（需时段预约并到场核验）' : '（当前席不可用）');
          return element('li', {}, button(label, () => open(ref), {
            disabled: !leaf.available, class: 'secondary',
            'aria-pressed': String(current !== null && path === leafPath(current)),
            'data-page': path.slice(5),
          }));
        })))));
  }

  async function open(ref, note) {
    controller?.abort();
    const request = new AbortController();
    controller = request;
    current = ref;
    documentPage = null;
    closeEditor();
    page.textContent = '正在读取原页…';
    updateMenus();
    refreshToolbar(toolbar, step, null, openEditor, actions);
    try {
      const result = await query(leafPath(ref), {
        signal: AbortSignal.any([request.signal, actions.signal]),
      });
      if (request.signal.aborted || actions.signal.aborted) return;
      documentPage = result;
      showLeaf(page, result);
      redraw();
      if (note) await openEditor(note);
    } catch (error) {
      if (request.signal.aborted || actions.signal.aborted) return;
      page.replaceChildren(element('p', {class: 'error'}, error.message),
        button('重试本页', () => open(ref, note), {class: 'secondary'}));
    }
  }

  function redraw() {
    refreshToolbar(toolbar, step, documentPage, () => actions.guard(openEditor), actions);
    const notes = Object.values(step.progress.notes);
    existing.replaceChildren(element('h3', {}, '本站笔记'),
      notes.length ? renderedNotes(notes, step.progress.done ? null : note =>
        element('div', {class: 'actions'},
          button('编辑这条', () => actions.guard(() => open(note, note), actions.signal), {class: 'secondary'}),
          button('移除这条', () => actions.submit('remove', {step: step.id, citation: note.citation}),
            {class: 'secondary'}))) : element('p', {}, '还没有引文。'));
    end.replaceChildren(step.progress.done
      ? element('p', {'data-completed': true}, '本站已完成。')
      : button('完成本站', () => actions.submit('complete', {step: step.id}),
        {disabled: !step.ready, 'data-complete': true}));
    if (step.progress.done) closeEditor();
  }

  updateMenus();
  redraw();
  return revised => {
    step = revised;
    updateMenus();
    redraw();
    slotDesk?.refresh?.();
  };
}
