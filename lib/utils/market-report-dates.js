import { addDaysToIsoDate, enumerateWeekdayIsoDates } from './report-dates.js';
import { isUsEquityMarketDate } from './us-market-calendar.js';

export function enumerateUsEquityMarketDates(startDate, endDate) {
  return enumerateWeekdayIsoDates(startDate, endDate).filter(isUsEquityMarketDate);
}

export function getRecentUsEquityMarketDates(endDate, count = 20) {
  const dates = [];
  let cursor = endDate;

  while (dates.length < count) {
    if (isUsEquityMarketDate(cursor)) dates.unshift(cursor);
    cursor = addDaysToIsoDate(cursor, -1);
  }

  return dates;
}

export function resolveUsEquityReportDates(
  latestStoredDate,
  expectedDate,
  { initialBackfillSessions = 20, overlapSessions = 5 } = {}
) {
  if (!latestStoredDate) {
    return getRecentUsEquityMarketDates(expectedDate, initialBackfillSessions);
  }

  const overlapStart = getRecentUsEquityMarketDates(expectedDate, overlapSessions)[0];
  const nextUnstoredDate = addDaysToIsoDate(latestStoredDate, 1);
  const startDate = nextUnstoredDate < overlapStart ? nextUnstoredDate : overlapStart;

  return enumerateUsEquityMarketDates(startDate, expectedDate);
}
