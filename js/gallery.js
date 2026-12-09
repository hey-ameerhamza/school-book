(function () {
  var dialog = document.getElementById('galleryLightbox');
  var previewImage = document.getElementById('lightboxImage');
  var caption = document.getElementById('lightboxCaption');

  document.querySelectorAll('.gallery-preview').forEach(function (button) {
    button.addEventListener('click', function () {
      var image = button.querySelector('img');
      previewImage.src = image.src;
      previewImage.alt = image.alt;
      caption.textContent = button.dataset.caption + ' — screenshot placeholder';
      dialog.showModal();
    });
  });
  document.getElementById('closeLightbox').addEventListener('click', function () {
    dialog.close();
  });
  dialog.addEventListener('click', function (event) {
    if (event.target === dialog) dialog.close();
  });
})();
