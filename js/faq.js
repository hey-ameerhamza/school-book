(function () {
  var search = document.getElementById('faqSearch');
  var items = Array.prototype.slice.call(document.querySelectorAll('.faq-item'));
  var empty = document.getElementById('faqEmpty');

  search.addEventListener('input', function () {
    var query = search.value.trim().toLowerCase();
    var visibleCount = 0;
    items.forEach(function (item) {
      var matches = item.textContent.toLowerCase().indexOf(query) !== -1;
      item.hidden = !matches;
      if (!matches) item.open = false;
      if (matches) visibleCount += 1;
    });
    empty.hidden = visibleCount > 0;
  });
})();
