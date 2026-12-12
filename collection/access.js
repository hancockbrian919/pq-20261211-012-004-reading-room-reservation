import {lookup, locator} from './books.js';
import {isOriginalRef} from './slots.js';

// grant 来自 SlotDesk.grantForSeat：null 或
// {slotId, reservationId, checkedInAt, until}，仅在本人已核验且时段内有效。
export function leafAllowed(leaf, grant = null) {
  if (isOriginalRef(leaf.book, leaf.version, leaf.page)) return Boolean(grant);
  return true;
}

export function catalogPage(book, version, grant = null) {
  const issue = lookup(book, version);
  if (!issue) return null;
  return {
    id: issue.id, name: issue.name, accession: issue.accession, version, date: issue.date,
    leaves: issue.leaves.map(({title}, i) => {
      const page = i + 1;
      const leaf = {book, version, page};
      return {
        number: page,
        title,
        available: leafAllowed(leaf, grant),
        restrictedOriginal: isOriginalRef(book, version, page),
      };
    }),
  };
}

export function readingPage(book, version, page, grant = null) {
  const data = locator(book, version, page);
  if (!data || !leafAllowed(data, grant)) return null;
  const {tone, ...publicPage} = data;
  return publicPage;
}
