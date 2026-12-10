// يولّد أيقونات التطبيق وملف PDF تجريبيًا للاختبارات (يحتاج playwright مثبّتًا)
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const browser = await chromium.launch();

for (const size of [512, 192]) {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: size / 512 });
  await page.goto('file://' + path.join(root, 'icons', 'icon.html'));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(root, 'icons', `icon-${size}.png`), omitBackground: false });
  await page.close();
}

const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
@font-face{font-family:'Amiri';src:url('file://${root}/fonts/amiri-400.woff2') format('woff2');font-weight:400}
@font-face{font-family:'Amiri';src:url('file://${root}/fonts/amiri-700.woff2') format('woff2');font-weight:700}
body{font-family:'Amiri',serif;font-size:19pt;line-height:1.9;padding:2cm 2.2cm;text-align:justify}
h1{font-size:26pt;text-align:center;margin:0 0 .6cm}
p{margin:0 0 .5cm}
.small{font-size:12pt;color:#555;text-align:center}
</style></head><body>
<h1>أدب الطلب — صفحة تجريبية</h1>
<p>الحمد لله رب العالمين، والصلاة والسلام على أشرف المرسلين. هذا ملف تجريبي يُستخدم لاختبار أدوات القراءة والقصّ واستخراج النص في أداة توثيق، وليس جزءًا من كتاب محقَّق.</p>
<p>قال المؤلف: «من أراد أن يضبط نصًّا فليعرضه على أصله، وليقابل نسخه بالنسخ، فإن الاعتماد على الحفظ وحده يُوقع في التصحيف». وهذا المعنى مشهور عند أهل التحقيق، ومداره على المقابلة والضبط لا على الظن.</p>
<p>وينبغي لطالب العلم أن يقرأ الكتاب كاملًا قبل أن ينقل منه، وأن يعرف اصطلاح مؤلفه في الأسماء والأنساب، فإن كثيرًا من الغلط إنما جاء من نقل الجزء دون النظر في الباب.</p>
<p>وقد جرت عادة المحققين أن يذكروا في أول الكتاب نسخه الخطية، ويصفوا الفروق بينها، ويشيروا إلى ما اعتمدوه في المتن، وما أثبتوه في الحاشية.</p>
<p class="small">صفحة ١ من ٣</p>
</body></html>`;

const page2 = html.replace('صفحة ١ من ٣', 'صفحة ٢ من ٣').replace(
  '<p>قال المؤلف',
  '<p>وقال أيضًا في موضع آخر: «لا يوثق بنقل لم يُقابل على أصله، ولو كان الناقل ثقة». وهذا يدل على أن التوثيق عملٌ عمليّ لا يكفي فيه حسن الظن.</p><p>قال المؤلف'
);

const pdfPage = await browser.newPage();
await pdfPage.setContent(html, { waitUntil: 'load' });
await pdfPage.pdf({ path: path.join(root, 'tests', 'fixtures', 'sample-book.pdf'), format: 'A4', printBackground: true });
await pdfPage.setContent(page2, { waitUntil: 'load' });
await pdfPage.pdf({ path: path.join(root, 'tests', 'fixtures', 'sample-book-2.pdf'), format: 'A4', printBackground: true });
// كتاب «مصوَّر»: نفس الصفحة صورةً فقط بلا طبقة نص (لاختبار التعرّف الضوئي OCR)
const shot = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 2 });
await shot.setContent(html, { waitUntil: 'load' });
const scan = await shot.screenshot({ type: 'jpeg', quality: 80 });
await shot.setViewportSize({ width: 794, height: 1123 });
await shot.setContent(`<!doctype html><html><head><style>@page{size:A4;margin:0}body{margin:0}img{display:block;width:210mm;height:297mm}</style></head><body><img src="data:image/jpeg;base64,${scan.toString('base64')}"></body></html>`, { waitUntil: 'load' });
await shot.pdf({ path: path.join(root, 'tests', 'fixtures', 'scanned-book.pdf'), format: 'A4', printBackground: true });
await shot.close();
// صورة "تصوير صفحة" للاختبارات (سكانر)
const photo = await browser.newPage({ viewport: { width: 900, height: 1200 } });
await photo.setContent(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
@font-face{font-family:'Amiri';src:url('file://${root}/fonts/amiri-400.woff2') format('woff2');font-weight:400}
body{margin:0;background:#efe7d6;font-family:'Amiri',serif;font-size:22px;line-height:2;padding:60px;text-align:justify;color:#1a1a1a}
h2{font-size:30px;text-align:center;margin:0 0 30px}
</style></head><body><h2>باب في آداب الطلب</h2>
<p>هذه صورة تجريبية تُحاكي تصوير صفحة كتاب بكاميرا الهاتف، لاختبار أداة القص وتصحيح المنظور وتحسين الصورة.</p>
<p>يُستحسن عند التصوير أن تكون الصفحة مسطّحة، والإضاءة متساوية، والحواف ظاهرة، حتى يعمل القص بأربع نقاط بدقة.</p>
<p>وبعد تصحيح المنظور يمكن تحويل الصورة إلى تدرّج رمادي أو أبيض وأسود لتحسين وضوح النص قبل إضافتها إلى الصفحة الموثّقة.</p>
<p>وهذه أسطر متكرّرة لملء الصفحة حتى تبدو كصفحة كتاب حقيقية عند اختبار الأدوات.</p>
<p>وهذه أسطر متكرّرة لملء الصفحة حتى تبدو كصفحة كتاب حقيقية عند اختبار الأدوات.</p>
</body></html>`, { waitUntil: 'load' });
await photo.screenshot({ path: path.join(root, 'tests', 'fixtures', 'page-photo.jpg'), type: 'jpeg', quality: 82 });
await photo.close();

await browser.close();
console.log('assets built');
