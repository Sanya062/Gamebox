/**
 * 示例数据和批量导入模板。
 * 这里是“内容”，可以放心增加新模板；抽取规则不在这里定义。
 */

export const SAMPLE_CANDIDATES = [
  { id: 'sample-hotpot', label: '火锅', weight: 1, enabled: true },
  { id: 'sample-bbq', label: '烧烤', weight: 1, enabled: true },
  { id: 'sample-sushi', label: '日料', weight: 1, enabled: true },
  { id: 'sample-malatang', label: '麻辣烫', weight: 1, enabled: true },
  { id: 'sample-salad', label: '轻食沙拉', weight: 1, enabled: true },
  { id: 'sample-burger', label: '汉堡薯条', weight: 1, enabled: true },
  { id: 'sample-noodle', label: '兰州拉面', weight: 1, enabled: true },
  { id: 'sample-home', label: '回家做饭', weight: 1, enabled: true },
];

export const BULK_PRESETS = [
  {
    id: 'food',
    label: '今天吃什么',
    text: [
      '火锅 | 3',
      '烧烤 | 2',
      '日料',
      '麻辣烫',
      '轻食沙拉',
      '汉堡薯条',
      '兰州拉面',
      '回家做饭',
    ].join('\n'),
  },
  {
    id: 'drink',
    label: '今天喝什么',
    text: ['美式', '拿铁', '生椰拿铁 | 2', '珍珠奶茶', '果茶', '柠檬水', '热可可'].join('\n'),
  },
  {
    id: 'weekend',
    label: '周末做什么',
    text: [
      '公园野餐',
      '爬山',
      '看电影',
      '逛博物馆',
      '宅家打游戏',
      '约朋友喝咖啡',
      '去书店待一下午',
    ].join('\n'),
  },
];
