#!/usr/bin/env python3
"""v6.9.3 심평원 엑셀 불러오기 — 시험용 샘플 파일을 만듭니다.

실제 심평원 '내가 먹는 약! 한눈에' 내려받기 파일을 보지 못한 상태라,
공개된 화면 구성(조제일자·처방기관·조제기관 + 번호/제품명/약효/성분명/약품코드/단위/
1회 투약량/1일 투여횟수/총 투약일수/안전성 서한)을 그대로 흉내 낸 파일을 만듭니다.
- hira-sample.xlsx   : 제목 2줄 + 머리글 1줄 + 내역 8줄 (같은 약 재처방 1건 포함)
- hira-variant.csv   : 열 순서를 섞고 이름을 다르게(약품명·약국·병원·횟수·일수) 만든 파일
- hira-euckr.csv     : EUC-KR로 저장한 파일 (옛 관공서 파일 대비)
- hira-locked.xls    : 비밀번호가 걸린 엑셀/OLE 서명만 있는 파일 (안내 문구 확인용)

실행: python3 tests/v693/make_samples.py
"""
import csv, pathlib, struct

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / 'samples'
OUT.mkdir(exist_ok=True)

HEAD = ['번호', '조제일자', '처방기관', '조제기관', '제품명', '약효', '성분명',
        '약품코드', '단위', '1회 투약량', '1일 투여횟수', '총 투약일수', '안전성 서한']
ROWS = [
    [1, '2026-11-03', '서울내과의원', '밍기적약국', '아모디핀정5밀리그램(암로디핀베실산염)',
     '고혈압치료제', '암로디핀베실산염', '643301960', '정', 1, 1, 30, ''],
    [2, '2026-11-03', '서울내과의원', '밍기적약국', '메트포르민정500밀리그램(메트포르민염산염)',
     '당뇨병용제', '메트포르민염산염', '642102430', '정', 1, 2, 30, ''],
    [3, '2026-11-03', '서울내과의원', '밍기적약국', '아토르바스타틴정10밀리그램(아토르바스타틴칼슘삼수화물)',
     '고지혈증치료제', '아토르바스타틴칼슘', '645501010', '정', 1, 1, 30, ''],
    [4, '2026-11-10', '연세정형외과의원', '밍기적약국', '세레콕시브캡슐200밀리그램(세레콕시브)',
     '소염진통제', '세레콕시브', '645202070', '캡슐', 1, 2, 7, ''],
    [5, '2026-11-10', '연세정형외과의원', '밍기적약국', '에페리손염산염정50밀리그램',
     '근이완제', '에페리손염산염', '643603400', '정', 1, 3, 7, ''],
    [6, '2026-11-18', '서울내과의원', '밍기적약국', '아모디핀정5밀리그램(암로디핀베실산염)',
     '고혈압치료제', '암로디핀베실산염', '643301960', '정', 1, 1, 30, ''],
    [7, '2026-11-18', '서울내과의원', '밍기적약국', '오메프라졸캡슐20밀리그램',
     '소화성궤양용제', '오메프라졸', '642203010', '캡슐', 1, 1, 14, ''],
    [8, '2026-09-12', '성모이비인후과의원', '밍기적약국', '아세트아미노펜정500밀리그램',
     '해열·진통제', '아세트아미노펜', '642900410', '정', 1, 3, 3, ''],
]


def make_xlsx():
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font
    wb = Workbook()
    ws = wb.active
    ws.title = '투약이력'
    ws['A1'] = '내가 먹는 약! 한눈에 - 개인 투약이력'
    ws['A1'].font = Font(bold=True, size=14)
    ws.merge_cells('A1:M1')
    ws['A2'] = '조회기간 : 2025-12-08 ~ 2026-12-08'
    ws.merge_cells('A2:M2')
    for c, v in enumerate(HEAD, 1):
        cell = ws.cell(row=4, column=c, value=v)
        cell.font = Font(bold=True)
        cell.alignment = Alignment(horizontal='center')
    for r, data in enumerate(ROWS, 5):
        for c, v in enumerate(data, 1):
            ws.cell(row=r, column=c, value=v)
    ws.append([])   # 빈 줄 하나 (앱이 건너뛰는지 확인)
    ws.column_dimensions['E'].width = 44
    p = OUT / 'hira-sample.xlsx'
    wb.save(p)
    return p


def make_twosheet():
    """요약 시트가 앞에 있는 파일 — 앱이 두 번째 '상세' 시트를 찾아 읽는지 확인용"""
    from openpyxl import Workbook
    wb = Workbook()
    a = wb.active
    a.title = '요약'
    a['A1'] = '투약이력 요약'
    a['A2'] = '건강보험심사평가원'
    b = wb.create_sheet('상세')
    for c, v in enumerate(HEAD, 1):
        b.cell(row=1, column=c, value=v)
    for r, data in enumerate(ROWS[:3], 2):
        for c, v in enumerate(data, 1):
            b.cell(row=r, column=c, value=v)
    p = OUT / 'hira-twosheet.xlsx'
    wb.save(p)
    return p


def make_variant_csv():
    p = OUT / 'hira-variant.csv'
    head = ['약품명', '성분', '약국', '병원', '조제일', '투약량', '횟수', '일수']
    rows = [
        ['타이레놀정500밀리그램(아세트아미노펜)', '아세트아미노펜', '밍기적약국', '성모이비인후과의원', '2026.11.20', '1', '3', '5'],
        ['레바미피드정100밀리그램', '레바미피드', '밍기적약국', '연세정형외과의원', '2026.11.10', '1', '3', '7'],
        ['메트포르민정500밀리그램(메트포르민염산염)', '메트포르민염산염', '밍기적약국', '서울내과의원', '2026.11.03', '1', '2', '30'],
    ]
    with open(p, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f)
        w.writerow(head)
        w.writerows(rows)
    return p


def make_euckr_csv():
    p = OUT / 'hira-euckr.csv'
    head = '번호,조제일자,처방기관,조제기관,제품명,단위,1회 투약량,1일 투여횟수,총 투약일수'
    rows = [
        '1,2026-10-02,한빛가정의학과의원,밍기적약국,판토프라졸정40밀리그램,정,1,1,14',
        '2,2026-10-02,한빛가정의학과의원,밍기적약국,알마겔정,정,1,2,14',
    ]
    p.write_bytes(('\r\n'.join([head] + rows) + '\r\n').encode('euc-kr'))
    return p


def make_locked():
    p = OUT / 'hira-locked.xls'
    # OLE 복합 파일 서명 — 엑셀 '파일 열기 암호'가 걸린 파일은 이 서명으로 시작합니다.
    p.write_bytes(bytes([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]) + b'\x00' * 2048)
    return p


if __name__ == '__main__':
    for f in (make_xlsx(), make_twosheet(), make_variant_csv(), make_euckr_csv(), make_locked()):
        print(f, f.stat().st_size, 'bytes')
