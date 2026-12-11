const stop = (id, title, theme, instructions, sources, required) =>
  ({id, title, theme, instructions, sources, required});

export const stops = {
  opening: stop('opening', '第一站 · 走进读者服务', '港城生活',
    '选一条原页记事，写清阅览服务当时怎样开展。',
    [{book: 'docks', version: 1, pages: [1, 2]}], 1),
  campus: stop('campus', '第二站 · 校园阅读互助', '校园记忆',
    '用校园通信和公共阅览室两份材料说明近似活动及差别。',
    [{book: 'campus', version: 1, pages: [1, 2, 3]}, {book: 'docks', version: 1, pages: [2]}], 2),
  alumni: stop('alumni', '第三站 · 从手稿到研究', '校友著作',
    '在卷首或附记上选择读过的片段，解释整理手稿时值得保留什么。',
    [{book: 'alumni', version: 1, pages: [1, 2]}], 1),
};

export const order = Object.keys(stops);
export const modes = {remote: '校外演示席', onsite: '到馆演示席'};

export function belongs(stop, ref) {
  return stop.sources.some(item => item.book === ref.book && item.version === ref.version
    && item.pages.includes(ref.page));
}
