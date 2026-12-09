"""يبني خطوط التطبيق من ملفات Google Fonts الكاملة (Amiri وCairo، ترخيص SIL OFL 1.1).

الملفات الكاملة بتغطي العربي واللاتيني وعلامات الترقيم («» — والأرقام اللاتينية)،
فالمعاينة وPNG وPDF النصّي بيرسموا كل الحروف بنفس الخط بدل السقوط لخط النظام.

  pip install fonttools brotli
  python3 scripts/build-fonts.py <مجلد فيه Amiri-Regular.ttf وAmiri-Bold.ttf و"Cairo[slnt,wght].ttf">

المخرجات:
  fonts/<family>-<weight>.woff2   للمتصفح (@font-face)
  fonts/pdf/<family>-<weight>.ttf  لتضمينها في PDF النصّي (HarfBuzz لا يقرأ woff2)
"""
import os
import sys

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = sys.argv[1] if len(sys.argv) > 1 else '.'
out_web = os.path.join(root, 'fonts')
out_pdf = os.path.join(root, 'fonts', 'pdf')
os.makedirs(out_pdf, exist_ok=True)


def save(font, name):
    font.flavor = None
    font.save(os.path.join(out_pdf, f'{name}.ttf'))
    font.flavor = 'woff2'
    font.save(os.path.join(out_web, f'{name}.woff2'))
    print(name, 'glyphs:', font['maxp'].numGlyphs)


save(TTFont(os.path.join(src, 'Amiri-Regular.ttf')), 'amiri-400')
save(TTFont(os.path.join(src, 'Amiri-Bold.ttf')), 'amiri-700')
for weight in (400, 700):
    vf = TTFont(os.path.join(src, 'Cairo[slnt,wght].ttf'))
    inst = instancer.instantiateVariableFont(vf, {'wght': weight, 'slnt': 0}, updateFontNames=True)
    save(inst, f'cairo-{weight}')
