import json
from pathlib import Path
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(__file__).parent / '全国大学生学科竞赛目录清单.xlsx'
KNOWN_IDS = {
    1: 'innovation',
    5: 'mcm',
    27: 'lanqiao',
}
KNOWN_DESCRIPTIONS = {
    'innovation': '围绕真实问题完成创新项目，沉淀商业计划书、产品原型与路演表达。',
    'lanqiao': '通过稳定的算法训练与软件开发实践积累能力，具体赛道以官网公告为准。',
    'mcm': '围绕问题分析、模型建立、求解与论文写作形成完整的竞赛作品档案。',
}
CATEGORY_RULES = [
    ('创新创业', ['创新大赛', '挑战杯', '电子商务', '服务外包', '创新创业', '创业']),
    ('数学建模', ['数学建模', '统计建模']),
    ('外语与文科', ['外语', '英语', '演讲', '辩论', '汉语', '法律', '财务', '会计', '金融', '税收', '市场', '商务', '旅游', '图书情报', '秘书', '新闻', '写作', '跨文化']),
    ('医学与生命', ['医学', '临床', '护理', '药学', '生命', '口腔', '公共卫生', '中医']),
    ('电子与智能', ['电子设计', '智能汽车', '机器人', '自动化', '集成电路', '光电', '嵌入式', '物联网', '人工智能']),
    ('计算机', ['ACM', '计算机', '软件', '信息安全', '网络', '程序设计', '蓝桥杯', '大数据', '数字建筑']),
    ('机械与工程', ['机械', '结构', '工程', '物流', '交通', '水利', '化工', '材料', '能源', '地质', '测绘', '采矿', '船舶', '航空', '冶金', '车辆', '力学', '农业', '土木', '智能制造']),
    ('设计与传媒', ['广告', '设计', '数字媒体', '华灿', '艺术', '好创意', '未来设计师', '花园']),
    ('理学与基础', ['物理', '化学', '数学', '统计', '天文', '地球']),
]

def category_for(name):
    for category, words in CATEGORY_RULES:
        if any(word.lower() in name.lower() for word in words):
            return category
    return '综合竞赛'

def short_title(name):
    replacements = [
        ('中国国际大学生创新大赛（原中国国际“互联网+”大学生创新创业大赛）', '创新大赛'),
        ('蓝桥杯全国软件和信息技术专业人才大赛', '蓝桥杯'),
        ('全国大学生数学建模竞赛', '数学建模'),
        ('中国大学生服务外包创新创业大赛', '服务外包大赛'),
    ]
    for original, short in replacements:
        if original in name:
            return short
    return name.replace('全国大学生', '').replace('中国大学生', '').replace('全国', '')[:18]

wb = load_workbook(SOURCE, read_only=True, data_only=True)
ws = wb.active
items = []
for index, name, url in ws.iter_rows(min_row=3, values_only=True):
    name = str(name).strip()
    url = str(url).strip() if url else ''
    if url and not url.lower().startswith(('http://', 'https://')):
        url = f'http://{url}'
    item_id = KNOWN_IDS.get(index, f'competition-{index:03d}')
    if '服务外包' in name:
        item_id = 'fwwb'
    category = category_for(name)
    items.append({
        'id': item_id,
        'sourceIndex': index,
        'title': name,
        'shortTitle': short_title(name),
        'category': category,
        'level': '全国目录',
        'organizer': '以赛事官网公布为准',
        'description': KNOWN_DESCRIPTIONS.get(item_id, f'已收录于全国大学生学科竞赛目录。{category}方向，赛制、报名与赛程请通过官方来源核实。'),
        'registrationStart': '',
        'registrationEnd': '',
        'competitionStart': '',
        'submissionEnd': '',
        'location': '以官方通知为准',
        'officialUrl': url,
        'sourceLabel': '全国大学生学科竞赛目录',
        'updatedAt': '目录已收录 · 等待官网检查',
        'monitor': '待检查' if url else '待补充官网',
        'monitorStatus': 'unchecked' if url else 'no-url',
        'tags': [category, '官网可监控' if url else '待补充来源'],
    })

payload = {
    'source': '全国大学生学科竞赛目录清单（高等教育学会）',
    'sourceFile': SOURCE.name,
    'total': len(items),
    'withOfficialUrl': sum(bool(item['officialUrl']) for item in items),
    'generatedAt': '2026-11-18',
    'competitions': items,
}
for target in [Path(__file__).parent / 'competitions.json', ROOT / 'public' / 'data' / 'competitions.json']:
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps({key: value for key, value in payload.items() if key != 'competitions'}, ensure_ascii=False))
print('分类统计', json.dumps({category: sum(item['category'] == category for item in items) for category in sorted(set(item['category'] for item in items))}, ensure_ascii=False))
