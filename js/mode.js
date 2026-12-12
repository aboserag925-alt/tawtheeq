// يُحمَّل في <head> قبل الرسم: يحدّد الوضع (مبسّط أو متقدم) حتى لا تومض الواجهة الأخرى.
// الزائر الجديد يرى الوضع المبسّط؛ ومن اختار «الأدوات المتقدمة» يُفتح له التطبيق الكامل بعد ذلك.
(function () {
  var mode = 'simple';
  try { if (localStorage.getItem('tawtheeq:mode') === 'advanced') mode = 'advanced'; } catch (e) { /* تخزين معطّل */ }
  document.documentElement.setAttribute('data-mode', mode);
})();
