import {lookup, locator} from './books.js';

export function allowed(leaf, mode) {
  if (leaf.book === 'campus' && leaf.page === 3) return mode === 'onsite';
  return true;
}

export function catalogPage(book, version, mode) {
  const issue = lookup(book, version);
  if (!issue) return null;
  return {
    id: issue.id, name: issue.name, accession: issue.accession, version, date: issue.date,
    leaves: issue.leaves.map(({title}, i) => ({
      number: i + 1,
      title,
      available: allowed({book, version, page: i + 1}, mode),
    })),
  };
}

export function readingPage(book, version, page, mode) {
  const data = locator(book, version, page);
  if (!data || !allowed(data, mode)) return null;
  const {tone, ...publicPage} = data;
  return publicPage;
}
