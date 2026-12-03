/* ======================================================================
   TELLO DRONE LAB - one small job: a "Copy" button on every code block.
   Only used by the Tello course pages (labs/tello-lab-module-*.html).
   Copied from the original course site; section highlighting on these
   pages is already handled by the site-wide js/section-nav.js.
   ====================================================================== */
document.addEventListener('DOMContentLoaded', function () {
  document.querySelectorAll('.codeblock').forEach(function (block) {
    var btn = document.createElement('button');
    btn.className = 'copy-btn';
    btn.type = 'button';
    btn.textContent = 'Copy';
    btn.addEventListener('click', function () {
      var code = block.querySelector('pre code');
      var text = code ? code.innerText : '';
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { markCopied(btn); });
      } else {
        var ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        markCopied(btn);
      }
    });
    block.appendChild(btn);
  });
  function markCopied(btn) {
    btn.textContent = 'Copied';
    btn.classList.add('copied');
    setTimeout(function () {
      btn.textContent = 'Copy';
      btn.classList.remove('copied');
    }, 1600);
  }
});
