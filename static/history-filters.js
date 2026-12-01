'use strict';

const HistoryFilters = (() => {
  const calendar = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore', year: 'numeric', month: '2-digit', day: '2-digit',
  });

  function calendarDay(date = new Date()) {
    const parts = Object.fromEntries(calendar.formatToParts(date).map(part => [part.type, part.value]));
    return [parts.year, parts.month, parts.day].join('-');
  }

  function firstReviewMatch(task, review) {
    return task.results.findIndex(result =>
      (result.review?.status ?? 'unreviewed') === review &&
      (review !== 'unreviewed' || result.status === 'completed'));
  }

  function filterHistory(tasks, filters) {
    return tasks.filter(task => {
      if (!task.name.toLowerCase().includes(filters.query)) return false;
      if (filters.mode !== 'all' && task.mode !== filters.mode) return false;
      if (filters.status !== 'all' && task.status !== filters.status) return false;
      if (filters.review !== 'all' && firstReviewMatch(task, filters.review) < 0) return false;
      if (!filters.from && !filters.to) return true;
      const date = new Date(task.created_at);
      if (!task.created_at || Number.isNaN(date.getTime())) return false;
      const day = calendarDay(date);
      return (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to);
    });
  }

  return {calendarDay, filterHistory, firstReviewMatch};
})();

if (typeof module !== 'undefined') module.exports = HistoryFilters;
