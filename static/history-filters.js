'use strict';

const HistoryFilters = (() => {
  const calendar = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore', year: 'numeric', month: '2-digit', day: '2-digit',
  });

  function firstReviewMatch(task, review, category = 'all') {
    return task.results.findIndex(result =>
      (category === 'all' || (result.status === 'completed' &&
        result.boxes.some(box => String(box.class_id) === String(category)))) &&
      (review === 'all' || ((result.review?.status ?? 'unreviewed') === review &&
        (review !== 'unreviewed' || result.status === 'completed'))));
  }

  function filterHistory(tasks, filters) {
    return tasks.filter(task => {
      if (!task.name.toLowerCase().includes(filters.query)) return false;
      if (filters.mode !== 'all' && task.mode !== filters.mode) return false;
      if (filters.status !== 'all' && task.status !== filters.status) return false;
      const category = filters.category ?? 'all';
      if ((filters.review !== 'all' || category !== 'all') &&
          firstReviewMatch(task, filters.review, category) < 0) return false;
      if (!filters.from && !filters.to) return true;
      const date = new Date(task.created_at);
      if (!task.created_at || Number.isNaN(date.getTime())) return false;
      const parts = Object.fromEntries(calendar.formatToParts(date).map(part => [part.type, part.value]));
      const day = [parts.year, parts.month, parts.day].join('-');
      return (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to);
    });
  }

  return {filterHistory, firstReviewMatch};
})();

if (typeof module !== 'undefined') module.exports = HistoryFilters;
